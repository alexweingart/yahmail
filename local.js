import { serveTheme } from './lib/theme.js';
import admin from './api/admin.js';
import { managed } from './lib/access.js';
import { readFileSync } from 'node:fs';
const headers = JSON.parse(
  readFileSync(new URL('./vercel.json', import.meta.url)),
).headers[0].headers;
const assets = new Map([
  ['/yahmail.svg', ['yahmail.svg', 'image/svg+xml']],
  ['/yahmail.png', ['yahmail.png', 'image/png']],
  ['/favicon.ico', ['favicon.ico', 'image/x-icon']],
  ['/favicon.png', ['favicon.png', 'image/png']],
  ['/apple-touch-icon.png', ['apple-touch-icon.png', 'image/png']],
  ['/', ['index.html', 'text/html']],
  ['/provider.js', ['provider.js', 'text/javascript']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { digest } from './lib/auth.js';
import handler from './api/mcp.js';
import resource from './api/resource.js';

if (
  !managed(process.env) &&
  (!process.env.MAIL_MODE || process.env.MAIL_MODE === 'demo')
) {
  const key = randomBytes(32).toString('hex');
  Object.assign(process.env, {
    MAIL_MODE: 'demo',
    AUTH_MODE: 'keys',
    CLIENTS: JSON.stringify([
      {
        name: 'demo',
        sha256: digest(key),
        read: true,
        expires: new Date(Date.now() + 3600000),
      },
    ]),
  });
  console.log(
    'Synthetic data only. Temporary demo token valid for one hour:',
    key,
  );
}
createServer((req, res) => {
  if (req.headers.host !== '127.0.0.1:8787') return res.writeHead(403).end();
  for (const { key, value } of headers) res.setHeader(key, value);
  if (req.method === 'GET' && serveTheme(req.url, res)) return;
  if (req.url === '/api/admin') return admin(req, res);
  if (req.method === 'GET' && assets.has(req.url)) {
    const [file, type] = assets.get(req.url);
    res.setHeader(
      'Content-Type',
      type.startsWith('image/') ? type : type + '; charset=utf-8',
    );
    return res.end(readFileSync(new URL('./public/' + file, import.meta.url)));
  }
  if (req.url === '/mcp') return handler(req, res);
  if (
    [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
    ].includes(req.url)
  )
    return resource(req, res);
  res.writeHead(404).end();
}).listen(8787, '127.0.0.1', () =>
  console.log('Listening at http://127.0.0.1:8787/mcp'),
);
