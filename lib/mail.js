import { folderMail } from './folders.js';
import { prepareLargeFolder, searchLargeFolder } from './large-folder.js';
import {
  bodyParts,
  MessageTooLarge,
  filtered,
  readParts,
  parseOptions,
  maxMessage,
  MiB,
} from './content.js';
import { backoff, throttled } from './cooldown.js';
import { ImapFlow } from 'imapflow';
import { checkWrite, performWrite, SmtpThrottle } from './write.js';
import { simpleParser } from 'mailparser';
import {
  hiddenEnvelope,
  hiddenContent,
  sensitive,
  redacting,
  redactionNotice,
  maskText,
} from './privacy.js';

const byUid = { uid: true };

export const maxHeaders = 100;
export const idleReadMs = 5 * 60000;
const readLifetimeMs = 15 * 60000;

export class MailError extends Error {
  constructor(message, code = 'mail_unavailable') {
    super(message);
    this.code = code;
  }
}

function metadata(message, validity, privacy) {
  const { date, from, subject } = message.envelope ?? {};
  return {
    id: `${validity}:${message.uid}`,
    ...(redacting(privacy) ? redactionNotice : {}),
    from: maskText(from?.[0]?.address, privacy)?.slice(0, 320) ?? '',
    subject: maskText(subject, privacy)?.slice(0, 500) ?? '',
    date: Number.isFinite(date?.getTime()) ? date.toISOString() : null,
    bytes: message.size,
    unread: message.flags instanceof Set ? !message.flags.has('\\Seen') : null,
  };
}

function iso(value) {
  return Number.isFinite(value?.getTime?.()) ? value.toISOString() : null;
}

