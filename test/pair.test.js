import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { paired } from '../lib/pair.js';
const origin = 'https://example.com';
for (const [name, redirect_uri, mode] of [
  ['chatgpt', 'https://chatgpt.com/connector_platform_oauth_redirect'],
  ['claude', 'https://claude.ai/api/mcp/auth_callback'],
  ['local', 'http://127.0.0.1:58721/callback'],
  ['local', 'http://localhost:6274/oauth/callback'],
  ['hosted', 'https://assistant.example.org/oauth/return'],
].flatMap(([name, uri]) => [
  [name, uri, 'demo'],
  [name, uri, 'yahoo'],
])) {
  test(
    mode +
      ' ' +
      name +
      ' pairing, PKCE, rotation, replay, policy binding and revocation',
    async () => {
      const { publicKey, privateKey } = generateKeyPairSync('ed25519');
      const env = {
        AUTH_MODE: 'paired',
        PAIR_HTTPS_CALLBACKS: 'https://assistant.example.org/oauth/return',
        MAIL_MODE: mode,
        ...(mode === 'yahoo'
          ? {
              MAIL_USER: 'fixture@yahoo.com',
              MAIL_KEY: 'synthetic',
              HIDE_CODES: 'block',
              HIDE_FINANCIAL: 'block',
            }
          : {}),
        MAIL_FOLDER: 'YahMail Test',
        PAIR_SECRET: 'a'.repeat(64),
        PUBLIC_ORIGIN: origin,
        PAIR_PUBLIC_KEY: publicKey
          .export({ type: 'spki', format: 'der' })
          .toString('base64url'),
      };
      const seen = new Set();
      const db = {
        add(k) {
          if (seen.has(k)) throw Error();
          seen.add(k);
        },
        has: (k) => seen.has(k),
      };
      const p = paired(env, db);
      assert.throws(() =>
        p.register({ redirect_uris: ['https://example.com/'] }),
      );
      const { client_id } = p.register({ redirect_uris: [redirect_uri] });
      const code_verifier = 'a'.repeat(56);
      const params = {
        client_id,
        redirect_uri,
        response_type: 'code',
        state: 'xyz',
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256')
          .update(code_verifier)
          .digest('base64url'),
      };
      for (const extra of [
        { resource: 'https://other.com' },
        { scope: 'mail.send' },
        { code_challenge_method: 'plain' },
        { redirect_uri: redirect_uri + '?other' },
      ])
        assert.throws(() => p.start({ ...params, ...extra }));
      const { id, ticket } = p.start(params);
      const rotated = paired({
        ...env,
        PAIR_REGISTRATION_PUBLIC_KEY: env.PAIR_PUBLIC_KEY,
        PAIR_PUBLIC_KEY: generateKeyPairSync('ed25519').publicKey
          .export({ type: 'spki', format: 'der' }).toString('base64url'),
      }, db);
      assert.equal(rotated.start(params).name, name);
      await assert.rejects(rotated.finish(ticket), /Invalid OAuth request/);
      await assert.rejects(p.finish(ticket));
      const signature = sign(
        null,
        Buffer.from([origin, name, id].join('\n')),
        privateKey,
      ).toString('base64url');
      await assert.rejects(p.approve({ name, id, signature: 'wrong' }));
      await p.approve({ name, id, signature });
      const url = new URL(await p.finish(ticket));
      await assert.rejects(p.finish(ticket));
      const request = {
        code: url.searchParams.get('code'),
        client_id,
        redirect_uri,
        code_verifier,
        grant_type: 'authorization_code',
      };
      await assert.rejects(
        p.token({ ...request, code_verifier: 'b'.repeat(45) }),
      );
      const t = await p.token(request);
      await assert.rejects(p.token(request));
      const bearer = 'Bearer ' + t.access_token;
      if (name === 'hosted') {
        const removed = paired({ ...env, PAIR_HTTPS_CALLBACKS: '' }, db);
        await assert.rejects(removed.access(bearer));
        assert.throws(() => removed.start(params));
      }
      assert.equal((await p.access(bearer)).client.name, name);
      await assert.rejects(
        paired(
          {
            ...env,
            MAIL_MODE: 'att',
            HIDE_CODES: 'true',
            HIDE_FINANCIAL: 'true',
            MAIL_USER: 'test@att.net',
            MAIL_KEY: 'synthetic',
            MAIL_FOLDER: 'YahMail Test',
          },
          db,
        ).access(bearer),
      );
      const switched = paired(
        {
          ...env,
          MAIL_FOLDER: 'INBOX',
          PAIR_REGISTRATION_FOLDER: 'YahMail Test',
        },
        db,
      );
      await assert.rejects(switched.access(bearer));
      if (mode === 'yahoo') {
        const changed = paired({ ...env, HIDE_CODES: 'off' }, db);
        await assert.rejects(changed.access(bearer));
        assert.equal((await p.access(bearer)).env.MAIL_MODE, 'yahoo');
      }
      const refresh = {
        client_id,
        refresh_token: t.refresh_token,
        grant_type: 'refresh_token',
      };
      assert.equal(switched.start(params).name, name);
      await assert.rejects(switched.token(refresh));
      await assert.rejects(switched.finish(ticket));
      const next = await p.token(refresh);
      await assert.rejects(p.token(refresh));
      await p.revoke({ client_id, token: next.refresh_token });
      await assert.rejects(p.access(bearer));
      await assert.rejects(p.access('Bearer ' + next.access_token));
    },
  );
}

test('Yahoo pairing validates provider and credentials and confines writes to INBOX', () => {
  const env = {
    AUTH_MODE: 'paired',
    PUBLIC_ORIGIN: origin,
    MAIL_MODE: 'yahoo',
    MAIL_USER: 'owner@yahoo.com',
    MAIL_KEY: 'synthetic',
    MAIL_FOLDER: 'YahMail Test',
    PAIR_SECRET: 'a'.repeat(64),
    PAIR_ACTIONS: 'native',
    PAIR_ACTION_KEY: 'test',
    HIDE_CODES: 'block',
    HIDE_FINANCIAL: 'block',
  };
  for (const invalid of [
    { MAIL_MODE: 'imap' },
    { MAIL_MODE: 'att' },
    { MAIL_USER: 'owner@ATT.NET' },
    { MAIL_USER: 'missing-domain' },
    { MAIL_KEY: ' ' },
    { MAIL_FOLDER: 'Spam' },
    { HIDE_CODES: undefined },
    { HIDE_FINANCIAL: 'invalid' },
  ])
    assert.throws(() => paired({ ...env, ...invalid }));
  for (const user of [
    'owner@yahoo.com',
    'owner@yahoo.co.uk',
    'owner@ymail.com',
  ]) {
    const api = paired({ ...env, MAIL_USER: user });
    assert.deepEqual(api.discovery.scopes_supported, [
      'mail.search',
      'mail.read',
      'offline_access',
    ]);
  }
  const inbox = { ...env, MAIL_FOLDER: 'INBOX' };
  assert.ok(paired(inbox).discovery.scopes_supported.includes('mail.send'));
  for (const disabled of [{ PAIR_ACTIONS: undefined }, { PAIR_ACTION_KEY: '' }])
    assert.ok(
      !paired({ ...inbox, ...disabled }).discovery.scopes_supported.includes(
        'mail.send',
      ),
    );
});
