import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { generateKeyPairSync, sign, createHash, randomUUID } from 'node:crypto';
import { openStorage } from '../hosting/sqlite.js';
import { cooldown } from '../lib/cooldown.js';
import { staging } from '../lib/uploads.js';

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'yahmail-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
test('disk identity, expiry, atomic writes, sign-in cooldowns and encrypted uploads survive restart', async (t) => {
  const root = temp(t);
  let now = Date.now();
  const open = () => openStorage(root, () => now);
  let a = open();
  const id = a.bind('test');
  const options = { access: 'private', ttlDays: 1, allowOverwrite: false };
  await a.put('marker', '1', options);
  const env = {
    AUTH_MODE: 'paired',
    PAIR_SECRET: id,
    BLOB_READ_WRITE_TOKEN: 'mock',
  };
  const files = (io) => staging(env, { id: 'owner' }, io, () => now);
  const input = Buffer.from('sample file');
  const part = await files(a).upload({ base64: input.toString('base64') });
  const path = 'mail/uploads/' + part.receipt.split('.')[0] + '.enc';
  const raw = await new Response((await a.get(path)).stream).arrayBuffer();
  assert.ok(!Buffer.from(raw).includes(input));
  const limit = cooldown(a.get, a.put);
  await limit.save({ until: now, delay: 300000 });
  a.close();
  a = open();
  const b = open();
  t.after(() => {
    a.close();
    b.close();
  });
  assert.equal(b.bind('test'), id);
  const fresh = openStorage(temp(t));
  assert.notEqual(fresh.bind('test'), id);
  fresh.close();
  const restored = await files(b).resolve([
    { parts: [part.receipt], sha256: part.sha256 },
  ]);
  assert.equal(restored[0].base64, input.toString('base64'));
  await assert.rejects(b.put('marker', '1', options));
  const ca = cooldown(a.get, a.put),
    cb = cooldown(b.get, b.put);
  const previous = await ca.load();
  assert.equal(await ca.reserve(previous, now), 0);
  assert.equal(await cb.reserve(previous, now), now + 300000);
  now += 86400001;
  assert.equal(await b.get('marker'), null);
  assert.equal(await b.get(path), null);
  await b.put('marker', '1', options);
});

