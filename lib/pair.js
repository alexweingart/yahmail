import { selection, accountSelection, choices } from './connection.js';
import { identifyCallback, clientTitles } from './clients.js';
import { detectProvider } from '../public/provider.js';
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
  verify,
  createPublicKey,
} from 'node:crypto';
import { z } from 'zod';
import { get, put } from './storage.js';
const hash = (s) => createHash('sha256').update(s).digest('base64url');
const rand = () => randomBytes(24).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const day = 86400;
import { enabled, binding, grantFor, writeScopes } from './paired-actions.js';
const yahooAddress = z.string().max(254).email();
const basicScopes = ['mail.search', 'mail.read', 'offline_access'];
function requireValid(ok) {
  if (!ok) throw Error('Invalid OAuth request');
}
function equal(a, b) {
  return (
    typeof a === 'string' &&
    typeof b === 'string' &&
    timingSafeEqual(
      createHash('sha256').update(a).digest(),
      createHash('sha256').update(b).digest(),
    )
  );
}
export const store = {
  async add(id, days = 1) {
    await put('oauth/' + id, '1', {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: false,
      ttlDays: days,
    });
  },
  async has(id) {
    const r = await get('oauth/' + id, { access: 'private', useCache: false });
    if (!r) return false;
    await r.stream?.cancel();
    return r.statusCode === 200;
  },
};
export class PairingApprovalRequired extends Error {}

