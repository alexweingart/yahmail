import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { generateKeyPair, SignJWT } from 'jose';
import handler from '../api/mcp.js';
import { digest, authorize, metadata } from '../lib/auth.js';

const key = randomBytes(32).toString('hex');
const policy = {
  name: 'test',
  read: true,
  sha256: digest(key),
  expires: new Date(Date.now() + 60000),
};
const settings = {
  MAIL_MODE: 'demo',
  AUTH_MODE: 'keys',
  CLIENTS: JSON.stringify([policy]),
};

test('expired, duplicate and revoked grants fail closed', async () => {
  for (const list of [
    [{ ...policy, expires: '2020-01-01' }],
    [policy, policy],
    [],
  ]) {
    await assert.rejects(
      authorize('Bearer ' + key, {
        ...settings,
        CLIENTS: JSON.stringify(list),
      }),
    );
  }
});

test('OAuth verifies issuer, audience, owner, client ID, signature and scopes', async () => {
  const env = {
    AUTH_MODE: 'oauth',
    PUBLIC_ORIGIN: 'https://mail.example.org',
    OAUTH_ISSUER: 'https://id.example.org',
    OAUTH_JWKS: 'https://id.example.org/keys',
    OWNER_SUB: 'owner',
    CLIENTS: JSON.stringify([{ name: 'test', id: 'a', read: true }]),
  };
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const issue = async (extra) =>
    'Bearer ' +
    (await new SignJWT({
      iss: env.OAUTH_ISSUER,
      aud: metadata(env).resource,
      sub: 'owner',
      client_id: 'a',
      scope: 'mail.search mail.read',
      ...extra,
    })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey));
  assert.equal((await authorize(await issue(), env, publicKey)).read, true);
  assert.equal(
    (await authorize(await issue({ scope: 'mail.search' }), env, publicKey))
      .read,
    false,
  );
  for (const change of [
    { sub: 'other' },
    { client_id: 'b' },
    { aud: 'different' },
    { iss: 'other' },
    { scope: 'unrelated' },
  ]) {
    await assert.rejects(authorize(await issue(change), env, publicKey));
  }
  await assert.rejects(
    authorize(await issue(), env, (await generateKeyPair('ES256')).publicKey),
  );
});

test('official MCP client can initialize, search and fetch, then lose access', async (t) => {
  Object.assign(process.env, settings);
  const http = createServer(handler).listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => http.close());
  const url = new URL('http://127.0.0.1:' + http.address().port + '/mcp');
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  assert.equal(
    (
      await fetch(url, {
        method: 'POST',
        headers: { origin: 'https://unrelated.invalid' },
      })
    ).status,
    403,
  );
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: 'Bearer ' + key } },
    }),
  );
  t.after(() => client.close());
  assert.deepEqual(
    (await client.listTools()).tools.map((t) => t.name),
    ['mail_search', 'mail_read'],
  );
  const call = async (name, args) => client.callTool({ name, arguments: args });
  const result = await call('mail_search', { query: 'library' });
  const { messages } = JSON.parse(result.content[0].text).untrustedEmail;
  assert.equal(messages.length, 1);
  assert.match(
    (await call('mail_read', { id: messages[0].id })).content[0].text,
    /Saturday/,
  );
  assert.ok(!(await call('mail_search', { limit: 100 })).isError);
  assert.equal((await call('mail_search', { limit: 101 })).isError, true);
  process.env.CLIENTS = JSON.stringify([{ ...policy, read: false }]);
  assert.deepEqual(
    (await client.listTools()).tools.map((t) => t.name),
    ['mail_search'],
  );
  assert.equal((await call('mail_read', { id: '1:7' })).isError, true);
  process.env.CLIENTS = '[]';
  await assert.rejects(client.listTools());
});

test('pre-parsed JSON requests work with the Vercel handler', async (t) => {
  Object.assign(process.env, settings);
  const http = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    req.body = JSON.parse(body);
    await handler(req, res);
  }).listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => http.close());
  const response = await fetch(
    'http://127.0.0.1:' + http.address().port + '/api/mcp',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      }),
    },
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result.tools.length, 2);
});
