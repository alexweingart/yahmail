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
  assert.throws(() => settings({ ...env, HIDE_CODES: 'invalid' }));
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
for (const codes of [true, false])
  for (const financial of [true, false]) {
    test(
      'enrollment persists filter choices ' +
        JSON.stringify({ codes, financial }),
      async () => {
        const config = { ...env, HIDE_CODES: 'off', HIDE_FINANCIAL: 'off' };
        const dir = mkdtempSync(join(tmpdir(), 'ym-choice-'));
        const db = openStorage(dir);
        try {
          assert.equal(
            await enroll(
              config,
              token,
              { ...data, privacy: { codes, financial } },
              async () => {},
              db.get,
              db.put,
            ),
            201,
          );
          const result = await ownerEnv(config, db.get);
          assert.equal(result.HIDE_CODES, codes ? 'block' : 'off');
          assert.equal(result.HIDE_FINANCIAL, financial ? 'block' : 'off');
          const locked = await ownerEnv(env, db.get);
          assert.equal(locked.HIDE_CODES, 'block');
          assert.equal(locked.HIDE_FINANCIAL, 'block');
        } finally {
          db.close();
          rmSync(dir, { recursive: true, force: true });
        }
      },
    );
  }
test('setup MCP offers only the card and exposes no credential or mailbox tools', async () => {
  const { onboarding } = await import('../api/onboarding.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import(
    '@modelcontextprotocol/sdk/inMemory.js'
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = onboarding(env.PUBLIC_ORIGIN, { write: true });
  const client = new Client({ name: 'setup-test', version: '1' });
  await server.connect(a);
  await client.connect(b);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name),
      ['yahmail_setup'],
    );
    const result = await client.callTool({
      name: tools[0].name,
      arguments: {},
    });
    assert(!result.isError);
    const {
      contents: [card],
    } = await client.readResource({ uri: tools[0]._meta.ui.resourceUri });
    assert.equal(card.mimeType, 'text/html;profile=mcp-app');
    assert(!card.text.includes(env.MAIL_USER));
    assert(!card.text.includes('type="password"'));
    assert(card.text.includes('ui/open-link'));
    assert(!card.text.includes('LOCK_CODES'));
    assert(!card.text.includes('LOCK_FINANCIAL'));
  } finally {
    await client.close();
    await server.close();
  }
});

test('per-connection passkey setup preserves the host access ceiling and mandatory filters', async () => {
  const { choices } = await import('../lib/connection.js');
  const dir = mkdtempSync(join(tmpdir(),'ym-choices-'));
  const db = openStorage(dir);
  try {
    const config = {...env,PAIR_ACTIONS:'',HIDE_FINANCIAL:'off',HIDE_NON_INBOX:'block'};
    const passkey = {id:'fake',publicKey:'fixture',counter:0};
    const values = {password:data.password,access:'per-connection',consent:true,passkey};
    assert.equal(await enroll(config,token,values,async()=>{},db.get,db.put),201);
    const live = await ownerEnv(config,db.get);
    assert.equal(live.connectionChoices,true);
    const scope = paired(live).discovery.scopes_supported.join(' ');
    assert(!scope.includes('mail.send'));
    assert.deepEqual(Object.keys(choices(live,'test',scope)),['read10','read11']);
  } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('guided email display is short lived and cannot be used as a setup credential', async () => {
  const {displayCookie,displayProof,canDisplay}=await import('../lib/browser-owner.js');
  const now=Date.now();
  const expires=now+1800000;
  const proof=displayProof(env,expires);
  const cookie=displayCookie+'='+expires+'.'+proof;
  assert.equal(canDisplay(env,cookie,now),true);
  assert.equal(canDisplay(env,cookie,expires),false);
  assert.equal(canDisplay(env,cookie+'x',now),false);
  assert.equal(canDisplay({...env,MAIL_USER:'other@att.net'},cookie,now),false);
  assert.equal(canDisplay(env,undefined,now),false);
  assert.equal(allowed(env,proof),false);
});
