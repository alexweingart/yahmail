import { createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const allScopes = [
  'search',
  'read',
  'mark',
  'archive',
  'move',
  'draft',
  'send',
  'reply',
  'trash',
].map((a) => 'mail.' + a);
const keys = new Map();
export const digest = (value) =>
  createHash('sha256').update(value).digest('hex');

function secureURL(value) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.search
  )
    throw Error();
  return url;
}

export function metadata(env) {
  const base = secureURL(env.PUBLIC_ORIGIN);
  if (base.origin !== env.PUBLIC_ORIGIN) throw Error();
  secureURL(env.OAUTH_ISSUER);
  return {
    resource: base.origin + '/mcp',
    authorization_servers: [env.OAUTH_ISSUER],
    scopes_supported: allScopes,
    bearer_methods_supported: ['header'],
  };
}

export async function authorize(header, env, verifier) {
  const token = /^Bearer ([^\s]{32,8192})$/i.exec(header)?.[1];
  if (!token) throw Error();
  const clients = JSON.parse(env.CLIENTS);
  if (!Array.isArray(clients)) throw Error();
  let matches, scopes, tokenExpires;
  if (env.AUTH_MODE === 'oauth') {
    const { resource } = metadata(env);
    const url = secureURL(env.OAUTH_JWKS);
    if (!keys.has(url.href)) keys.set(url.href, createRemoteJWKSet(url));
    const { payload } = await jwtVerify(token, verifier ?? keys.get(url.href), {
      algorithms: ['RS256', 'ES256'],
      issuer: env.OAUTH_ISSUER,
      audience: resource,
      requiredClaims: ['sub', 'exp', 'iat', 'client_id', 'scope'],
      maxTokenAge: '1h',
    });
    if (
      !env.OWNER_SUB ||
      payload.sub !== env.OWNER_SUB ||
      typeof payload.client_id !== 'string'
    )
      throw Error();
    matches = clients.filter((c) => c.id === payload.client_id);
    scopes = payload.scope.split(' ');
    tokenExpires = new Date(
      Math.min(payload.exp, payload.iat + 3600) * 1000,
    ).toISOString();
  } else if (env.AUTH_MODE === 'keys') {
    const hash = digest(token);
    matches = clients.filter(
      (c) => c.sha256 === hash && Date.parse(c.expires) > Date.now(),
    );
    scopes = allScopes;
  } else throw Error();
  const [client] = matches;
  if (
    matches.length !== 1 ||
    (client.expires != null && !(Date.parse(client.expires) > Date.now())) ||
    !/^[\w-]{1,40}$/.test(client.name ?? '') ||
    !scopes.some((s) => allScopes.includes(s))
  )
    throw Error();
  return {
    id: client.id,
    name: client.name,
    tokenExpires,
    scopes,
    mailboxId: client.mailboxId,
    read: client.read === true && scopes.includes('mail.read'),
  };
}
