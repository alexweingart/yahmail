import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { paired, store } from '../lib/pair.js';
import { tools } from '../lib/tools.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

for (const [name, redirect_uri, mode, domain] of [
  ['claude', 'https://claude.ai/api/mcp/auth_callback'],
  ['local', 'http://127.0.0.1:58721/callback'],
  ['local', 'http://localhost:6274/oauth/callback'],
  ['hosted', 'https://assistant.example.org/oauth/return'],
  ['chatgpt', 'https://chatgpt.com/connector_platform_oauth_redirect'],
].flatMap(([name, uri]) => [
  [name, uri, 'att', 'att.net'],
  [name, uri, 'yahoo', 'yahoo.com'],
])) {
  test(
    mode +
      ' ' +
      name +
      ' fresh paired grant, signed consent, native permissions and revocation',
    async (t) => {
      const { publicKey, privateKey } = generateKeyPairSync('ed25519');
      const env = {
        AUTH_MODE: 'paired',
        PAIR_HTTPS_CALLBACKS: 'https://assistant.example.org/oauth/return',
        PUBLIC_ORIGIN: 'https://example.org',
        PAIR_ACTIONS: 'native',
        PAIR_PUBLIC_KEY: 'old',
        PAIR_ACTION_KEY: publicKey
          .export({ format: 'der', type: 'spki' })
          .toString('base64url'),

        PAIR_SECRET: 'b'.repeat(64),
        MAIL_MODE: mode,
        MAIL_FOLDER: 'INBOX',
        MAIL_USER: 'test@' + domain,
        MAIL_KEY: 'synthetic-only',
        HIDE_CODES: 'true',
        HIDE_FINANCIAL: 'true',
      };
      const used = new Set();
      t.mock.method(store, 'add', async (k) => {
        if (used.has(k)) throw Error();
        used.add(k);
      });
      t.mock.method(store, 'has', async (k) => used.has(k));
      const api = paired(env);
      const { client_id } = api.register({ redirect_uris: [redirect_uri] });
      const code_verifier = 'w'.repeat(55);
      async function auth(scope) {
        const { id, ticket } = api.start({
          client_id,
          redirect_uri,
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256')
            .update(code_verifier)
            .digest('base64url'),
          state: 'state',
          response_type: 'code',
          scope,
        });
        await api.approve({
          name,
          id,
          signature: sign(
            null,
            Buffer.from([env.PUBLIC_ORIGIN, name, id].join('\n')),
            privateKey,
          ).toString('base64url'),
        });
        const code = new URL(await api.finish(ticket)).searchParams.get('code');
        const token = await api.token({
          client_id,
          redirect_uri,
          code_verifier,
          code,
          grant_type: 'authorization_code',
        });
        return token.access_token;
      }
      const read = await api.access(
        'Bearer ' + (await auth('mail.search mail.read')),
      );
      assert.equal(read.client.modes, undefined);
      const token = await auth();
      const session = await api.access('Bearer ' + token);
      await assert.rejects(
        paired({ ...env, PAIR_ACTIONS: 'off' }).access('Bearer ' + token),
      );
      await assert.rejects(
        paired({ ...env, MAIL_USER: 'another@' + domain }).access(
          'Bearer ' + token,
        ),
      );
      const calls = [];
      const server = tools(
        session.client,
        session.env,
        async (cfg, action) => {
          assert.equal(cfg.host, 'imap.mail.' + domain);
          assert.equal(cfg.user, env.MAIL_USER);
          calls.push(action);
          return { action };
        },
        env,
      );
      const client = new Client({ name: 'test', version: '1' });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await server.connect(a);
      await client.connect(b);
      t.after(async () => {
        await client.close();
        await server.close();
      });
      const advertised = (await client.listTools()).tools;
      assert.equal(advertised.length, 9);
      assert.equal(new Set(advertised.map((tool) => tool.title)).size, 9);
      for (const tool of advertised) {
        assert.ok(tool.title);
        assert.equal(tool.title, tool.annotations.title);
        assert.equal(
          tool.annotations.readOnlyHint,
          ['mail_read', 'mail_search'].includes(tool.name),
        );
      }
      assert.equal(
        client.getServerVersion().icons[0].src,
        env.PUBLIC_ORIGIN + '/yahmail.png?v=3',
      );
      for (const t of advertised.filter((t) =>
        ['mail_draft', 'mail_send', 'mail_reply'].includes(t.name),
      )) {
        assert.doesNotMatch(JSON.stringify(t.inputSchema), /allOf|\\p\{/);
      }
      const bad = await client.callTool({
        name: 'mail_send',
        arguments: { to: 'bad', subject: 'title', text: 'test' },
      });
      assert.equal(bad.isError, true);
      assert.deepEqual(calls, []);
      assert.doesNotMatch(
        JSON.stringify(advertised),
        /requestApproval|mail_approval_status/,
      );
      const call = async (action, args) => {
        const r = await client.callTool({
          name: 'mail_' + action,
          arguments: args,
        });
        assert.ok(!r.isError);
        return JSON.parse(r.content[0].text);
      };
      const msg = {
        to: env.MAIL_USER,
        subject: 'sample',
        text: 'private body',
      };
      const id = '1:1';
      for (const [action, args] of Object.entries({
        mark: { id, seen: true },
        archive: { id },
        move: { id, folder: 'Test' },
        draft: msg,
      }))
        await call(action, args);
      assert.deepEqual(calls, ['mark', 'archive', 'move', 'draft']);
      for (const [action, args] of Object.entries({
        send: msg,
        reply: { id, ...msg },
        trash: { id },
      })) {
        for (const requestApproval of [true, false]) {
          const old = await client.callTool({
            name: 'mail_' + action,
            arguments: { ...args, requestApproval },
          });
          assert.equal(old.isError, true);
        }
        assert.equal((await call(action, args)).status, 'completed');
      }
      assert.deepEqual(calls, [
        'mark',
        'archive',
        'move',
        'draft',
        'send',
        'reply',
        'trash',
      ]);
      await api.revoke({ client_id, token });
      await assert.rejects(api.access('Bearer ' + token));
    },
  );
}

import oauthHandler from '../api/oauth.js';
test('cached ChatGPT scopes require separate signed owner consent to add actions', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const env = {
    AUTH_MODE: 'paired',
    PUBLIC_ORIGIN: 'https://example.org',
    PAIR_ACTIONS: 'native',
    PAIR_PUBLIC_KEY: 'old',
    PAIR_ACTION_KEY: publicKey
      .export({ format: 'der', type: 'spki' })
      .toString('base64url'),

    PAIR_SECRET: 'b'.repeat(64),
    MAIL_MODE: 'att',
    MAIL_FOLDER: 'INBOX',
    MAIL_USER: 'test@att.net',
    MAIL_KEY: 'synthetic-only',
    HIDE_CODES: 'true',
    HIDE_FINANCIAL: 'true',
  };
  const old = process.env;
  process.env = { ...old, ...env };
  t.after(() => {
    process.env = old;
  });
  const used = new Set();
  t.mock.method(store, 'add', async (k) => {
    if (used.has(k)) throw Error();
    used.add(k);
  });
  t.mock.method(store, 'has', async (k) => used.has(k));
  const api = paired(env),
    redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const { client_id } = api.register({ redirect_uris: [redirect_uri] });
  const code_verifier = 'x'.repeat(45);
  const request = new URLSearchParams({
    client_id,
    redirect_uri,
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256')
      .update(code_verifier)
      .digest('base64url'),
    state: 's',
    scope: 'mail.search mail.read offline_access',
  });
  const run = async (method, url, cookie = '') => {
    const headers = {};
    let status, body;
    await oauthHandler(
      {
        method,
        url,
        headers: { host: 'example.org', origin: env.PUBLIC_ORIGIN, cookie },
      },
      {
        setHeader(k, v) {
          headers[k] = v;
        },
        writeHead(n, h) {
          status = n;
          Object.assign(headers, h);
          return this;
        },
        end(v) {
          body = v;
        },
      },
    );
    return { headers, status, body };
  };
  delete process.env.PAIR_ACTIONS;
  const stale = await run('GET', '/api/oauth/authorize?' + request + '+mail.send+mail.trash');
  assert.equal(stale.status, 200);
  assert.match(stale.body, /Read-only/);
  assert.doesNotMatch(stale.body, /Allow mailbox actions/);
  for (const scope of ['mail.send', 'mail.read mail.unknown']) {
    const bad = new URLSearchParams(request);
    bad.set('scope', scope);
    assert.equal((await run('GET', '/api/oauth/authorize?' + bad)).status, 400);
  }
  process.env.PAIR_ACTIONS = env.PAIR_ACTIONS;
  const auth = await run('GET', '/api/oauth/authorize?' + request);
  const cookie = auth.headers['Set-Cookie']
    .map((s) => s.split(';')[0])
    .join('; ');
  const ids = [...auth.body.matchAll(/<pre>chatgpt ([\w-]+)<\/pre>/g)].map(
    (m) => m[1],
  );
  assert.equal(ids.length, 2);
  const id = ids[1];
  await api.approve({
    name: 'chatgpt',
    id,
    signature: sign(
      null,
      Buffer.from([env.PUBLIC_ORIGIN, 'chatgpt', id].join('\n')),
      privateKey,
    ).toString('base64url'),
  });
  const unsigned = await run('POST', '/api/oauth/finish', cookie);
  assert.equal(unsigned.status, 400);
  assert.match(unsigned.body, /Approve in the pairing terminal first/);
  assert.doesNotMatch(unsigned.body, /access=actions/);
  const result = await run('POST', '/api/oauth/finish?access=actions', cookie);
  assert.equal(result.status, 303);
  const code = new URL(result.headers.Location).searchParams.get('code');
  const token = await api.token({
    client_id,
    redirect_uri,
    code,
    code_verifier,
    grant_type: 'authorization_code',
  });
  assert.match(token.scope, /mail.send/);
});