export function paired(env, db = store) {
  if (env.MAIL_MODE === 'auto' || env.MAIL_MODE === undefined) {
    const mode = detectProvider(env.MAIL_USER);
    requireValid(mode);
    env = { ...env, MAIL_MODE: mode, MAIL_USER: env.MAIL_USER.trim() };
  }
  const writing = enabled(env);
  const scopes = writing ? [...basicScopes, ...writeScopes] : basicScopes;
  const origin = env.PUBLIC_ORIGIN,
    resource = origin + '/mcp';
  requireValid(
    env.AUTH_MODE === 'paired' &&
      new URL(origin).origin === origin &&
      origin.startsWith('https://') &&
      /^[a-f0-9]{64}$/.test(env.PAIR_SECRET || ''),
  );
  const demo = env.MAIL_MODE === 'demo';
  // Yahoo also issues regional and legacy addresses. The selected provider,
  // never the address domain, determines the IMAP and SMTP hosts.
  const owner =
    env.MAIL_MODE === 'att'
      ? /^[^@\s]+@att\.net$/i.test(env.MAIL_USER)
      : env.MAIL_MODE === 'yahoo' &&
        yahooAddress.safeParse(env.MAIL_USER).success &&
        !/@att\.net$/i.test(env.MAIL_USER);
  requireValid(
    demo ||
      (owner &&
        typeof env.MAIL_KEY === 'string' &&
        env.MAIL_KEY.trim() &&
        ['true', 'false', 'off', 'redact', 'block'].includes(env.HIDE_CODES) &&
        ['true', 'false', 'off', 'redact', 'block'].includes(
          env.HIDE_FINANCIAL,
        ) &&
        ['INBOX', 'YahMail Test'].includes(env.MAIL_FOLDER)),
  );
  const context = (folder, key = env.PAIR_PUBLIC_KEY) =>
    JSON.stringify([
      origin,
      env.MAIL_MODE,
      env.MAIL_USER,
      folder,
      env.HIDE_CODES,
      env.HIDE_FINANCIAL,
      key,
    ]);
  // Client registrations identify the callback only. Codes and grants always
  // authenticate the actual folder, including during a test-to-inbox migration.
  const policy = context(env.MAIL_FOLDER);
  // Preserve callback registrations across owner key rotation. All grants
  // and pending requests still bind to the current key.
  const registration = context(
    env.PAIR_REGISTRATION_FOLDER || env.MAIL_FOLDER,
    env.PAIR_REGISTRATION_PUBLIC_KEY,
  );
  const mac = (s, domain = policy) =>
    createHmac('sha256', env.PAIR_SECRET)
      .update(domain + '\n' + s)
      .digest('base64url');
  function seal(type, data, ttl) {
    const body = Buffer.from(
      JSON.stringify({ ...data, type, nonce: rand(), exp: now() + ttl }),
    ).toString('base64url');
    return body + '.' + mac(body, type === 'client' ? registration : policy);
  }
  function open(type, token, at = now()) {
    requireValid(typeof token === 'string' && token.length <= 8192);
    const [body, sig, ...rest] = token.split('.');
    requireValid(
      !rest.length &&
        equal(sig, mac(body, type === 'client' ? registration : policy)),
    );
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    requireValid(data.type === type && data.exp > at);
    return data;
  }
  const metadata = {
    resource,
    authorization_servers: [origin],
    scopes_supported: scopes,
    bearer_methods_supported: ['header'],
  };
  const discovery = {
    issuer: origin,
    authorization_endpoint: origin + '/api/oauth/authorize',
    registration_endpoint: origin + '/api/oauth/register',
    token_endpoint: origin + '/api/oauth/token',
    revocation_endpoint: origin + '/api/oauth/revoke',
    authorization_response_iss_parameter_supported: true,
    token_endpoint_auth_methods_supported: [
      'none',
      'client_secret_post',
      'client_secret_basic',
    ],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: scopes,
  };
  function register(p) {
    requireValid(
      Array.isArray(p.redirect_uris) && p.redirect_uris.length === 1,
    );
    const uri = p.redirect_uris[0],
      name = identifyCallback(uri, env),
      method = p.token_endpoint_auth_method || 'none';
    requireValid(
      name && discovery.token_endpoint_auth_methods_supported.includes(method),
    );
    const id = seal('client', { name, method, redirect: uri }, 365 * day);
    return {
      client_id: id,
      client_name: name,
      redirect_uris: [uri],
      token_endpoint_auth_method: method,
      grant_types: discovery.grant_types_supported,
      response_types: ['code'],
      ...(method !== 'none'
        ? {
            client_secret: mac('secret:' + id, registration),
            client_secret_expires_at: 0,
          }
        : {}),
    };
  }
  function validateResource(p) {
    requireValid(p.resource === undefined || p.resource === resource);
    if (p.scope !== undefined)
      requireValid(
        typeof p.scope === 'string' &&
          p.scope.split(/ +/).every((s) => scopes.includes(s)),
      );
  }
  function start(p) {
    validateResource(p);
    const { name, redirect } = open('client', p.client_id);
    // Older sealed registrations exist only for the two fixed callbacks.
    requireValid(redirect === p.redirect_uri ||
      (redirect === undefined && ['claude','chatgpt'].includes(name)));
    requireValid(
      identifyCallback(p.redirect_uri, env) === name &&
        p.response_type === 'code' &&
        p.code_challenge_method === 'S256' &&
        /^[\w-]{43}$/.test(p.code_challenge || '') &&
        typeof p.state === 'string' &&
        p.state.length > 0 &&
        p.state.length <= 1500,
    );
    const scope = p.scope || scopes.join(' ');
    requireValid(scope.includes('mail.search') || scope.includes('mail.read'));
    const actions = scope.split(' ').filter((s) => writeScopes.includes(s));
    const ticket = seal(
      'pending',
      {
        name,
        client: hash(p.client_id),
        redirect: p.redirect_uri,
        challenge: p.code_challenge,
        state: p.state,
        // Only the new per-connection consent page offers rolling renewal.
        ...(env.connectionChoices ? { rolling: true } : {}),
        ...(env.accounts ? { multi: true } : {}),
        ...(actions.length ? { policy: binding(env) } : {}),
        scope,
      },
      600,
    );
    return {
      ticket,
      name,
      id: hash(ticket),
      actions,
      label: demo
        ? 'Fictional sample'
        : (env.MAIL_MODE === 'yahoo' ? 'Yahoo Mail' : 'AT&amp;T Mail') +
          ' · ' +
          env.MAIL_FOLDER,
      scope,
    };
  }
  async function approve({ id, signature, name }) {
    requireValid(
      /^[\w-]{43}$/.test(id) && clientTitles.has(name),
    );
    const key = createPublicKey({
      key: Buffer.from(
        writing ? env.PAIR_ACTION_KEY : env.PAIR_PUBLIC_KEY,
        'base64url',
      ),
      type: 'spki',
      format: 'der',
    });
    requireValid(
      key.asymmetricKeyType === 'ed25519' &&
        verify(
          null,
          Buffer.from([origin, name, id].join('\n')),
          key,
          Buffer.from(signature, 'base64url'),
        ),
    );
    await db.add('approved-' + name + '-' + id);
  }
  async function finish(ticket, proof) {
    const { state, name, client, redirect, challenge, scope: requested, rolling, multi, policy: requestedPolicy } = open(
      'pending',
      ticket,
    );
    const chosen = multi ? accountSelection(env, hash(ticket), requested, proof?.mailboxes) : env.connectionChoices
      ? selection(env, hash(ticket), requested, proof?.request) : null;
    const scope = chosen?.scope ?? requested;
    const policy = scope === requested ? requestedPolicy : undefined;
    const request = chosen?.request ?? hash(ticket);
    if (typeof env.browserApproval === 'function') {
      // An owner key alone is insufficient. Bind consent to this exact request,
      // including the chosen scopes and current action policy.
      validatePolicy({scope,policy,name,redirect});
      requireValid((!policy || proof?.allowChanges === 'yes') && equal(proof?.request,request) &&
        await env.browserApproval(proof?.owner,request));
    } else if (!(await db.has('approved-' + name + '-' + hash(ticket)))) {
      throw new PairingApprovalRequired('Approve this request in the pairing helper first');
    }
    await db.add('done-' + hash(ticket));
    const code = seal(
      'code',
      { name, client, redirect, challenge, scope, policy, filters:chosen?.filters, selected:chosen?.selected, rolling },
      120,
    );
    requireValid(identifyCallback(redirect, env) === name);
    const url = new URL(redirect);
    url.search = new URLSearchParams({ state, code, iss: origin }).toString();
    return url.href;
  }
  function authenticate(p, basic, grant) {
    const id = basic?.id ?? p.client_id;
    // A registration must be current for a new grant. Its anniversary
    // doesn't interrupt renewal or revocation of that same signed grant.
    const registeredAt = grant?.rolling && typeof id === 'string' && grant.client === hash(id)
      ? grant.approvedAt : undefined;
    const { method, redirect, name } = open('client', id, registeredAt);
    if (redirect !== undefined) requireValid(identifyCallback(redirect, env) === name);
    requireValid(
      !basic || (!p.client_secret && (!p.client_id || p.client_id === id)),
    );
    if (method === 'none') requireValid(!basic && !p.client_secret);
    else
      requireValid(
        (method === 'client_secret_basic') === !!basic &&
          equal(
            basic?.secret ?? p.client_secret,
            mac('secret:' + id, registration),
          ),
      );
    return hash(id);
  }
  function validatePolicy(data) {
    if (data.name === 'hosted') requireValid(identifyCallback(data.redirect, env) === 'hosted');
    if (data.scope.split(' ').some((s) => writeScopes.includes(s)))
      requireValid(writing && data.policy === binding(env));
  }
  async function active(data) {
    validatePolicy(data);
    requireValid(
      data.until > now() && !(await db.has('revoked-' + data.family)),
    );
  }
  async function token(p, basic) {
    validateResource(p);
    const fresh = p.grant_type === 'authorization_code';
    requireValid(fresh || p.grant_type === 'refresh_token');
    const data = open(
      fresh ? 'code' : 'refresh',
      fresh ? p.code : p.refresh_token,
    );
    const client = authenticate(p, basic, fresh ? undefined : data);
    validatePolicy(data);
    requireValid(data.client === client);
    if (fresh) {
      requireValid(
        p.redirect_uri === data.redirect &&
          /^[a-zA-Z0-9._~-]{43,128}$/.test(p.code_verifier || '') &&
          equal(hash(p.code_verifier), data.challenge),
      );
    } else await active(data);
    await db.add('used-' + data.nonce, fresh ? 1 : 31);
    const grant = {
      client,
      name: data.name,
      scope: data.scope,
      policy: data.policy,
      filters: data.filters,
      selected: data.selected,
      ...(data.name === 'hosted' ? { redirect: data.redirect } : {}),
      family: data.family || rand(),
      ...(data.rolling ? { rolling: true, approvedAt: fresh ? now() : data.approvedAt } : {}),
      until: fresh || data.rolling ? now() + 30 * day : data.until,
    };
    // Index a newly issued or refreshed connection. The next authenticated
    // call can retry indexing without losing a rotated refresh token.
    if (env.connections) await env.connections.remember(grant).catch(()=>{});
    const ttl = Math.min(1800, grant.until - now());
    return {
      token_type: 'Bearer',
      access_token: seal('access', grant, ttl),
      expires_in: ttl,
      scope: grant.scope,
      refresh_token: seal('refresh', grant, grant.until - now()),
    };
  }
  async function revoke(p, basic) {
    let grant;
    for (const type of ['refresh', 'access']) {
      try {
        grant = open(type, p.token);
        break;
      } catch {}
    }
    const client = authenticate(p, basic, grant);
    if (grant?.client === client) await db.add('revoked-' + grant.family, 31);
  }
  async function access(header) {
    const data = open('access', /^Bearer ([\w.-]+)$/i.exec(header || '')?.[1]);
    await active(data);
    const allowed = data.scope.split(' ');
    const session = {
      client: {
        name: data.name,
        ...(data.policy ? grantFor(data.name + ':' + data.family) : {}),
        scopes: allowed,
        read: allowed.includes('mail.read'),
        tokenExpires: new Date(data.exp * 1000).toISOString(),
      },
      env: {
        MAIL_MODE: env.MAIL_MODE,
        MAIL_FOLDER: env.MAIL_FOLDER,
        ALL_FOLDERS: env.connectionChoices === true && env.HIDE_NON_INBOX !== 'block' &&
          data.filters?.allFolders === true,
        MAIL_KEY: env.MAIL_KEY,
        MAIL_USER: env.MAIL_USER,
        REMOTE_IMAGE_HOSTS: env.REMOTE_IMAGE_HOSTS,
        HIDE_CODES: data.filters?.codes ? 'block' : env.HIDE_CODES,
        HIDE_FINANCIAL: data.filters?.financial ? 'block' : env.HIDE_FINANCIAL,
      },
    };
    const extra = env.connections ? await env.connections.remember(data) : [];
    if (!data.selected && !extra.length) return session;
    const options = choices(env,'authorized',data.scope);
    const selected = [...(data.selected ?? []), ...extra];
    session.accounts = selected.map(([id,key])=>{
      const box = env.accounts?.find(b=>b.id===id);
      const option = options[key];
      requireValid(box && option);
      const filters = option.filters;
      return {
        id,
        client:{...session.client, scopes:option.scope.split(' ')},
        env:{...session.env, MAIL_MODE:box.mode, MAIL_USER:box.user, MAIL_KEY:box.key,
          ALL_FOLDERS:filters.allFolders, HIDE_CODES:filters.codes?'block':env.HIDE_CODES,
          HIDE_FINANCIAL:filters.financial?'block':env.HIDE_FINANCIAL}
      };
    });
    if (!data.selected) session.accounts.unshift({id:'primary',client:session.client,env:session.env});
    // No implicit fallback to the primary mailbox, even for a one-item selection.
    return {accounts:session.accounts};
  }
  return {
    metadata,
    discovery,
    register,
    start,
    approve,
    finish,
    token,
    revoke,
    access,
  };
}
