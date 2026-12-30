import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStorage } from '../hosting/sqlite.js';
import { allowed, enroll, ownerEnv, settings } from '../lib/browser-owner.js';
import { paired } from '../lib/pair.js';
const token = randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(token).digest('hex');
const env = {
  PUBLIC_ORIGIN: 'https://mail.example.org',
  AUTH_MODE: 'paired',
  PAIR_SECRET: 'a'.repeat(64),
  MAIL_MODE: 'att',
  MAIL_FOLDER: 'INBOX',
  MAIL_USER: 'example@att.net',
  HIDE_CODES: 'block',
  HIDE_FINANCIAL: 'block',
  PAIR_ACTIONS: 'native',
  BROWSER_SETUP: hash + '.' + (Date.now() + 3600000),
};
const data = {
  password: 'fakepassword1234',
  consent: true,
  access: 'write',
  publicKey: generateKeyPairSync('ed25519')
    .publicKey.export({ format: 'der', type: 'spki' })
    .toString('base64url'),
};
test('closed by default, rejects expired links, unsafe overrides and invalid credentials', async () => {
  assert(!allowed(env, 'x'.repeat(43)));
  assert(!allowed(env, token, Date.now() + 86400000));
  assert.throws(() => settings({ ...env, MAIL_KEY: 'present' }));
  assert.throws(() => settings({ ...env, HIDE_CODES: 'off' }));
  const read = async () => null;
  const no = async () => {
    throw Error('denied');
  };
  assert.equal(await enroll(env, '', data, no, read, no), 403);
  for (const body of [
    { ...data, consent: false },
    { ...data, host: 'other' },
    { ...data, password: 'short' },
    { ...data, publicKey: 'a'.repeat(59) },
  ])
    assert.equal(await enroll(env, token, body, no, read, no), 400);
  assert.equal(
    await enroll({ ...env, PAIR_ACTIONS: '' }, token, data, no, read, no),
    400,
  );
  assert.equal(await enroll(env, token, data, no, read, no), 429);
  assert.equal(await enroll(env, token, data, no, read, async () => {}), 422);
});
for (const access of ['read', 'write'])
  test(
    'private one-time setup persists ' + access + ' only, past launch expiry',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'ym-browser-'));
      let now = Date.now();
      const db = openStorage(dir, () => now);
      try {
        const save = () =>
          enroll(
            env,
            token,
            { ...data, access },
            async () => {},
            db.get,
            db.put,
          );
        assert.equal(await save(), 201);
        assert.equal(await save(), 409);
        const item = await db.get(settings(env).path);
        const bytes = Buffer.from(
          await new Response(item.stream).arrayBuffer(),
        );
        assert(!bytes.includes(data.password));
        now += 50 * 86400000;
        const result = await ownerEnv(
          { ...env, BROWSER_SETUP: hash + '.1000000000000' },
          db.get,
        );
        assert.equal(result.MAIL_KEY, data.password);
        assert.equal(
          paired(result).discovery.scopes_supported.includes('mail.send'),
          access === 'write',
        );
        await assert.rejects(
          ownerEnv({ ...env, PAIR_SECRET: 'b'.repeat(64) }, db.get),
        );
        await assert.rejects(
          ownerEnv({ ...env, MAIL_USER: 'other@att.net' }, db.get),
        );
        bytes[30] ^= 1;
        await assert.rejects(
          ownerEnv(env, async () => ({
            statusCode: 200,
            stream: new Response(bytes).body,
          })),
        );
      } finally {
        db.close();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
