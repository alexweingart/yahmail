import onboarding from '../api/onboarding.js';
import { readFileSync } from 'node:fs';
import setup from '../api/setup.js';
import { settings } from '../lib/browser-owner.js';
import { createServer } from 'node:http';
import { createPublicKey } from 'node:crypto';
import { chownSync, mkdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { openStorage } from './sqlite.js';
import { useDisk } from '../lib/storage.js';
import { paired } from '../lib/pair.js';
import mcp from '../api/mcp.js';
import resource from '../api/resource.js';
import oauth from '../api/oauth.js';

const env = process.env;
process.umask(0o077);
// Some providers attach a root-owned volume. Prepare only our subdirectory,
// then drop privileges before loading secrets into storage or opening a port.
if (process.getuid() === 0) {
  if (env.YAHMAIL_DATA !== '/data') throw Error('Run as an unprivileged user');
  const dir = join(env.YAHMAIL_DATA, 'yahmail');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw Error('Invalid data directory');
  chownSync(dir, 1000, 1000);
  process.setgroups([]);
  process.setgid(1000);
  process.setuid(1000);
}
if (env.AUTH_MODE !== 'paired' || env.BLOB_READ_WRITE_TOKEN || env.VERCEL)
  throw Error('Use paired mode with a dedicated volume');
const storage = openStorage(env.YAHMAIL_DATA);
useDisk(storage);
// Allow an initial platform deployment to obtain its public domain, without
// exposing any OAuth or mail routes until the owner configures pairing.
const bootstrap =
  !env.PUBLIC_ORIGIN && !env.PAIR_PUBLIC_KEY && env.MAIL_MODE === 'demo';
if (env.BROWSER_SETUP) {
  settings(env);
  env.PAIR_SECRET = storage.bind(env.PAIR_SECRET);
} else if (!bootstrap) {
  paired(env);
  for (const key of [
    env.PAIR_PUBLIC_KEY,
    ...(env.PAIR_ACTIONS ? [env.PAIR_ACTION_KEY] : []),
  ]) {
    if (
      !key ||
      createPublicKey({
        key: Buffer.from(key, 'base64url'),
        type: 'spki',
        format: 'der',
      }).asymmetricKeyType !== 'ed25519'
    )
      throw Error('Check pairing public keys');
  }
  env.PAIR_SECRET = storage.bind(env.PAIR_SECRET);
}
const routes = new Map([
  ['/mcp', mcp],
  ...['', '/mcp'].flatMap((suffix) => [
    ['/.well-known/oauth-protected-resource' + suffix, resource],
    ['/.well-known/oauth-authorization-server' + suffix, oauth],
  ]),
  ...['register', 'authorize', 'approve', 'finish', 'token', 'revoke'].map(
    (action) => ['/api/oauth/' + action, oauth],
  ),
]);
if (env.BROWSER_SETUP) {
  routes.set('/api/setup', setup);
  routes.set('/api/onboarding', onboarding);
  for (const file of ['owner.js', 'choices.js', 'owner.css']) {
    const contents = readFileSync(
      new URL('../public/' + file, import.meta.url),
    );
    routes.set('/' + file, (req, res) =>
      res
        .writeHead(200, {
          'Content-Type': file.endsWith('.js') ? 'text/javascript' : 'text/css',
        })
        .end(contents),
    );
  }
}
const server = createServer(
  { requestTimeout: 30000, headersTimeout: 10000 },
  async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'",
    );
    try {
      const path = req.url.split('?')[0];
      if (path === '/healthz' && req.method === 'GET') {
        if (!storage.healthy()) throw Error();
        return res.end(bootstrap ? 'setup required' : 'ok');
      }
      if (bootstrap) return res.writeHead(503).end();
      if ('https://' + req.headers.host !== env.PUBLIC_ORIGIN)
        return res.writeHead(403).end();
      const route = routes.get(path);
      if (!route) return res.writeHead(404).end();
      if (
        !['GET', 'POST'].includes(req.method) ||
        (route === resource && req.method !== 'GET')
      )
        return res.writeHead(405).end();
      if (req.method === 'POST') {
        const limit = route === mcp ? 5 * 1024 * 1024 : 16384;
        const reject = () => res.writeHead(413, { Connection: 'close' }).end();
        if (Number(req.headers['content-length']) > limit) return reject();
        if (
          route === onboarding ||
          route === setup ||
          route === oauth ||
          (route === mcp && req.headers.authorization)
        ) {
          const chunks = [];
          let size = 0;
          for await (const chunk of req.iterator({ destroyOnReturn: false })) {
            size += chunk.length;
            if (size > limit) return reject();
            chunks.push(chunk);
          }
          const body = Buffer.concat(chunks).toString('utf8');
          if (route === setup || route === oauth) req.body = body;
          else {
            if (
              !/^application\/json(?:;|$)/i.test(
                req.headers['content-type'] || '',
              )
            )
              return res.writeHead(415).end();
            try {
              req.body = JSON.parse(body);
            } catch {
              return res.writeHead(400).end();
            }
          }
        }
      }
      await route(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(503);
      res.end();
    }
  },
);
server.listen(Number(env.PORT ?? 8080), env.YAHMAIL_BIND || '127.0.0.1', () => {
  console.log('YahMail listening on port ' + server.address().port);
});
for (const event of ['SIGINT', 'SIGTERM'])
  process.once(event, () => {
    server.close(() => {
      storage.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  });
