import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { get, put } from './storage.js';
import { detectProvider } from '../public/provider.js';
import { z } from 'zod';

export function browserOrigin(env) {
  if (!env.YAHMAIL_OWNER_KEY) return null;
  const host = env.VERCEL_PROJECT_PRODUCTION_URL;
  if (env.VERCEL_ENV !== 'production' || !/^[a-z0-9-]+\.vercel\.app$/i.test(host || '') ||
      !/^[!-~]{32,128}$/.test(env.YAHMAIL_OWNER_KEY) ||
      new Set(env.YAHMAIL_OWNER_KEY).size < 10 ||
      env.AUTH_MODE || env.ADMIN_SECRET || env.MAIL_KEY || env.PAIR_SECRET)
    throw Error('Invalid private installation');
  return 'https://' + host;
}
export function matchesOwner(env, value) {
  const digest = s => createHash('sha256').update(s).digest();
  return !!browserOrigin(env) && typeof value === 'string' && value.length <= 128 &&
    timingSafeEqual(digest(value), digest(env.YAHMAIL_OWNER_KEY));
}
function derive(env, purpose) {
  return Buffer.from(hkdfSync('sha256', env.YAHMAIL_OWNER_KEY, browserOrigin(env), 'yahmail:v1:' + purpose, 32));
}
function file(env) {
  return 'private/' + derive(env, 'path').toString('hex') + '.bin';
}
export async function readBox(env) {
  const result = await get(file(env), {access:'private', useCache:false});
  if (!result) return null;
  if (result.statusCode !== 200) throw Error();
  const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
  const cipher = createDecipheriv('aes-256-gcm', derive(env, 'box'), bytes.subarray(0,12));
  cipher.setAuthTag(bytes.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
}
export async function saveBox(env, box) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive(env, 'box'), nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(box)), cipher.final()]);
  await put(file(env), Buffer.concat([nonce, cipher.getAuthTag(), body]),
    {access:'private', addRandomSuffix:false, allowOverwrite:false, contentType:'application/octet-stream'});
}
export function mailbox(input) {
  const user = z.string().trim().max(254).email().parse(input.email);
  const key = z.string().trim().min(8).max(128).regex(/^[ -~]+$/).parse(input.key);
  const mode = detectProvider(user) || (input.yahoo === true && 'yahoo');
  if (!mode) throw Error();
  return {user,key,mode};
}
export async function runtime(req, env = process.env) {
  const origin = browserOrigin(env);
  if (!origin) return env;
  if ('https://' + req.headers.host !== origin) throw Error();
  const box = await readBox(env);
  if (!box) throw Error();
  return {
    AUTH_MODE:'paired', PUBLIC_ORIGIN:origin, MAIL_MODE:box.mode,
    MAIL_USER:box.user, MAIL_KEY:box.key, MAIL_FOLDER:'INBOX',
    HIDE_CODES:'block', HIDE_FINANCIAL:'block',
    PAIR_SECRET:derive(env,'oauth').toString('hex'),
    PAIR_PUBLIC_KEY:'browser-v1', browserApproval:value => matchesOwner(env,value),
  };
}
