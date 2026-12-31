import { throttled } from './cooldown.js';
import {
  compose,
  richFields,
  maxWireBytes,
  MessageTooLarge,
} from './content.js';
import nodemailer from 'nodemailer';
import { z } from 'zod';

const smtpHosts = new Map([
  ['imap.mail.att.net', 'smtp.mail.att.net'],
  ['imap.mail.yahoo.com', 'smtp.mail.yahoo.com'],
]);
const address = z
  .string()
  .max(254)
  .email()
  .regex(/^[A-Za-z0-9_+.-]+@[A-Za-z0-9.-]+$/);
const message = {
  ...richFields,
  to: address,
  subject: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
  text: z
    .string()
    .min(1)
    .max(12000)
    .regex(/^[^\0]+$/)
    .optional(),
};
const id = z.string().regex(/^(?:[A-Za-z0-9_-]{22}:)?[1-9]\d{0,9}:[1-9]\d{0,9}$/);
const schemas = new Map([
  ['mark', z.strictObject({ id, seen: z.boolean() })],
  ['archive', z.strictObject({ id })],
  ['trash', z.strictObject({ id })],
  [
    'move',
    z.strictObject({
      id,
      folder: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/),
    }),
  ],
  ['draft', z.strictObject(message)],
  ['send', z.strictObject(message)],
  ['reply', z.strictObject({ id, ...message })],
]);

function requireSafe(value) {
  if (!value) throw new Error('Action unavailable.');
}

// The server-side grant executor supplies approvedAction, never tool arguments.
export function checkWrite(config, action, args) {
  requireSafe(
    config.approvedAction === action &&
      schemas.get(action)?.safeParse(args).success,
  );
  requireSafe(
    smtpHosts.has(config.host) &&
      address.safeParse(config.user).success &&
      config.password,
  );
  if (config.host === 'imap.mail.att.net')
    requireSafe(/@att\.net$/i.test(config.user));
}

function thread(original, to) {
  const { envelope, parsed } = original;
  const one = (list) => list?.length === 1 && list[0].address === to;
  requireSafe(one(envelope.from) && one(parsed.from?.value));
  if (envelope.replyTo?.length) requireSafe(one(envelope.replyTo));
  if (parsed.headers.has('reply-to')) requireSafe(one(parsed.replyTo?.value));
  for (const name of ['from', 'reply-to', 'message-id']) {
    requireSafe(
      parsed.headerLines.filter((line) => line.key === name).length <= 1,
    );
  }
  const key = parsed.messageId;
  requireSafe(
    typeof key === 'string' &&
      /^<[a-z0-9._+-]{1,200}@[a-z0-9.-]{1,253}>$/i.test(key),
  );
  if (envelope.messageId) requireSafe(envelope.messageId === key);
  return { inReplyTo: key, references: [key] };
}

const role = { archive: '\\Archive', trash: '\\Trash', draft: '\\Drafts' };

async function destination(client, action, folder) {
  const boxes = await client.list();
  const matches = boxes.filter((box) =>
    action === 'move'
      ? box.path === folder
      : box.specialUse === role[action] && box.specialUseSource === 'extension',
  );
  requireSafe(matches.length === 1);
  const box = matches[0];
  requireSafe(
    box.listed &&
      box.path &&
      box.path !== client.mailbox?.path &&
      box.flags instanceof Set,
  );
  // Unknown special flags are disallowed. Require a provider-identified trash
  // destination before generic moves so localized trash cannot look ordinary.
  if (action === 'move') {
    requireSafe(
      boxes.some(
        (b) => b.specialUse === '\\Trash' && b.specialUseSource === 'extension',
      ),
    );
    requireSafe(!box.specialUse && !box.parentPath && folder === folder.trim());
    requireSafe(
      !/(?:^|[ _-])(?:inbox|trash|deleted?|bin|junk|spam|bulk|sent|drafts?|archive|outbox)(?:$|[ _-])/i.test(
        folder,
      ),
    );
  }
  for (const flag of box.flags) {
    if (
      /^\\(?:haschildren|hasnochildren|noinferiors|subscribed|marked|unmarked)$/i.test(
        flag,
      )
    )
      continue;
    requireSafe(
      action !== 'move' && flag.toLowerCase() === role[action].toLowerCase(),
    );
  }
  return box.path;
}

// Called only after validation and, for any existing message, full read checks.
export class SmtpThrottle extends Error {}

export async function performWrite(client, config, action, args, original) {
  const { uid } = original ?? {};
  if (action === 'mark') {
    const method = args.seen ? 'messageFlagsAdd' : 'messageFlagsRemove';
    requireSafe(await client[method](uid, ['\\Seen'], { uid: true }));
    return { action, id: args.id, seen: args.seen };
  }
  if (['move', 'archive', 'trash'].includes(action)) {
    const path = await destination(client, action, args.folder);
    // Without MOVE, ImapFlow would fall back to COPY, flagging and EXPUNGE.
    requireSafe(client.capabilities.has('MOVE'));
    requireSafe(await client.messageMove(uid, path, { uid: true }));
    return { action, id: args.id, folder: path };
  }
  const { to, subject } = args;
  const outgoing = {
    from: config.user,
    to,
    subject,
    ...compose(args),
    envelope: { from: config.user, to: [to] },
    ...(action === 'reply' ? thread(original, to) : {}),
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  // Measure the exact MIME bytes used for both SMTP and IMAP.
  const encoder = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'windows',
  });
  const { message } = await encoder.sendMail(outgoing);
  if (message.length > maxWireBytes) throw new MessageTooLarge();
  if (action === 'draft') {
    const path = await destination(client, action);
    requireSafe(await client.append(path, message, ['\\Draft']));
    return { action, folder: path };
  }
  requireSafe(action === 'send' || action === 'reply');
  const host = smtpHosts.get(config.host);
  const transport = nodemailer.createTransport({
    host,
    port: 465,
    secure: true,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: host },
    auth: { user: config.user, pass: config.password },
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    logger: false,
    debug: false,
  });
  try {
    const result = await transport.sendMail({
      envelope: outgoing.envelope,
      raw: message,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    requireSafe(result.accepted?.length === 1 && result.accepted[0] === to);
    return { action, accepted: true };
  } catch (error) {
    if (throttled(error)) throw new SmtpThrottle();
    throw error;
  } finally {
    transport.close();
  }
}
