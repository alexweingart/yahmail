import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import admin from '../api/admin.js';
import {
  adminSettings,
  Conflict,
  InvalidSettings,
  loadSettings,
} from '../lib/settings.js';
import { access } from '../lib/access.js';
import { digest } from '../lib/auth.js';

const secret = () => randomBytes(32).toString('hex');
const token = secret();
const password = secret();
const first = {
  version: 0,
  mailboxes: [
    {
      id: 'personal',
      label: 'Personal',
      provider: 'att',
      user: 'test@att.net',
      password,
    },
  ],
  clients: [
    {
      id: '1',
      name: 'phone',
      mailboxId: 'personal',
      read: false,
      expires: new Date(Date.now() + 86400000).toISOString(),
      token,
    },
  ],
};

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { ADMIN_SECRET: secret(), SETTINGS_FILE: join(dir, 'settings.enc') };
}

test('file settings encrypt credentials and preserve omitted secrets by id', async (t) => {
  const env = await setup(t);
  assert.equal(await loadSettings({}), null);
  assert.equal(await loadSettings(env), null);
  const saved = await adminSettings(env, first);
  assert.equal(saved.authMode, 'keys');
  assert.equal(saved.version, 1);
  assert.equal(saved.mailboxes[0].host, 'imap.mail.att.net');
  assert.equal((await stat(env.SETTINGS_FILE)).mode & 0o777, 0o600);
  const file = await readFile(env.SETTINGS_FILE, 'utf8');
  for (const value of [
    password,
    token,
    digest(token),
    'test@att.net',
    env.ADMIN_SECRET,
  ])
    assert.ok(!file.includes(value));
  for (const value of [password, token, digest(token), env.ADMIN_SECRET])
    assert.ok(!JSON.stringify(saved).includes(value));
  assert.deepEqual(await adminSettings(env), saved);
  await assert.rejects(loadSettings({ ...env, ADMIN_SECRET: secret() }));
  await assert.rejects(loadSettings({ ...env, VERCEL: '1' }));
  await assert.rejects(
    loadSettings({ ...env, SETTINGS_FILE: 'public/settings.enc' }),
  );
  saved.clients[0].read = true;
  const next = await adminSettings(env, saved);
  const raw = await loadSettings(env);
  assert.equal(raw.mailboxes[0].password, password);
  assert.equal(raw.clients[0].sha256, digest(token));
  assert.ok(!('token' in raw.clients[0]));
  assert.equal((await access('Bearer ' + token, env)).client.read, true);
  await adminSettings(env, { ...next, clients: [] });
  await assert.rejects(access('Bearer ' + token, env));
});

test('CAS allows one writer and rejects stale versions', async (t) => {
  const env = await setup(t);
  const results = await Promise.allSettled([
    adminSettings(env, first),
    adminSettings(env, first),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.some((r) => r.reason instanceof Conflict));
  await assert.rejects(adminSettings(env, first), Conflict);
});

test('restrict hosts, mailbox identities, grants, and credential inputs', async (t) => {
  const env = await setup(t);
  const saved = await adminSettings(env, first);
  const [box] = saved.mailboxes;
  const [grant] = saved.clients;
  const other = { ...box, id: 'other', password };
  for (const changes of [
    { mailboxes: [{ ...box, provider: 'imap' }] },
    { mailboxes: [{ ...box, host: 'imap.mail.yahoo.com' }] },
    { mailboxes: [{ ...box, user: 'other@att.net' }] },
    { mailboxes: [box, other], clients: [{ ...grant, mailboxId: 'other' }] },
    { clients: [{ ...grant, sha256: digest(token) }] },
    { clients: [{ ...grant, token: env.ADMIN_SECRET }] },
    { clients: [{ ...grant, name: 'bad name' }] },
    { clients: [grant, grant] },
    { mailboxes: [] },
  ])
    await assert.rejects(
      adminSettings(env, { ...saved, ...changes }),
      InvalidSettings,
    );
});

test('OAuth clients have no bearer key and retain their externally assigned ID', async (t) => {
  const env = { ...(await setup(t)), AUTH_MODE: 'oauth' };
  const result = await adminSettings(env, {
    ...first,
    clients: [
      { id: 'ext-123', name: 'external', mailboxId: 'personal', read: false },
    ],
  });
  assert.equal(result.authMode, 'oauth');
  assert.equal(result.clients[0].id, 'ext-123');
  await assert.rejects(loadSettings({ ...env, AUTH_MODE: 'keys' }));
});

test('Upstash REST uses atomic ciphertext CAS and fails closed on a storage error', async (t) => {
  const env = {
    ADMIN_SECRET: secret(),
    VERCEL: '1',
    UPSTASH_REDIS_REST_URL: 'https://unit.upstash.io',
    UPSTASH_REDIS_REST_TOKEN: secret(),
  };
  let raw = null;
  let fail = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, env.UPSTASH_REDIS_REST_URL);
    assert.equal(
      options.headers.Authorization,
      'Bearer ' + env.UPSTASH_REDIS_REST_TOKEN,
    );
    assert.equal(options.redirect, 'error');
    assert.ok(!options.body.includes(password));
    if (fail) return Response.json({ error: 'unavailable' }, { status: 503 });
    const [command, , , , before, after] = JSON.parse(options.body);
    if (command === 'GET') return Response.json({ result: raw });
    assert.equal(command, 'EVAL');
    if ((raw ?? '') !== before) return Response.json({ result: 0 });
    raw = after;
    return Response.json({ result: 1 });
  });
  const saved = await adminSettings(env, first);
  assert.deepEqual(await adminSettings(env), saved);
  await adminSettings(env, saved);
  assert.equal((await loadSettings(env)).mailboxes[0].password, password);
  fail = true;
  await assert.rejects(loadSettings(env));
});

