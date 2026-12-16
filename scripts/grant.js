import { randomBytes } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { digest } from '../lib/auth.js';

const [name, scope] = process.argv.slice(2);
if (
  !name ||
  !/^[A-Za-z0-9_-]{1,40}$/.test(name) ||
  !['search', 'read'].includes(scope)
) {
  throw new Error('Usage: npm run grant -- CLIENT_NAME search|read');
}
const key = randomBytes(32).toString('base64url');
const expires = new Date(Date.now() + 30 * 86400000).toISOString();
mkdirSync('.secrets', { mode: 0o700, recursive: true });
writeFileSync('.secrets/' + name + '.key', key, { flag: 'wx', mode: 0o600 });
console.error(
  'Keep .secrets/' +
    name +
    '.key private. Add the following object to the CLIENTS array.',
);
console.log(
  JSON.stringify({
    name,
    read: scope === 'read',
    sha256: digest(key),
    expires,
  }),
);
