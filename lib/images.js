import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export const hostPattern =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export function imageTarget(raw, hosts = []) {
  if (!Array.isArray(hosts) || !hosts.length || !raw || raw.length > 4096)
    return;
  try {
    const u = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
    if (
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      hostPattern.test(u.hostname) &&
      hosts.includes(u.hostname)
    )
      return u;
  } catch {}
}
// Pin the validated public IPv4 result for TLS. No redirects, referrer,
// cookies, ambient proxy settings or subsequent name resolution.
export async function fetchPicture(url, resolve = lookup, request = https.get) {
  const timeout = AbortSignal.timeout(5000);
  const list = await resolve(url.hostname, { family: 4, all: true });
  if (
    !list.length ||
    !list.every(
      ({ address }) =>
        isIP(address) === 4 && ipaddr.parse(address).range() === 'unicast',
    )
  )
    throw Error();
  const max = 1024 * 1024;
  return new Promise((accept, reject) => {
    const req = request(
      {
        hostname: list[0].address,
        port: 443,
        servername: url.hostname,
        headers: {
          Host: url.hostname,
          Accept: 'image/png,image/jpeg,image/webp,image/gif',
        },
        path: url.pathname + url.search,
        agent: false,
        rejectUnauthorized: true,
        signal: timeout,
      },
      (res) => {
        const fail = () => {
          res.destroy();
          reject(Error());
        };
        const type = res.headers['content-type']
          ?.split(';')[0]
          .trim()
          .toLowerCase();
        if (
          res.statusCode !== 200 ||
          !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(
            type,
          ) ||
          +res.headers['content-length'] > max
        )
          return fail();
        const chunks = [];
        let bytes = 0;
        res.on('error', reject);
        res.on('aborted', () => reject(Error()));
        res.on('data', (b) => {
          bytes += b.length;
          if (bytes > max) return fail();
          chunks.push(b);
        });
        res.on('end', () => accept({ type, bytes: Buffer.concat(chunks) }));
      },
    );
    req.once('error', reject);
  });
}