test('HTTP admin gates origins and authentication, rejects stale and invalid updates', async (t) => {
  const env = await setup(t);
  for (const k of [
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
    'PUBLIC_ORIGIN',
    'VERCEL',
    'AUTH_MODE',
  ])
    delete process.env[k];
  Object.assign(process.env, env, {
    VERCEL_PROJECT_PRODUCTION_URL: 'production.example',
  });
  const server = createServer(admin);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/admin';
  const headers = {
    authorization: 'Bearer ' + env.ADMIN_SECRET,
    origin: 'https://production.example',
    'content-type': 'application/json',
  };
  assert.equal((await fetch(url)).status, 401);
  assert.equal(
    (
      await fetch(url, {
        headers: { ...headers, origin: 'https://other.example' },
      })
    ).status,
    403,
  );
  const get = await fetch(url, { headers });
  assert.match(get.headers.get('cache-control'), /no-store/);
  assert.equal((await get.json()).version, 0);
  const post = (data) =>
    fetch(url, { method: 'POST', headers, body: JSON.stringify(data) });
  assert.equal((await post({})).status, 400);
  const result = await post(first);
  assert.equal(result.status, 200);
  assert.ok(!(await result.text()).includes(password));
  assert.equal((await post(first)).status, 409);
});

test('two mailboxes stay isolated when an owner changes filters and revokes a grant', async (t) => {
  const env = await setup(t);
  const otherKey = secret();
  const saved = await adminSettings(env, {
    version: 0,
    mailboxes: [
      ...first.mailboxes,
      {
        id: 'family',
        provider: 'yahoo',
        user: 'family@yahoo.com',
        password: secret(),
        label: 'Family',
        folder: 'Travel',
        privacy: { hideFinancial: false, blockedSenders: ['@bank.example'] },
      },
    ],
    clients: [
      ...first.clients,
      {
        ...first.clients[0],
        id: '2',
        name: 'laptop',
        token: otherKey,
        mailboxId: 'family',
        read: true,
      },
    ],
  });
  const lookup = (k) => access('Bearer ' + k, env);
  const a = await lookup(token),
    b = await lookup(otherKey);
  assert.equal(a.env.MAIL_MODE, 'att');
  assert.equal(a.env.MAIL_FOLDER, 'INBOX');
  assert.equal(a.env.privacy.hideFinancial, false);
  assert.equal(a.client.read, false);
  assert.equal(b.env.MAIL_USER, 'family@yahoo.com');
  assert.equal(b.env.MAIL_FOLDER, 'Travel');
  assert.equal(b.env.privacy.hideFinancial, false);
  assert.deepEqual(b.env.privacy.blockedSenders, ['@bank.example']);
  assert.equal(b.client.read, true);
  await assert.rejects(
    adminSettings(env, {
      ...saved,
      mailboxes: [
        saved.mailboxes[0],
        { ...saved.mailboxes[1], folder: 'INBOX' },
      ],
    }),
    InvalidSettings,
  );
  saved.mailboxes[1].privacy.hideCodes = 'redact';
  saved.mailboxes[1].privacy.hideFinancial = true;
  saved.clients.shift();
  await adminSettings(env, saved);
  await assert.rejects(lookup(token));
  assert.equal((await lookup(otherKey)).env.privacy.hideFinancial, true);
  assert.equal((await lookup(otherKey)).env.privacy.hideCodes, 'redact');
});

test('the HTTP MCP handler applies managed permission changes without restarting', async (t) => {
  const env = await setup(t);
  for (const name of [
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
    'AUTH_MODE',
    'VERCEL',
  ])
    delete process.env[name];
  Object.assign(process.env, env);
  const { default: handler } = await import('../api/mcp.js');
  const http = createServer(handler);
  await new Promise((done) => http.listen(0, '127.0.0.1', done));
  t.after(() => http.close());
  const list = () =>
    fetch('http://127.0.0.1:' + http.address().port + '/mcp', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      }),
    });
  assert.equal((await list()).status, 401);
  const saved = await adminSettings(env, first);
  const names = async () =>
    (await (await list()).json()).result.tools.map((x) => x.name);
  assert.deepEqual(await names(), ['mail_search']);
  saved.clients[0].read = true;
  const edited = await adminSettings(env, saved);
  assert.deepEqual(await names(), ['mail_search', 'mail_read']);
  await adminSettings(env, { ...edited, clients: [] });
  assert.equal((await list()).status, 401);
});