// Only expose user-facing fields. Transport headers may contain routing,
// authentication and unsubscribe secrets. Do not infer absent Bcc recipients.
export function messageFields(item, parsed, privacy) {
  const envelope = item.envelope ?? {};
  const fields = {};
  const withheldFields = [];
  const add = (key, value) => {
    if (value && sensitive(JSON.stringify(value), privacy)) {
      fields[key] = null;
      withheldFields.push(key);
    } else if (redacting(privacy) && value) {
      if (['messageId', 'references', 'inReplyTo'].includes(key)) {
        fields[key] = null;
        withheldFields.push(key);
      } else if (key === 'subject') fields[key] = maskText(value, privacy);
      else {
        const clean = (entries) =>
          entries.map((a) => ({
            ...a,
            name: maskText(a.name, privacy),
            address: maskText(a.address, privacy),
            ...(a.group ? { group: clean(a.group) } : {}),
          }));
        fields[key] = clean(value);
      }
    } else fields[key] = value;
  };
  const addresses = (entries) =>
    Array.isArray(entries)
      ? entries.map((a) => ({
          name: a.name ?? '',
          address: a.address ?? null,
          ...(a.group ? { group: addresses(a.group) } : {}),
        }))
      : [];
  for (const [key, header] of Object.entries({
    fromAddresses: 'from',
    sender: 'sender',
    replyTo: 'reply-to',
    to: 'to',
    cc: 'cc',
    bcc: 'bcc',
  })) {
    const raw = parsed.headers.get(header);
    const group = Array.isArray(raw) ? raw : [raw];
    const values = group.flatMap((h) => h?.value ?? []);
    const fallback = key === 'fromAddresses' ? 'from' : key;
    // IMAP can fabricate Reply-To and Sender from From when absent.
    add(
      key,
      addresses(
        values.length
          ? values
          : ['sender', 'replyTo'].includes(key)
            ? []
            : envelope[fallback],
      ),
    );
  }
  add('subject', parsed.subject ?? envelope.subject ?? '');
  for (const key of ['messageId', 'inReplyTo', 'references']) {
    const v = parsed[key] ?? envelope[key];
    add(key, key === 'references' ? [].concat(v ?? []) : (v ?? null));
  }
  fields.date = iso(parsed.date) ?? iso(envelope.date);
  fields.receivedAt = iso(item.internalDate);
  fields.priority = parsed.priority ?? null;
  fields.contentType = parsed.headers.get('content-type')?.value ?? null;
  fields.flags =
    item.flags instanceof Set
      ? [...item.flags].filter((f) =>
          /^\\(Seen|Answered|Flagged|Deleted|Draft|Recent)$/i.test(f),
        )
      : null;
  if (redacting(privacy))
    fields.contentType = maskText(fields.contentType, privacy);
  if (withheldFields.length) fields.withheldFields = withheldFields;
  return fields;
}
async function queryMailbox(client, action, args, config, writable) {
  const { privacy } = config;
  const { exists, uidValidity, readOnly } = client.mailbox;
  if (readOnly !== !writable || !uidValidity)
    throw new MailError(
      writable
        ? 'Writable mailbox unavailable.'
        : 'Read-only mailbox unavailable.',
    );
  const validity = String(uidValidity);
  const seq = `${Math.max(1, exists - 499)}:${exists}`;
  function parseId(id) {
    const match = /^([1-9]\d{0,9}):([1-9]\d{0,9})$/.exec(id);
    if (!match || match[1] !== validity || Number(match[2]) > 4294967295)
      throw new MailError(
        'Invalid or expired message ID. Search again.',
        'stale_id',
      );
    return Number(match[2]);
  }
  const fields = {
    uid: true,
    envelope: true,
    size: true,
    flags: true,
    internalDate: true,
  };
  if (action === 'search') {
    const filter = {};
    if (args.query) filter.subject = args.query;
    if (args.from) filter.from = args.from;
    if (args.unread !== undefined) filter.seen = !args.unread;
    if (args.since) filter.since = new Date(args.since);
    if (args.before) filter.before = new Date(args.before);
    if (args.since && args.before && args.since >= args.before)
      throw new MailError('Invalid date range.');
    const upper = args.cursor ? parseId(args.cursor) - 1 : 4294967295;
    if (!exists || !upper) return { messages: [], nextCursor: null };
    // Filter on the IMAP server across the folder. For broad listings bound
    // UID responses by sequence number, then continue by stable UID.
    const broad =
      !args.query &&
      !args.from &&
      !args.since &&
      !args.before &&
      args.unread !== true;
    let floor = 1;
    const uidOnly = client.enabled?.has('UIDONLY');
    if (!uidOnly && broad && exists > 10000) {
      let end = exists;
      if (args.cursor) {
        const anchor = await client.fetchOne(upper + 1, { uid: true }, byUid);
        if (anchor?.uid === upper + 1 && Number.isSafeInteger(anchor.seq))
          end = anchor.seq - 1;
      }
      if (end < 1) return { messages: [], nextCursor: null };
      if (!args.cursor || end !== exists) {
        floor = Math.max(1, end - 9999);
        filter.seq = floor + ':' + end;
      }
    }
    let matches, more, boundary;
    if (uidOnly)
      ({ matches, more, boundary } = await searchLargeFolder(
        client,
        filter,
        upper,
      ));
    else {
      if (args.cursor) filter.uid = '1:' + upper;
      if (!Object.keys(filter).length) filter.all = true;
      matches = await client.search(filter, byUid);
    }
    if (!Array.isArray(matches)) throw new MailError('Mailbox search failed.');
    const uids = matches
      .filter((n) => Number.isSafeInteger(n) && n > 0 && n <= upper)
      .sort((a, b) => b - a);
    const messages = [];
    let consumed = 0;
    // Limit header work for very selective privacy rules. A continuation
    // refers to the last examined match, including a hidden one.
    while (
      consumed < uids.length &&
      consumed < 100 &&
      messages.length < args.limit
    ) {
      const batch = uids.slice(
        consumed,
        consumed + Math.min(100 - consumed, args.limit - messages.length),
      );
      const byId = new Map();
      for await (const item of client.fetch(batch.join(','), fields, byUid)) {
        if (
          batch.includes(item.uid) &&
          item.envelope &&
          !hiddenEnvelope(item.envelope, privacy)
        )
          byId.set(item.uid, metadata(item, validity, privacy));
      }
      consumed += batch.length;
      for (const uid of batch) if (byId.has(uid)) messages.push(byId.get(uid));
    }
    let nextCursor = null;
    if (consumed < uids.length || more)
      nextCursor = validity + ':' + uids[consumed - 1];
    else if (boundary) nextCursor = validity + ':' + boundary;
    else if (floor > 1) {
      const first = await client.fetchOne(String(floor), { uid: true });
      if (!first?.uid)
        throw new MailError('Mailbox changed. Search again.', 'stale_id');
      nextCursor = validity + ':' + first.uid;
    }
    return { messages, nextCursor };
  }
  const uid = parseId(args.id);
  const filter =
    action === 'read' ? { uid: String(uid) } : { seq, uid: String(uid) };
  const uids = exists ? await client.search(filter, byUid) : [];
  if (!Array.isArray(uids)) throw new MailError('Mailbox search failed.');

  if (!uids.includes(uid))
    throw new MailError(
      'Message outside the recent window or unavailable.',
      'missing',
    );
  const item = await client.fetchOne(uid, fields, byUid);
  if (item?.uid !== uid || !Number.isSafeInteger(item.size) || item.size < 0)
    throw new MailError('Message metadata unavailable.');
  if (!item.envelope || hiddenEnvelope(item.envelope, privacy))
    throw new MailError(
      'Message outside the recent window or unavailable.',
      'filtered',
    );
  const ceiling = action === 'read' ? maxMessage : 25 * MiB;
  if (item.size > ceiling)
    throw new MailError(
      'Message exceeds the size limit including attachments.',
      'too_large',
    );
  const bound = item.size <= MiB ? MiB : ceiling;
  const raw = await client.fetchOne(
    uid,
    { uid: true, source: { start: 0, maxLength: bound + 1 } },
    byUid,
  );
  if (
    raw?.uid !== uid ||
    !Buffer.isBuffer(raw.source) ||
    raw.source.length > bound ||
    client.mailbox.uidValidity !== uidValidity
  )
    throw new MailError('Message content unavailable.', 'incomplete');
  // Some providers report an inflated RFC822.SIZE. Before accepting a short
  // partial fetch require a second, complete BODY.PEEK[] with the same UID
  // and identical bytes. IMAP transport literal limits apply to both reads.
  if (action === 'read' && raw.source.length < item.size) {
    const full = await client.fetchOne(uid, { uid: true, source: true }, byUid);
    if (
      client.mailbox.uidValidity !== uidValidity ||
      full?.uid !== uid ||
      !sameCompleteSource(raw.source, full.source)
    )
      throw new MailError('Message incomplete.', 'incomplete');
  }
  const { parsed, parts } = await parseMessage(raw.source, privacy);
  if (action !== 'read') {
    if (
      raw.source.length !== item.size ||
      client.mailbox.uidValidity !== uidValidity
    )
      throw new MailError('Message changed or incomplete.');
    return performWrite(client, config, action, args, {
      uid,
      parsed,
      envelope: item.envelope,
    });
  }
  try {
    return {
      ...metadata(item, validity, privacy),
      ...messageFields(item, parsed, privacy),
      ...(await readParts(parts, args, privacy)),
    };
  } catch {
    throw new MailError(
      'Could not read this part or offset.',
      'part_unavailable',
    );
  }
}