test(
  'portable HTTPS proxy contract, OAuth, sample searches, replay protection and persisted revocation',
  { timeout: 90000 },
  async (t) => {
    const root = temp(t);
    const host = 'mail.example.org',
      origin = 'https://' + host;
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const config = {
      AUTH_MODE: 'paired',
      MAIL_MODE: 'demo',
      PUBLIC_ORIGIN: origin,
      PAIR_SECRET: 'd'.repeat(64),
      PAIR_PUBLIC_KEY: publicKey
        .export({ format: 'der', type: 'spki' })
        .toString('base64url'),
    };
    let child, port;
    const image = process.env.TEST_YAHMAIL_IMAGE;
    const name = 'yahmail-test-' + randomUUID();
    const docker = (...args) =>
      execFileSync('docker', args, { encoding: 'utf8', timeout: 20000 }).trim();
    async function stop() {
      if (image) {
        docker('rm', '-f', name);
        return;
      }
      if (child?.exitCode === null) {
        child.kill();
        await once(child, 'exit');
      }
    }
    t.after(async () => {
      try {
        await stop();
      } finally {
        if (image) docker('volume', 'rm', name);
      }
    });
    function call(path, body, headers = {}) {
      return new Promise((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port,
            path,
            method: body === undefined ? 'GET' : 'POST',
            headers: { host, ...headers },
          },
          (res) => {
            let data = '';
            res.on('data', (buf) => (data += buf));
            res.on('end', () =>
              resolve({ status: res.statusCode, headers: res.headers, data }),
            );
          },
        );
        req.on('error', reject);
        req.end(body);
      });
    }
    async function start() {
      if (image) {
        docker(
          'run',
          '-d',
          '--name',
          name,
          '--read-only',
          '-v',
          name + ':/data',
          '-p',
          '127.0.0.1::8080',
          ...Object.entries(config).flatMap(([k, v]) => ['-e', k + '=' + v]),
          image,
        );
        port = Number(docker('port', name, '8080/tcp').split(':').at(-1));
        for (let i = 0; i < 100; i++) {
          try {
            if ((await call('/healthz')).data === 'ok') return;
          } catch {}
          await new Promise((r) => setTimeout(r, 100));
        }
        throw Error(docker('logs', name));
      }
      child = spawn(process.execPath, ['hosting/server.js'], {
        env: { ...config, PORT: '0', YAHMAIL_DATA: root },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      port = await new Promise((resolve, reject) => {
        child.once('exit', () => reject(Error('Server exited')));
        child.stdout.once('data', (buf) =>
          resolve(Number(buf.toString().match(/port (\d+)/)[1])),
        );
      });
    }
    await start();
    assert.equal((await call('/healthz')).data, 'ok');
    assert.equal((await call('/api/admin')).status, 404);
    assert.equal((await call('/mcp', '')).status, 401);
    assert.equal(
      (await call('/mcp', '', { host: 'evil.invalid' })).status,
      403,
    );
    assert.equal(
      (await call('/mcp', '', { origin: 'https://evil.invalid' })).status,
      403,
    );
    assert.equal(
      (await call('/api/oauth/register', 'x'.repeat(16385))).status,
      413,
    );
    for (const suffix of ['', '/mcp']) {
      assert.equal(
        JSON.parse(
          (await call('/.well-known/oauth-protected-resource' + suffix)).data,
        ).resource,
        origin + '/mcp',
      );
      assert.equal(
        JSON.parse(
          (await call('/.well-known/oauth-authorization-server' + suffix)).data,
        ).issuer,
        origin,
      );
    }
    const post = (op, body) =>
      call('/api/oauth/' + op, JSON.stringify(body), {
        'content-type': 'application/json',
      });
    const form = (op, params) =>
      call('/api/oauth/' + op, new URLSearchParams(params).toString(), {
        'content-type': 'application/x-www-form-urlencoded',
      });
    const redirect_uri = 'https://claude.ai/api/mcp/auth_callback';
    const { client_id } = JSON.parse(
      (await post('register', { redirect_uris: [redirect_uri] })).data,
    );
    const code_verifier = 'a'.repeat(56);
    const params = new URLSearchParams({
      client_id,
      redirect_uri,
      state: 'test',
      response_type: 'code',
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256')
        .update(code_verifier)
        .digest('base64url'),
    });
    const auth = await call('/api/oauth/authorize?' + params);
    const id = auth.data.match(/<pre>claude ([\w-]+)<\/pre>/)[1];
    const cookie = auth.headers['set-cookie'][0].split(';')[0];
    const signature = sign(
      null,
      Buffer.from([origin, 'claude', id].join('\n')),
      privateKey,
    ).toString('base64url');
    assert.equal(
      (await post('approve', { name: 'claude', id, signature })).status,
      200,
    );
    const finish = await call('/api/oauth/finish', '', { cookie, origin });
    assert.equal(finish.status, 303);
    const code = new URL(finish.headers.location).searchParams.get('code');
    const grant = {
      grant_type: 'authorization_code',
      code,
      redirect_uri,
      client_id,
      code_verifier,
    };
    const tokens = JSON.parse((await form('token', grant)).data);
    const search = () =>
      call(
        '/mcp',
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'mail_search', arguments: { query: 'library' } },
        }),
        {
          authorization: 'Bearer ' + tokens.access_token,
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
      );
    assert.match((await search()).data, /Library hours/);
    await stop();
    await start();
    assert.equal((await form('token', grant)).status, 400);
    assert.match((await search()).data, /Library hours/);
    assert.equal(
      (await form('revoke', { client_id, token: tokens.refresh_token })).status,
      200,
    );
    await stop();
    await start();
    assert.equal((await search()).status, 401);
  },
);
