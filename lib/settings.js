import { hostPattern } from './images.js';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const resource = 'yahmail:settings:v1';
const hosts = { att: 'imap.mail.att.net', yahoo: 'imap.mail.yahoo.com' };
const id = z.string().regex(/^[A-Za-z0-9_.@:-]{1,128}$/);
const line = z
  .string()
  .min(1)
  .max(320)
  .regex(/^[^\x00-\x1f\x7f]+$/);
const mailbox = z.strictObject({
  id,
  label: line,
  provider: z.enum(['att', 'yahoo']),
  user: line.email(),
  password: line.or(z.literal('')).optional(),
  host: z.string().optional(),
  folder: line.default('INBOX'),
  privacy: z
    .strictObject({
      blockedSenders: z.array(line).max(100).default([]),
      imageHosts: z
        .array(z.string().max(253).regex(hostPattern))
        .max(25)
        .optional(),
      hideCodes: z.union([z.boolean(), z.literal('redact')]).default(false),
      hideFinancial: z.union([z.boolean(), z.literal('redact')]).default(false),
    })
    .prefault({}),
});
const actions = [
  'search',
  'read',
  'mark',
  'archive',
  'move',
  'draft',
  'send',
  'reply',
  'trash',
];
const modes = z.partialRecord(z.enum(actions), z.enum(['off', 'allow']));
const client = z.strictObject({
  modes: modes.optional(),
  id,
  name: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  mailboxId: id,
  read: z.boolean(),
  expires: z.iso.datetime({ offset: true }).or(z.literal('')).optional(),
  token: z
    .string()
    .regex(/^[\x21-\x7e]{32,512}$/)
    .or(z.literal(''))
    .optional(),
});
const schema = z.strictObject({
  version: z.number().int().nonnegative(),
  mailboxes: z.array(mailbox).max(20),
  clients: z.array(client).max(100),
  authMode: z.enum(['keys', 'oauth']).optional(),
});

export class InvalidSettings extends Error {}
export class Conflict extends Error {}

function check(value) {
  if (!value) throw new InvalidSettings();
}

function unique(values) {
  check(values.length === new Set(values).size);
}

const hash = (value) => createHash('sha256').update(value).digest('hex');

function merge(input, old, env) {
  const parsed = schema.safeParse(input);
  check(parsed.success);
  const { version, mailboxes, clients, authMode } = parsed.data;
  if (version !== old.version) throw new Conflict();
  check(!authMode || authMode === old.authMode);
  unique(mailboxes.map((m) => m.id));
  unique(clients.map((c) => c.id));
  unique(clients.map((c) => c.name));
  for (const m of mailboxes) {
    const prior = old.mailboxes.find((item) => item.id === m.id);
    check(
      !prior ||
        (prior.provider === m.provider &&
          prior.user === m.user &&
          prior.folder === m.folder),
    );
    check(!m.host || m.host === hosts[m.provider]);
    check(m.provider !== 'att' || /@att\.net$/i.test(m.user));
    check(
      m.privacy.blockedSenders.every((entry) =>
        /^[^@\s]*@[^@\s]+$/.test(entry),
      ),
    );
    m.host = hosts[m.provider];
    m.password ||= prior?.password;
    check(m.password && m.password !== env.ADMIN_SECRET);
  }
  for (const c of clients) {
    check(mailboxes.some((m) => m.id === c.mailboxId));
    const prior = old.clients.find((item) => item.id === c.id);
    check(!prior || prior.mailboxId === c.mailboxId);
    if (old.authMode === 'keys') {
      check(c.token !== env.ADMIN_SECRET && c.expires);
      c.sha256 = c.token ? hash(c.token) : prior?.sha256;
      check(c.sha256);
    } else {
      check(!c.token);
      if (!c.expires) delete c.expires;
    }
    delete c.token;
  }
  if (old.authMode === 'keys') unique(clients.map((c) => c.sha256));
  return { version: version + 1, authMode: old.authMode, mailboxes, clients };
}

function seal(settings, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(resource));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(settings)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