export function sameCompleteSource(partial, complete) {
  return (
    Buffer.isBuffer(complete) &&
    partial.length > 0 &&
    partial.equals(complete) &&
    (partial.includes('\r\n\r\n') || partial.includes('\n\n'))
  );
}

export async function parseMessage(source, privacy) {
  let parsed, parts;
  try {
    parsed = await simpleParser(source, parseOptions);
    parts = bodyParts(parsed);
  } catch {
    throw new MailError('Message could not be decoded.', 'decode_failed');
  }
  if (hiddenContent(parsed, privacy) || filtered(parts, privacy))
    throw new MailError('Message unavailable.', 'filtered');
  return { parsed, parts };
}

function busy(until) {
  const error = new MailError('Mailbox busy.', 'busy');
  if (until > Date.now())
    error.retryAfterSeconds = Math.ceil((until - Date.now()) / 1000);
  return error;
}

async function blockedUntil(store, previous) {
  if (previous?.until > Date.now()) return previous.until;
  return (await store?.reserve?.(previous, Date.now())) || 0;
}

export async function mail(config, action, args, limits) {
  const previous = {};
  async function check(protocol) {
    previous[protocol] = await limits[protocol].load();
    const until = await blockedUntil(limits[protocol], previous[protocol]);
    if (until) throw busy(until);
  }
  async function writeFailure(error) {
    if (error instanceof MessageTooLarge) throw error;
    const smtp = error instanceof SmtpThrottle;
    if (limits && (smtp || throttled(error))) {
      const protocol = smtp ? 'smtp' : 'imap';
      await limits[protocol]
        .save(backoff(previous[protocol], Date.now()))
        .catch(() => {});
    }
    throw new MailError(
      'Action unavailable or outcome unknown. Check before retrying.',
    );
  }
  const writing = action !== 'search' && action !== 'read';
  if (writing) {
    try {
      checkWrite(config, action, args);
      if (limits) {
        if (action === 'send' || action === 'reply') await check('smtp');
        if (action !== 'send') await check('imap');
      }
    } catch (error) {
      if (error instanceof MailError) throw error;
      throw new MailError('Action unavailable. No action taken.');
    }
    if (action === 'send')
      return performWrite(null, config, action, args).catch(writeFailure);
  }
  if (
    action === 'search' &&
    (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > maxHeaders)
  )
    throw new MailError('Invalid search limit.');
  const client = connection(config);
  try {
    await client.connect();
    return await selectedMail(client, config, action, args);
  } catch (error) {
    if (error instanceof MessageTooLarge) throw error;
    if (writing) return writeFailure(error);
    if (error instanceof MailError) throw error;
    throw new MailError(
      'Mail request failed. Check the connection and mailbox settings.',
    );
  } finally {
    await release(client);
  }
}

