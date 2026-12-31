import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { get, put } from './storage.js';
import { detectProvider } from '../public/provider.js';
import { readOwner, authenticate } from './passkey.js';
import { z } from 'zod';
import { sharing } from './sharing.js';
import { validConsent } from './setup-session.js';

export function browserOrigin(env) {
  if (!env.YAHMAIL_OWNER_KEY && !env.YAHMAIL_INSTALL_PUBLIC) return null;
  if (env.YAHMAIL_INSTALL_PUBLIC && (!/^[A-Za-z0-9_-]{87}(?:\.[A-Za-z0-9_-]{43})?$/.test(env.YAHMAIL_INSTALL_PUBLIC) ||
      env.YAHMAIL_OWNER_KEY)) throw Error('Invalid install key');
  const host = env.VERCEL_PROJECT_PRODUCTION_URL;
  if (env.VERCEL_ENV !== 'production' || !/^[a-z0-9-]+\.vercel\.app$/i.test(host || '') ||
      (!env.YAHMAIL_INSTALL_PUBLIC && (!/^[!-~]{32,128}$/.test(env.YAHMAIL_OWNER_KEY) ||
      new Set(env.YAHMAIL_OWNER_KEY).size < 10)) ||
      env.AUTH_MODE || env.ADMIN_SECRET || env.MAIL_KEY || env.PAIR_SECRET)
    throw Error('Invalid private installation');
  return 'https://' + host;
}
export function matchesOwner(env, value) {
  const digest = s => createHash('sha256').update(s).digest();
  return !!env.YAHMAIL_OWNER_KEY && !!browserOrigin(env) && typeof value === 'string' && value.length <= 128 &&
    timingSafeEqual(digest(value), digest(env.YAHMAIL_OWNER_KEY));
}
function derive(env, purpose) {
  return Buffer.from(hkdfSync('sha256', env.installRoot ?? env.YAHMAIL_OWNER_KEY, browserOrigin(env), 'yahmail:v1:' + purpose, 32));
}
function file(env,namespace) {
  return 'private/' + derive(env, namespace+'path').toString('hex') + '.bin';
}
async function readRecord(env, namespace='') {
  const result = await get(file(env,namespace), {access:'private', useCache:false});
  if (!result) return null;
  if (result.statusCode !== 200) throw Error();
  const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
  const cipher = createDecipheriv('aes-256-gcm', derive(env, namespace+'box'), bytes.subarray(0,12));
  cipher.setAuthTag(bytes.subarray(12,28));
  const box = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
  return {box, etag:result.blob?.etag};
}
export async function readBox(env) {
  return (await readRecord(env))?.box ?? null;
}
export async function saveBox(env, box) {
  return writeRecord(env, box, {allowOverwrite:false});
}
async function writeRecord(env, box, condition, namespace='') {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive(env, namespace+'box'), nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(box)), cipher.final()]);
  await put(file(env,namespace), Buffer.concat([nonce, cipher.getAuthTag(), body]),
    {access:'private', addRandomSuffix:false, ...condition, contentType:'application/octet-stream'});
}
export function connections(env) {
  if (!env.installRoot) throw Error();
  return sharing(
    ()=>readRecord(env,'connections:'),
    (rows,record)=>{
      if (record && !record.etag) throw Error();
      return writeRecord(env,rows,record?{ifMatch:record.etag}:{allowOverwrite:false},'connections:');
    },
  );
}
// Keep the original mailbox and OAuth context stable. Existing tokens have
// no selection and keep only their original mailbox until the owner shares more.
export function accounts(box) {
  const {additional = [], ...first} = box;
  return [{...first,id:'primary'}, ...additional];
}
export function summary(box) {
  const list = accounts(box);
  return {email:box.user, ...(list.length > 1 ? {
    accounts:list.map(({id,user})=>({id,email:user}))
  } : {})};
}
export async function addMailbox(env, next) {
  const {box,etag} = await readRecord(env);
  if (!env.installRoot || !etag || box.permissions !== 'per-connection' || box.preferences ||
      next.permissions !== 'per-connection' || next.preferences ||
      accounts(box).some(b=>b.user.toLowerCase()===next.user.toLowerCase())) throw Error();
  const additional = [...(box.additional ?? []), {...next,id:randomBytes(12).toString('hex')}];
  const updated = {...box,additional};
  // Conditional write prevents two browser tabs from losing each other's additions.
  await writeRecord(env,updated,{ifMatch:etag});
  return updated;
}
export function mailbox(input) {
  const user = z.string().trim().max(254).email().parse(input.email);
  const key = z.string().trim().min(8).max(128).regex(/^[ -~]+$/).parse(input.key);
  const mode = detectProvider(user) || (input.yahoo === true && 'yahoo');
  if (!mode) throw Error();
  if (input.permissions === 'per-connection' && input.preferences === undefined)
    return {user,key,mode,permissions:'per-connection'};
  // Missing preferences are records or requests from the original read-only UI.
  if (input.preferences === undefined) return {user,key,mode};
  const preferences = z.strictObject({
    access:z.enum(['read','write']), codes:z.boolean(), financial:z.boolean(),
    consent:z.literal(true)
  }).parse(input.preferences);
  return {user,key,mode,preferences};
}
export async function runtime(req, env = process.env) {
  const origin = browserOrigin(env);
  if (!origin) return env;
  if ('https://' + req.headers.host !== origin) throw Error();
  const record = env.YAHMAIL_INSTALL_PUBLIC ? await readOwner(env) : null;
  if (env.YAHMAIL_INSTALL_PUBLIC && !record) throw Error();
  if (record) env = {...env,installRoot:record.root};
  const box = await readBox(env);
  if (!box) throw Error();
  const connectionChoices = box.permissions === 'per-connection' && !box.preferences;
  return {
    PAIR_HTTPS_CALLBACKS:env.PAIR_HTTPS_CALLBACKS,
    BLOB_STORE_ID:env.BLOB_STORE_ID, BLOB_READ_WRITE_TOKEN:env.BLOB_READ_WRITE_TOKEN,
    AUTH_MODE:'paired', PUBLIC_ORIGIN:origin, MAIL_MODE:box.mode,
    MAIL_USER:box.user, MAIL_KEY:box.key, MAIL_FOLDER:'INBOX',
    ...(connectionChoices && record ? {connections:connections(env)} : {}),
    ...(connectionChoices && record && box.additional?.length ? {accounts:accounts(box)} : {}),
    connectionChoices, HIDE_NON_INBOX:env.HIDE_NON_INBOX,
    HIDE_CODES:connectionChoices || box.preferences?.codes===false?'off':'block',
    HIDE_FINANCIAL:connectionChoices || box.preferences?.financial===false?'off':'block',
    ...(connectionChoices || box.preferences?.access==='write' && box.preferences.consent===true ? {
      PAIR_ACTIONS:'native', PAIR_ACTION_KEY:'browser-actions-v1'
    } : {}),
    PAIR_SECRET:derive(env,'oauth').toString('hex'),
    PAIR_PUBLIC_KEY:'browser-v1', passkey:!!record, vercelLogin:!!record?.vercel, hasPasskey:!!record?.credential,
    browserApproval:record
      ? (value,request) => {
          const proof=JSON.parse(value);
          if (proof?.consent) {
            if (req.method!=='POST' || req.headers.origin!==origin) return false;
            return validConsent(record,req,request,proof.consent);
          }
          return authenticate(env,record,'oauth:'+request,proof);
        }
      : value => matchesOwner(env,value),
  };
}