function open(raw, key) {
  const data = Buffer.from(raw, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(resource));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString(),
  );
}

// Compare ciphertext atomically. Two writers may have read the same version.
const cas = `
  local current = redis.call('GET', KEYS[1]) or ''
  if current ~= ARGV[1] then return 0 end
  redis.call('SET', KEYS[1], ARGV[2])
  return 1
`;

function redisStore(env) {
  const url = new URL(env.UPSTASH_REDIS_REST_URL);
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (
    !token ||
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.upstash.io') ||
    url.href !== url.origin + '/'
  )
    throw Error();
  async function command(body) {
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Error();
    const result = await res.json();
    if (result.error || result.result === undefined) throw Error();
    return result.result;
  }
  return {
    read: () => command(['GET', resource]),
    async write(before, after) {
      const result = await command([
        'EVAL',
        cas,
        1,
        resource,
        before ?? '',
        after,
      ]);
      if (result === 0) throw new Conflict();
      if (result !== 1) throw Error();
    },
  };
}

async function fileStore(path) {
  const file = resolve(path);
  const dir = dirname(file);
  const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
  if (file.startsWith(publicDir)) throw Error();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = join(await realpath(dir), basename(file));
  const staticRoot = await realpath(publicDir).catch((err) => {
    if (err.code !== 'ENOENT') throw err;
    return resolve(publicDir);
  });
  if (target.startsWith(staticRoot + sep)) throw Error();
  async function read() {
    try {
      if (!(await lstat(target)).isFile()) throw Error();
      return await readFile(target, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }
  return {
    read,
    async write(before, after) {
      const lock = target + '.lock';
      try {
        await mkdir(lock, { mode: 0o700 });
      } catch (err) {
        if (err.code === 'EEXIST') throw new Conflict();
        throw err;
      }
      try {
        if ((await read()) !== before) throw new Conflict();
        const tmp = join(lock, 'new');
        await writeFile(tmp, after, { mode: 0o600, flag: 'wx' });
        await rename(tmp, target);
      } finally {
        await rm(lock, { recursive: true, force: true });
      }
    },
  };
}

async function snapshot(env) {
  const redis = env.UPSTASH_REDIS_REST_URL || env.UPSTASH_REDIS_REST_TOKEN;
  if (!redis && !env.SETTINGS_FILE) return null;
  if (
    !env.ADMIN_SECRET ||
    env.ADMIN_SECRET.length < 32 ||
    (!redis && env.VERCEL)
  )
    throw Error();
  const authMode = env.AUTH_MODE || 'keys';
  if (!['keys', 'oauth'].includes(authMode)) throw Error();
  const store = redis ? redisStore(env) : await fileStore(env.SETTINGS_FILE);
  const key = createHash('sha256')
    .update(resource + '\0' + env.ADMIN_SECRET)
    .digest();
  const raw = await store.read();
  const state =
    raw === null
      ? { version: 0, authMode, mailboxes: [], clients: [] }
      : open(raw, key);
  if (state.authMode !== authMode) throw Error();
  // Legacy review modes must never silently turn into direct execution.
  for (const client of state.clients) {
    if (client.modes)
      for (const action of Object.keys(client.modes))
        if (client.modes[action] !== 'allow') client.modes[action] = 'off';
  }
  return { store, raw, state, key };
}

export async function loadSettings(env) {
  const current = await snapshot(env);
  if (!current || current.raw === null) return null;
  const { version, mailboxes, clients } = current.state;
  return { version, mailboxes, clients };
}

export async function adminSettings(env, input) {
  const current = await snapshot(env);
  if (!current) throw Error();
  const { store, raw, key } = current;
  let { state } = current;
  if (input !== undefined) {
    state = merge(input, state, env);
    await store.write(raw, seal(state, key));
  }
  return {
    version: state.version,
    authMode: state.authMode,
    mailboxes: state.mailboxes.map(({ password, ...m }) => m),
    clients: state.clients.map(({ sha256, ...c }) => c),
  };
}