// Reuse a connected session only for sequential requests to the same account.
// Apply the same per-action authorization and mailbox selection on every call.
export async function selectedMail(client, config, action, args) {
  if (
    client.options.auth.user !== config.user ||
    client.options.host !== config.host
  )
    throw new MailError('Wrong mailbox session.');
  const writing = action !== 'search' && action !== 'read';
  if (writing) checkWrite(config, action, args);
  if (
    action === 'send' ||
    (action === 'search' &&
      (!Number.isInteger(args.limit) ||
        args.limit < 1 ||
        args.limit > maxHeaders))
  )
    throw new MailError('Invalid mailbox request.');
  if (action === 'draft')
    return await performWrite(client, config, action, args);
  if (!writing) await prepareLargeFolder(client, config);
  const writable = writing && action !== 'reply';
  const stale = () => new MailError('Invalid folder, message ID or cursor. Search again.', 'stale_id');
  async function query(path,input) {
    await client.mailboxOpen(path, {readOnly:!writable});
    if (config.allFolders && client.mailbox?.path!==path) throw stale();
    return queryMailbox(client,action,input,{...config,folder:path},writable);
  }
  if (config.allFolders === true)
    return folderMail(client,config,action,args,query,stale);
  if (action==='search' && args.folder!==undefined && args.folder!==config.folder) throw stale();
  return query(config.folder,args);
}

function connection(config, socketTimeout = 15000) {
  const client = new ImapFlow({
    host: config.host,
    port: 993,
    secure: true,
    auth: { user: config.user, pass: config.password },
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    disableAutoIdle: true,
    disableCompression: true,
    logger: false,
    logRaw: false,
    maxLiteralSize: maxMessage + 1,
    maxResponseSize: maxMessage + 65536,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout,
  });
  // Fail pending operations without publishing server error text or message contents.
  client.on('error', () => client.close());
  return client;
}
async function release(client) {
  // Release the selected mailbox explicitly. Never wait out the entire
  // function deadline or turn a completed write into an apparent failure.
  if (client.usable) {
    const timer = setTimeout(() => client.close(), 1500);
    try {
      await client.logout();
    } catch {
    } finally {
      clearTimeout(timer);
    }
  }
  client.close();
}

