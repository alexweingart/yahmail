import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  createPublicKey,
  timingSafeEqual,
} from 'node:crypto';
import { z } from 'zod';
import { get, put } from './storage.js';
import { paired } from './pair.js';

export const ownerCookie = '__Host-yahmail-setup';
export function settings(env) {
  const [hash, expiry, ...extra] = (env.BROWSER_SETUP || '').split('.');
  if (
    extra.length ||
    !/^[a-f0-9]{64}$/.test(hash) ||
    !/^\d{13}$/.test(expiry) ||
    env.AUTH_MODE !== 'paired' ||
    !/^https:\/\//.test(env.PUBLIC_ORIGIN) ||
    new URL(env.PUBLIC_ORIGIN).origin !== env.PUBLIC_ORIGIN ||
    !/^[a-f0-9]{64}$/.test(env.PAIR_SECRET) ||
    env.MAIL_KEY ||
    env.PAIR_PUBLIC_KEY ||
    env.PAIR_ACTION_KEY ||
    !['yahoo', 'att'].includes(env.MAIL_MODE) ||
    !z.string().email().max(254).safeParse(env.MAIL_USER).success ||
    (env.MAIL_MODE === 'att') !== /@att\.net$/i.test(env.MAIL_USER) ||
    env.MAIL_FOLDER !== 'INBOX' ||
    !['off', 'block', undefined].includes(env.HIDE_CODES) ||
    !['off', 'block', undefined].includes(env.HIDE_FINANCIAL)
  )
    throw Error('Invalid browser setup');
  const context = JSON.stringify([
    'yahmail:owner:v1',
    env.PUBLIC_ORIGIN,
    env.MAIL_MODE,
    env.MAIL_USER,
    hash,
  ]);
  const key = createHmac('sha256', env.PAIR_SECRET).update(context).digest();
  return { hash, expires: Number(expiry), key, path: 'owner/' + hash + '.enc' };
}
// Display-only proof for the browser that just completed guided setup.
// It is distinct from the one-time setup cookie and cannot authorize tools.
export const displayCookie = '__Host-yahmail-display';
export function displayProof(env,expires) {
  const {key}=settings(env);
  return createHmac('sha256',key).update('display-email:'+expires).digest('base64url');
}
export function canDisplay(env,cookies,now=Date.now()) {
  const value=cookies?.split(/; */).find(c=>c.startsWith(displayCookie+'='))?.slice(displayCookie.length+1);
  if (!/^\d{13}\.[\w-]{43}$/.test(value ?? '')) return false;
  const [expires,proof]=value.split('.');
  return +expires>now && +expires<=now+1800000 &&
    timingSafeEqual(Buffer.from(proof),Buffer.from(displayProof(env,expires)));
}
export function allowed(env, token, now = Date.now()) {
  const { hash, expires } = settings(env);
  return (
    expires > now &&
    expires <= now + 86400000 &&
    typeof token === 'string' &&
    /^[\w-]{43}$/.test(token) &&
    timingSafeEqual(
      createHash('sha256').update(token).digest(),
      Buffer.from(hash, 'hex'),
    )
  );
}
const input = z.strictObject({
  password: z.string().regex(/^[A-Za-z0-9]{16}$/),
  access: z.enum(['read', 'write', 'per-connection']),
  publicKey: z.string().regex(/^[\w-]{59}$/).optional(),
  passkey: z.strictObject({
    id:z.string().regex(/^[\w-]{1,1400}$/),
    publicKey:z.string().regex(/^[\w-]{1,3000}$/),
    counter:z.number().int().nonnegative(),
  }).optional(),
  // Older encrypted enrollments had both filters enabled.
  privacy: z
    .strictObject({ codes: z.boolean(), financial: z.boolean() })
    .optional(),
  consent: z.literal(true),
});
function apply(env, value) {
  const data = input.parse(value);
  if (!!data.passkey === !!data.publicKey) throw Error();
  const binding = data.passkey ? createHash('sha256').update(JSON.stringify(data.passkey)).digest('base64url') : data.publicKey;
  if (!data.passkey) {
  const key = createPublicKey({
    key: Buffer.from(data.publicKey, 'base64url'),
    format: 'der',
    type: 'spki',
  });
  if (key.asymmetricKeyType !== 'ed25519') throw Error();
  }
  const connectionChoices = data.access === 'per-connection';
  if (connectionChoices && (!data.passkey || data.privacy)) throw Error();
  const write = data.access === 'write' || (connectionChoices && env.PAIR_ACTIONS === 'native');
  if (write && env.PAIR_ACTIONS !== 'native') throw Error();
  const result = {
    ...env,
    connectionChoices,
    MAIL_KEY: data.password,
    HIDE_CODES:
      env.HIDE_CODES === 'block' || !connectionChoices && data.privacy?.codes !== false
        ? 'block'
        : 'off',
    HIDE_FINANCIAL:
      env.HIDE_FINANCIAL === 'block' || !connectionChoices && data.privacy?.financial !== false
        ? 'block'
        : 'off',
    PAIR_PUBLIC_KEY: binding,
    ownerPasskey: data.passkey,
    PAIR_ACTIONS: write ? 'native' : '',
    PAIR_ACTION_KEY: write ? binding : '',
  };
  paired(result);
  return result;
}
const lookup = async (path, read) =>
  read(path, { access: 'private', useCache: false });
export async function ownerEnv(env, read = get) {
  if (!env.BROWSER_SETUP) return env;
  const { key, path } = settings(env);
  const item = await lookup(path, read);
  if (item?.statusCode !== 200) throw Error('Setup required');
  const bytes = Buffer.from(await new Response(item.stream).arrayBuffer());
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const clear = Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final(),
  ]);
  return apply(env, JSON.parse(clear.toString()));
}
export async function available(env, read = get) {
  const item = await lookup(settings(env).path, read);
  if (item) await item.stream?.cancel();
  return item === null;
}
export async function enroll(
  env,
  token,
  body,
  verify,
  read = get,
  write = put,
) {
  if (!allowed(env, token)) return 403;
  const { key, path } = settings(env);
  if (!(await available(env, read))) return 409;
  let data;
  try {
    data = input.parse(body);
    apply(env, data);
  } catch {
    return 400;
  }
  try {
    await write(
      'enroll/' + settings(env).hash + '-' + Math.floor(Date.now() / 30000),
      '1',
      {
        access: 'private',
        allowOverwrite: false,
        addRandomSuffix: false,
        ttlDays: 1,
      },
    );
  } catch {
    return 429;
  }
  try {
    await verify(env, data.password);
  } catch {
    return 422;
  }
  if (!allowed(env, token)) return 403;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(data)),
    cipher.final(),
  ]);
  await write(path, Buffer.concat([iv, cipher.getAuthTag(), encrypted]), {
    access: 'private',
    allowOverwrite: false,
    addRandomSuffix: false,
    contentType: 'application/octet-stream',
  });
  return 201;
}
