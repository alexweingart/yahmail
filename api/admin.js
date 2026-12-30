import { browserOrigin } from '../lib/browser.js';
import { timingSafeEqual } from 'node:crypto';
import { adminSettings, Conflict, InvalidSettings } from '../lib/settings.js';

const limit = 64 * 1024;

async function body(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
    throw new InvalidSettings();
  let data = req.body;
  if (data === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new InvalidSettings();
      chunks.push(chunk);
    }
    data = Buffer.concat(chunks);
  }
  if (typeof data === 'object' && !Buffer.isBuffer(data))
    data = JSON.stringify(data);
  if (Buffer.byteLength(data) > limit) throw new InvalidSettings();
  try {
    return JSON.parse(data.toString());
  } catch {
    throw new InvalidSettings();
  }
}

export default async function admin(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const respond = (status, value) =>
    res.writeHead(status).end(JSON.stringify(value));
  const env = process.env;
  if (env.YAHMAIL_OWNER_KEY || env.YAHMAIL_INSTALL_PUBLIC) {
    try {
      const home = browserOrigin(env);
      if ('https://' + req.headers.host !== home)
        return respond(403, {authMode:'browser',home});
      return respond(200,{authMode:'browser',passkey:!!env.YAHMAIL_INSTALL_PUBLIC});
    } catch { return respond(503,{authMode:'browser',invalid:true}); }
  }
  const origin =
    env.PUBLIC_ORIGIN ||
    (env.VERCEL_PROJECT_PRODUCTION_URL
      ? 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL
      : !env.VERCEL
        ? 'http://127.0.0.1:8787'
        : undefined);
  if (
    (env.AUTH_MODE === 'paired' && 'https://' + req.headers.host !== origin) ||
    (req.headers.origin && req.headers.origin !== origin) ||
    req.headers['sec-fetch-site'] === 'cross-site'
  )
    return respond(403, { error: 'Origin rejected.' });
  if (!['GET', 'POST'].includes(req.method))
    return respond(405, { error: 'Method rejected.' });
  if (env.AUTH_MODE === 'paired')
    return req.method === 'GET'
      ? respond(200, { authMode: 'paired' })
      : respond(405, { error: 'Settings unavailable.' });
  if (!env.ADMIN_SECRET || env.ADMIN_SECRET.length < 32)
    return respond(503, { error: 'Admin not configured.' });
  const supplied = Buffer.from(req.headers.authorization ?? '');
  const expected = Buffer.from('Bearer ' + env.ADMIN_SECRET);
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  )
    return respond(401, { error: 'Authentication required.' });
  try {
    const input = req.method === 'POST' ? await body(req) : undefined;
    return respond(200, await adminSettings(env, input));
  } catch (err) {
    if (err instanceof InvalidSettings)
      return respond(400, { error: 'Invalid settings.' });
    if (err instanceof Conflict)
      return respond(409, { error: 'Reload settings before saving.' });
    return respond(503, { error: 'Settings unavailable.' });
  }
}