// Only the single-owner, read-only OAuth endpoint opts into reuse. Authorization
// still runs for every request. No search results, grants or bodies are cached.
export function readSession(open = connection, idleMs = idleReadMs, shared) {
  let slot,
    timer,
    queued = 0,
    retryAfter = 0;
  let tail = Promise.resolve();
  async function discard() {
    clearTimeout(timer);
    const old = slot;
    slot = undefined;
    if (old) await release(old.client);
  }
  async function run(config, action, args, deadline) {
    if (Date.now() > deadline || Date.now() < retryAfter)
      throw busy(retryAfter);
    clearTimeout(timer);
    if (
      slot &&
      (!slot.client.usable ||
        slot.until <= Date.now() ||
        slot.idleUntil <= Date.now() ||
        slot.user !== config.user ||
        slot.host !== config.host ||
        slot.password !== config.password ||
        slot.allFolders !== config.allFolders ||
        slot.folder !== config.folder)
    )
      await discard();
    if (!slot) {
      const previous = await shared?.load();
      retryAfter = await blockedUntil(shared, previous);
      if (retryAfter) {
        throw busy(retryAfter);
      }
      const client = open(config, idleMs + 10000);
      slot = {
        client,
        host: config.host,
        user: config.user,
        password: config.password,
        folder: config.folder,
        allFolders:config.allFolders,
        until: Date.now() + readLifetimeMs,
        idleUntil: Infinity,
      };
      try {
        await client.connect();
      } catch (err) {
        await discard();
        if (throttled(err)) {
          const state = backoff(previous, Date.now());
          retryAfter = state.until;
          await shared?.save(state);
          throw busy(retryAfter);
        } else if (
          err.authenticationFailed ||
          err.code === 'ClosedAfterConnectTLS'
        )
          retryAfter = Date.now() + 60000;
        throw new MailError('Mailbox connection unavailable.');
      }
    }
    const current = slot;
    const cutoff = setTimeout(
      () => current.client.close(),
      Math.max(1, deadline - Date.now()),
    );
    try {
      return await selectedMail(current.client, config, action, args);
    } catch (err) {
      // Policy denials and missing IDs leave a healthy read-only session usable.
      if (
        err instanceof MailError &&
        err.code !== 'mail_unavailable' &&
        current.client.usable
      )
        throw err;
      await discard();
      throw new MailError('Mailbox operation unavailable.');
    } finally {
      clearTimeout(cutoff);
      if (slot === current) {
        current.idleUntil = Date.now() + idleMs;
        timer = setTimeout(
          () => {
            if (slot === current) discard().catch(() => {});
          },
          Math.min(idleMs, Math.max(1, current.until - Date.now())),
        );
        timer.unref();
      }
    }
  }
  return async (config, action, args) => {
    if (!['search', 'read'].includes(action) || queued >= 16)
      throw new MailError('Read-only mailbox busy or unavailable.', 'busy');
    queued++;
    const deadline = Date.now() + 22000;
    const next = tail.then(() => run(config, action, args, deadline));
    tail = next.catch(() => {}).finally(() => queued--);
    return next;
  };
}

// Check authentication and folder access without fetching a message or sending mail.
export async function verifyInbox(env, password) {
  const client = connection(
    {
      host:
        env.MAIL_MODE === 'att' ? 'imap.mail.att.net' : 'imap.mail.yahoo.com',
      user: env.MAIL_USER,
      password,
    },
    10000,
  );
  try {
    await client.connect();
    await client.mailboxOpen('INBOX', { readOnly: true });
  } finally {
    await release(client);
  }
}
