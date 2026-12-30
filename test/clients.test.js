import test from 'node:test';
import assert from 'node:assert/strict';
import { paired } from '../lib/pair.js';
import { identifyCallback } from '../lib/clients.js';
const env = {
  AUTH_MODE: 'paired',
  PUBLIC_ORIGIN: 'https://mail.example.org',
  MAIL_MODE: 'demo',
  PAIR_SECRET: 'a'.repeat(64),
  PAIR_HTTPS_CALLBACKS:
    'https://assistant.example.org/oauth, https://second.example.org/connect',
};
const p = paired(env);
const register = (uri) =>
  p.register({ redirect_uris: [uri], client_name: 'ChatGPT' });
function start(client_id, redirect_uri) {
  return p.start({
    client_id,
    redirect_uri,
    state: 'check',
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: 'a'.repeat(43),
  });
}
test('exact callback per registration, including loopback host, path and port', () => {
  for (const pair of [
    ['http://127.0.0.1:6200/callback', 'http://127.0.0.1:6201/callback'],
    [
      'http://localhost:6274/oauth/callback',
      'http://127.0.0.1:6274/oauth/callback',
    ],
    ['http://[::1]:6000/oauth/callback', 'http://[::1]:6000/callback'],
    [
      'https://assistant.example.org/oauth',
      'https://second.example.org/connect',
    ],
  ]) {
    const [first, other] = pair;
    const { client_id } = register(first);
    assert.equal(
      start(client_id, first).name,
      first.startsWith('https:') ? 'hosted' : 'local',
    );
    assert.throws(() => start(client_id, other));
    assert.throws(() =>
      start(client_id, 'https://claude.ai/api/mcp/auth_callback'),
    );
  }
});
test('reject non-local, malformed, ambiguous or unlisted return addresses', () => {
  for (const uri of [
    'http://127.0.0.1:80/callback',
    'http://localhost:65536/callback',
    'http://localhost:5000/other',
    'http://localhost.example.org:5000/callback',
    'http://localhost:5000/callback?test=1',
    'http://localhost:5000/callback#extra',
    'http://127.0.0.1:5000/callback\n',
    'http://localhost:5000@evil.example/callback',
    'http://0.0.0.0:5000/callback',
    'https://assistant.example.org/other',
    'https://second.example.org/connect/extra',
    'https://example.org/callback',
    null,
    [],
    {},
  ])
    assert.throws(() => register(uri));
  assert.equal(
    identifyCallback('https://assistant.example.org/oauth', {}),
    undefined,
  );
  assert.throws(() =>
    p.register({
      redirect_uris: [
        'http://localhost:5000/callback',
        'http://localhost:5001/callback',
      ],
    }),
  );
});
