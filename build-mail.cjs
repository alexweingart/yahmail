// Vercel's CommonJS loader cannot require domutils 4's ESM entry directly.
// Compile the locked dependency locally for legacy htmlparser2 consumers.
// Preserve the upstream ESM entry and the installed package's license.
const { buildSync } = require('esbuild');
const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const dir = resolve(__dirname, 'node_modules/domutils');
const manifest = resolve(dir, 'package.json');
const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
const entry = pkg.exports['.'];
if (pkg.version !== '4.1.2' || entry.default !== './dist/index.js') {
  throw new Error('Review the domutils CommonJS build before upgrading');
}
buildSync({
  entryPoints: [resolve(dir, entry.default)],
  outfile: resolve(dir, 'dist/index.cjs'),
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  bundle: true,
  legalComments: 'inline',
});
pkg.exports['.'] = { require: './dist/index.cjs', ...entry };
writeFileSync(manifest, JSON.stringify(pkg, null, 2) + '\n');

buildSync({
  stdin: { contents: "export { startRegistration, startAuthentication } from '@simplewebauthn/browser';", resolveDir: __dirname },
  outfile: resolve(__dirname, 'public/webauthn.js'),
  platform: 'browser', format: 'esm', bundle: true, minify: true,
});
