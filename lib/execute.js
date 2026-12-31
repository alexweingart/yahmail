import { privacyMode } from './privacy.js';
import { richFields, maxMessage } from './content.js';
import { z } from 'zod';
import { mail, maxHeaders } from './mail.js';

const id = z.string().regex(/^(?:[A-Za-z0-9_-]{22}:)?[1-9]\d{0,9}:[1-9]\d{0,9}$/);
const filter = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^\x00-\x1f\x7f]+$/)
  .optional();
const outgoing = {
  ...richFields,
  to: z
    .string()
    .max(254)
    .email()
    .regex(/^[A-Za-z0-9_+.-]+@[A-Za-z0-9.-]+$/),
  subject: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
  text: z
    .string()
    .min(1)
    .max(12000)
    .regex(/\S/)
    .regex(/^[^\x00\u202a-\u202e\u2066-\u2069]+$/)
    .optional(),
};
export const actions = {
  search: {
    query: filter,
    from: filter,
    unread: z
      .boolean()
      .optional()
      .describe('True for unread only, false for read only. Omit for both.'),
    since: z.iso
      .date()
      .optional()
      .describe('Inclusive IMAP delivery day, YYYY-MM-DD.'),
    before: z.iso
      .date()
      .optional()
      .describe('Exclusive IMAP delivery day, YYYY-MM-DD.'),
    folder: z.string().min(1).max(1024).regex(/^[^\x00-\x1f\x7f]+$/).optional()
      .describe('Exact source folder name. Omit to search all authorized folders.'),
    cursor: z.string().max(1800).regex(/^[A-Za-z0-9_:.,-]+$/)
      .optional()
      .describe('Use nextCursor from the previous page with the same filters.'),
    limit: z.number().int().min(1).max(maxHeaders).default(10),
  },
  read: {
    id,
    pdfPage: z
      .number()
      .int()
      .min(1)
      .max(150)
      .optional()
      .describe(
        'Render one PDF attachment page as an image for visual reading. Start at 1.',
      ),
    remoteImage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe(
        'Only when the user asks. Fetch one eligible external image index. Can notify the sender.',
      ),
    attachment: z
      .number()
      .int()
      .min(1)
      .max(10000)
      .optional()
      .describe('One-based attachment index from this message. Omit for body.'),
    offset: z
      .number()
      .int()
      .min(0)
      .max(maxMessage)
      .optional()
      .describe('Use nextOffset to continue the same body or file.'),
    binary: z
      .boolean()
      .optional()
      .describe(
        'Get base64 bytes of a specified attachment instead of text or image.',
      ),
  },
  mark: { id, seen: z.boolean() },
  archive: { id },
  move: { id, folder: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/) },
  draft: outgoing,
  send: outgoing,
  reply: { id, ...outgoing },
  trash: { id },
};

export function modeFor(client, action) {
  if (!Object.hasOwn(actions, action)) return 'off';
  if (client.scopes && !client.scopes.includes('mail.' + action)) return 'off';
  if (action === 'read' && !client.read) return 'off';
  if (!client.modes)
    return action === 'search' || action === 'read' ? 'allow' : 'off';
  const mode = client.modes[action];
  return mode === 'allow' ? mode : 'off';
}

export function mailboxEnv(box) {
  if (!box || !['att', 'yahoo'].includes(box.provider)) throw Error();
  return {
    MAIL_MODE: box.provider,
    MAIL_USER: box.user,
    MAIL_KEY: box.password,
    MAIL_FOLDER: box.folder,
    privacy: box.privacy,
  };
}
function config(env) {
  const {
    MAIL_USER: user,
    MAIL_KEY: password,
    MAIL_FOLDER: folder = 'INBOX',
  } = env;
  const host =
    env.MAIL_MODE === 'att'
      ? 'imap.mail.att.net'
      : env.MAIL_MODE === 'yahoo'
        ? 'imap.mail.yahoo.com'
        : env.IMAP_HOST;
  if (
    !['att', 'yahoo', 'imap'].includes(env.MAIL_MODE) ||
    !host ||
    !user ||
    !password ||
    !folder ||
    /[\x00-\x1f]/.test(folder) ||
    (env.MAIL_MODE === 'att' && !/^[^@\s]+@att\.net$/i.test(user))
  )
    throw Error();
  const privacy = env.privacy ?? {
    blockedSenders: (env.BLOCKED_SENDERS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    imageHosts: (env.REMOTE_IMAGE_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    hideCodes: privacyMode(env.HIDE_CODES),
    hideFinancial: privacyMode(env.HIDE_FINANCIAL),
  };
  // Restrict external requests to the inbox, including on managed deployments.
  if (folder.toUpperCase() !== 'INBOX')
    return {
      host,
      user,
      password,
      folder,
      privacy: { ...privacy, imageHosts: [] },
    };
  return { host, user, password, folder, privacy, ...(env.ALL_FOLDERS===true ? {allFolders:true} : {}) };
}

export async function execute(env, action, args, run = mail) {
  const data = z.strictObject(actions[action]).parse(args);
  const cfg = config(env);
  if (!['search', 'read'].includes(action)) {
    if (!['att', 'yahoo'].includes(env.MAIL_MODE)) throw Error();
    cfg.approvedAction = action;
  }
  return run(cfg, action, data);
}
