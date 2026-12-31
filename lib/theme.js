import { readFileSync } from 'node:fs';

const files = new Map([
  ['/theme/brand.css', 'text/css; charset=utf-8'],
  ['/theme/dm.woff2', 'font/woff2'],
  ['/theme/instrument-serif-latin-400-normal.woff2', 'font/woff2'],
  ['/theme/LICENSE.txt', 'text/plain; charset=utf-8'],
  ['/theme/serif-license.txt', 'text/plain; charset=utf-8'],
]);

export function serveTheme(path, res) {
  const type = files.get(path);
  if (!type) return false;
  const asset = readFileSync(new URL('../public' + path, import.meta.url));
  res.setHeader('Content-Type', type);
  res.end(asset);
  return true;
}
