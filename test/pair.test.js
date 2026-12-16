import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { paired } from '../lib/pair.js';
const origin = 'https://example.com';
for (const [name, redirect_uri] of [
  ['chatgpt', 'https://chatgpt.com/connector_platform_oauth_redirect'],
  ['claude', 'https://claude.ai/api/mcp/auth_callback'],
]) {
  test(
    name + ' pairing, PKCE, rotation, replay, policy binding and revocation',
    async () => {
      const { publicKey, privateKey } = generateKeyPairSync('ed25519');
      const env = {
        AUTH_MODE: 'paired',
        MAIL_MODE: 'demo',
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
