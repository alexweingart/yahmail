import test from 'node:test';
import assert from 'node:assert/strict';
import { detectProvider } from '../public/provider.js';
import { paired } from '../lib/pair.js';

const config = {
  AUTH_MODE: 'paired', PUBLIC_ORIGIN: 'https://example.com',
  PAIR_SECRET: 'a'.repeat(64), MAIL_MODE: 'auto',
  MAIL_FOLDER: 'INBOX', MAIL_KEY: 'fixture',
  HIDE_CODES: 'block', HIDE_FINANCIAL: 'block',
};
test('known mailbox domains resolve locally and work in paired mode', () => {
  for (const [user, mode] of [
    [' Person@ATT.NET ', 'att'], ['a@yahoo.com', 'yahoo'],
    ['b@ymail.com', 'yahoo'], ['c@rocketmail.com', 'yahoo'],
  ]) {
    assert.equal(detectProvider(user), mode);
    const env = { ...config, MAIL_USER: user };
    const oauth = paired(env);
    const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
    const { client_id } = oauth.register({ redirect_uris: [redirect_uri] });
    const req = { client_id, redirect_uri, state: 'state', response_type: 'code',
      code_challenge_method: 'S256', code_challenge: 'a'.repeat(43) };
    assert.match(oauth.start(req).label, mode === 'att' ? /AT&amp;T/ : /Yahoo/);
    assert.equal(env.MAIL_MODE, 'auto');
  }
});
test('unknown addresses never select a server automatically', () => {
  for (const user of [undefined, '@att.net', 'a@att.net.example.org',
    'a@notyahoo.com', 'a@@yahoo.com', 'a@yahoo.co.uk', 'a@other.org']) {
    assert.equal(detectProvider(user), null);
    assert.throws(() => paired({ ...config, MAIL_USER: user }));
  }
  assert.doesNotThrow(() => paired({ ...config, MAIL_MODE: 'yahoo', MAIL_USER: 'a@yahoo.co.uk' }));
  assert.doesNotThrow(() => paired({ ...config, MAIL_MODE: 'demo' }));
});
