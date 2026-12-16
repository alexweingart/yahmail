import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

if (process.env.VERCEL) throw Error('Local setup only');
const dir = resolve('.secrets');
mkdirSync(dir, { mode: 0o700, recursive: true });
const mac = process.platform === 'darwin';
const path = resolve(dir, 'admin.key');
if (!mac && !existsSync(path)) {
  if (existsSync(resolve(dir, 'settings.enc')))
    throw Error('Restore the existing dashboard key before continuing.');
  writeFileSync(path, randomBytes(32).toString('hex'), {
    flag: 'wx',
    mode: 0o600,
  });
}
Object.assign(process.env, {
  ADMIN_SECRET: mac
    ? (await import('./mac.js')).unlock()
    : readFileSync(path, 'utf8').trim(),
  SETTINGS_FILE: resolve(dir, 'settings.enc'),
  PUBLIC_ORIGIN: 'http://127.0.0.1:8787',
  AUTH_MODE: 'keys',
});
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
console.log(
  'Local dashboard at http://127.0.0.1:8787/ — ' +
    (mac
      ? 'use the Weingart Labs • YahMail MCP key in Keychain Access'
      : 'use the private key in .secrets/admin.key'),
);
await import('../local.js');
