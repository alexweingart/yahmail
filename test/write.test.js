import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';
import { mail } from '../lib/mail.js';
import { MessageTooLarge } from '../lib/content.js';

const id = '42:705';
const msg = {
  to: 'friend@example.org',
  subject: 'Library hours',
  text: 'See you there.',
};
const cfg = (approvedAction) => ({
  host: 'imap.mail.att.net',
  user: 'owner@att.net',
  password: 'synthetic',
  folder: 'INBOX',
  approvedAction,
  privacy: { hideCodes: true, hideFinancial: true, blockedSenders: [] },
});
const call = (action, args) => mail(cfg(action), action, args);

function fake(t, options = {}) {
  const boxes = ['Trash', 'Archive', 'Drafts', 'Holidays', 'Deleted Items'].map(
    (path, i) => ({
      path,
      listed: true,
      flags: new Set(['\\HasNoChildren']),
      ...(i < 3
        ? { specialUse: '\\' + path, specialUseSource: 'extension' }
        : {}),
    }),
  );
  const source = Buffer.from(
    'From: friend@example.org\r\nMessage-ID: <message@example.org>\r\n' +
      (options.extraHeaders ?? '') +
      'Subject: Hello\r\n\r\n' +
      (options.text ?? 'Hello'),
  );
  const methods = {
    connect() {
      this.capabilities = new Map(options.noMove ? [] : [['MOVE', true]]);
    },
    close() {},
    mailboxOpen(path, { readOnly }) {
      this.mailbox = { path, readOnly, exists: 655, uidValidity: 42n };
    },
    search(filter, opts) {
      assert.deepEqual(filter, { seq: '156:655', uid: '705' });
      assert.equal(opts.uid, true);
      return options.old ? [] : [705];
    },
    fetchOne(uid, fields) {
      if (fields.source) return { uid, source };
      return {
        uid,
        size: source.length,
        envelope: {
          from: [{ address: msg.to }],
          subject: options.subject ?? 'Hello',
        },
      };
    },
    list(options) {
      assert.ok(!options?.listOnly);
      return boxes;
    },
    messageMove() {
      return {};
    },
    messageFlagsAdd() {
      return true;
    },
    messageFlagsRemove() {
      return true;
    },
    append() {
      return {};
    },
  };
  const spies = Object.fromEntries(
    Object.entries(methods).map(([key, func]) => [
      key,
      t.mock.method(ImapFlow.prototype, key, func),
    ]),
  );
  const create = nodemailer.createTransport;
  const sendMail = t.mock.fn(({ envelope }) => ({ accepted: envelope.to }));
  const transport = t.mock.method(nodemailer, 'createTransport', (settings) =>
    settings.streamTransport ? create(settings) : { sendMail, close() {} },
  );
  return { ...spies, sendMail, transport, boxes };
}

test('writes require an exact server-side action grant and known provider', async (t) => {
  const m = fake(t);
  for (const config of [
    cfg(undefined),
    cfg('reply'),
    { ...cfg('send'), host: 'imap.example.org' },
  ])
    await assert.rejects(mail(config, 'send', msg));
  await assert.rejects(call('delete', { id }));
  assert.equal(m.connect.mock.callCount() + m.transport.mock.callCount(), 0);
});

test('mark changes only the requested UID and Seen flag', async (t) => {
  const m = fake(t);
  await call('mark', { id, seen: true });
  await call('mark', { id, seen: false });
  for (const method of [m.messageFlagsAdd, m.messageFlagsRemove])
    assert.deepEqual(method.mock.calls[0].arguments, [
      705,
      ['\\Seen'],
      { uid: true },
    ]);
  assert.equal(m.mailboxOpen.mock.calls[0].arguments[1].readOnly, false);
});

test('move only targets ordinary folders and archive/trash require their own grants', async (t) => {
  const m = fake(t);
  for (const folder of [
    'Deleted Items',
    'Trash',
    'Archive',
    'Drafts',
    'Unknown',
    'A/B',
  ])
    await assert.rejects(call('move', { id, folder }));
  m.boxes.push({ path: 'Special', flags: new Set(['\\Trash']), listed: true });
  await assert.rejects(call('move', { id, folder: 'Special' }));
  assert.equal(m.messageMove.mock.callCount(), 0);
  await call('move', { id, folder: 'Holidays' });
  await call('archive', { id });
  await call('trash', { id });
  assert.deepEqual(
    m.messageMove.mock.calls.map((c) => c.arguments),
    ['Holidays', 'Archive', 'Trash'].map((f) => [705, f, { uid: true }]),
  );
  m.boxes[0].specialUseSource = 'name';
  await assert.rejects(call('trash', { id }));
  await assert.rejects(call('move', { id, folder: 'Holidays' }));
});

test('missing MOVE extension never invokes emulated copy or deletion', async (t) => {
  const m = fake(t, { noMove: true });
  await assert.rejects(call('trash', { id }));
  assert.equal(m.messageMove.mock.callCount(), 0);
});

for (const options of [
  { old: true },
  { text: 'Your security code is 123456' },
  { subject: 'Your bank statement' },
]) {
  test(
    'write respects window and privacy checks for ' + Object.keys(options)[0],
    async (t) => {
      const m = fake(t, options);
      for (const [action, args] of [
        ['mark', { id, seen: true }],
        ['move', { id, folder: 'Holidays' }],
        ['archive', { id }],
        ['trash', { id }],
        ['reply', { id, ...msg }],
      ])
        await assert.rejects(call(action, args));
      assert.equal(
        m.messageMove.mock.callCount() +
          m.messageFlagsAdd.mock.callCount() +
          m.sendMail.mock.callCount(),
        0,
      );
    },
  );
}

test('draft composes in memory and appends without SMTP', async (t) => {
  const m = fake(t);
  await call('draft', msg);
  const [path, raw, flags] = m.append.mock.calls[0].arguments;
  assert.equal(path, 'Drafts');
  assert.deepEqual(flags, ['\\Draft']);
  const parsed = await simpleParser(raw);
  assert.equal(parsed.from.value[0].address, 'owner@att.net');
  assert.equal(parsed.to.value[0].address, msg.to);
  assert.equal(parsed.text.trim(), msg.text);
  assert.equal(m.sendMail.mock.callCount(), 0);
});

test('send pins SMTP host, TLS and envelope and returns only acceptance', async (t) => {
  const m = fake(t);
  for (const [host, user, smtp] of [
    ['imap.mail.att.net', 'owner@att.net', 'smtp.mail.att.net'],
    ['imap.mail.yahoo.com', 'owner@yahoo.com', 'smtp.mail.yahoo.com'],
  ]) {
    const result = await mail({ ...cfg('send'), host, user }, 'send', msg);
    assert.deepEqual(result, { action: 'send', accepted: true });
    const options = m.transport.mock.calls.at(-1).arguments[0];
    assert.equal(options.host, smtp);
    assert.equal(options.secure, true);
    assert.equal(options.port, 465);
    assert.equal(options.tls.rejectUnauthorized, true);
    assert.deepEqual(m.sendMail.mock.calls.at(-1).arguments[0].envelope, {
      from: user,
      to: [msg.to],
    });
  }
});

test('reject header injection, extra recipients and sender overrides before transport', async (t) => {
  const m = fake(t);
  for (const args of [
    { to: 'x@example.org, n@example.org' },
    { subject: 'Hello\r\nCc: x@example.org' },
    { from: 'a@b.net' },
    { bcc: 'x@b.net' },
  ])
    await assert.rejects(call('send', { ...msg, ...args }));
  assert.equal(m.transport.mock.callCount(), 0);
});

test('reply uses read-only lookup, explicit matching sender, and original thread ID', async (t) => {
  const m = fake(t);
  await assert.rejects(call('reply', { ...msg, id, to: 'other@example.org' }));
  await call('reply', { ...msg, id });
  assert.equal(m.mailboxOpen.mock.calls[0].arguments[1].readOnly, true);
  assert.equal(m.sendMail.mock.callCount(), 1);
  assert.equal(
    (await simpleParser(m.sendMail.mock.calls[0].arguments[0].raw)).inReplyTo,
    '<message@example.org>',
  );
});

test('conflicting Reply-To blocks sending', async (t) => {
  const m = fake(t, { extraHeaders: 'Reply-To: other@example.org\r\n' });
  await assert.rejects(call('reply', { ...msg, id }));
  assert.equal(m.sendMail.mock.callCount(), 0);
});
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXkAAAAASUVORK5CYII=';
const rich = {
  to: msg.to,
  subject: msg.subject,
  html: '<p onclick="bad()">Hello <strong>Alex</strong></p><img src="cid:logo"><script>bad()</script>',
  attachments: [
    {
      filename: 'logo.png',
      contentType: 'image/png',
      cid: 'logo',
      base64: png,
    },
    {
      filename: 'résumé.txt',
      contentType: 'text/plain',
      base64: Buffer.from('sample text').toString('base64'),
    },
  ],
};
test('draft, send and reply produce HTML, plain fallback, inline CID image and exact file bytes', async (t) => {
  const m = fake(t);
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } =
    await import('@modelcontextprotocol/sdk/inMemory.js');
  const { tools } = await import('../lib/tools.js');
  const server = tools(
    {
      name: 'test',
      read: true,
      modes: { draft: 'allow', send: 'allow', reply: 'allow' },
    },
    { MAIL_MODE: 'att', MAIL_USER: cfg().user, MAIL_KEY: 'test' },
  );
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const { bodyParts, readParts, parseOptions } =
    await import('../lib/content.js');
  for (const action of ['draft', 'send', 'reply']) {
    const result = await client.callTool({
      name: 'mail_' + action,
      arguments: action === 'reply' ? { ...rich, id } : rich,
    });
    assert.equal(JSON.parse(result.content[0].text).status, 'completed');
    const raw =
      action === 'draft'
        ? m.append.mock.calls[0].arguments[1]
        : m.sendMail.mock.calls.at(-1).arguments[0].raw;
    const parsed = await simpleParser(raw, parseOptions);
    assert.match(parsed.text, /Hello Alex/);
    assert.match(parsed.html, /cid:logo/);
    assert.doesNotMatch(parsed.html, /bad|onclick|script/);
    const parts = bodyParts(parsed);
    assert.equal(parts.files.length, 2);
    assert.equal((await readParts(parts, { attachment: 1 })).image.data, png);
    assert.equal(
      (await readParts(parts, { attachment: 2 })).text,
      'sample text',
    );
  }
  assert.equal(m.sendMail.mock.callCount(), 2);
});
test('outbound files reject paths, URLs, header injection, invalid encodings, excessive size and unbound CID', async (t) => {
  const m = fake(t);
  for (const change of [
    { path: '/etc/passwd' },
    { href: 'https://example.org' },
    { filename: 'a\nBcc: x' },
    { filename: '../a' },
    { contentType: 'image/png\r\nX: y' },
    { cid: 'other' },
    { base64: '???' },
    { base64: Buffer.alloc(19 * 1024 * 1024 + 1).toString('base64') },
  ]) {
    await assert.rejects(
      call('send', {
        ...rich,
        attachments: [{ ...rich.attachments[0], ...change }],
      }),
    );
  }
  await assert.rejects(
    call('send', { ...msg, html: '<img src="https://example.org/pixel">' }),
  );
  assert.equal(m.sendMail.mock.callCount(), 0);
});

test('all outgoing actions accept 3 MiB combined', async (t) => {
  const m = fake(t);
  const limit = 3 * 1024 * 1024;
  const file = (n) => ({
    filename: 'file.bin',
    contentType: 'application/octet-stream',
    base64: Buffer.alloc(n, 42).toString('base64'),
  });
  const large = file(limit - 1);
  for (const action of ['draft', 'send', 'reply']) {
    const args = {
      ...msg,
      ...(action === 'reply' ? { id } : {}),
      attachments: [large, file(1)],
    };
    assert.ok(Buffer.byteLength(JSON.stringify(args)) < 4500000);
    await call(action, args);
  }
  const parsed = await simpleParser(m.append.mock.calls[0].arguments[1]);
  assert.equal(
    parsed.attachments.reduce((n, a) => n + a.content.length, 0),
    limit,
  );
  assert.equal(m.append.mock.callCount(), 1);
  assert.equal(m.sendMail.mock.callCount(), 2);
});
test('wire size limit accepts an 18 MB file and refuses oversized encoded mail before submission', async (t) => {
  const m = fake(t);
  const attach = (n) => ({
    ...msg,
    attachments: [
      {
        filename: 'test.bin',
        contentType: 'application/octet-stream',
        base64: Buffer.alloc(n, 1).toString('base64'),
      },
    ],
  });
  await call('send', attach(18000000));
  const bytes = m.sendMail.mock.calls[0].arguments[0].raw.length;
  assert.ok(bytes > 24000000 && bytes <= 25000000);
  for (const action of ['send', 'draft', 'reply']) {
    await assert.rejects(
      call(action, {
        ...attach(18269000),
        ...(action === 'reply' ? { id } : {}),
      }),
      MessageTooLarge,
    );
  }
  assert.equal(m.sendMail.mock.callCount(), 1);
  assert.equal(m.append.mock.callCount(), 0);
});

function timers() {
  function timer() {
    let value;
    return {
      load: async () => value,
      save: async (state) => {
        value = state;
      },
    };
  }
  return { imap: timer(), smtp: timer() };
}
test('paired IMAP throttle stops new writes without replay', async (t) => {
  const m = fake(t),
    limits = timers();
  m.connect.mock.mockImplementation(() => {
    throw Error('rate limit');
  });
  const mark = () => mail(cfg('mark'), 'mark', { id, seen: true }, limits);
  await assert.rejects(mark(), /unknown/);
  await assert.rejects(mark(), { code: 'busy' });
  assert.equal(m.connect.mock.callCount(), 1);
  assert.equal(m.messageFlagsAdd.mock.callCount(), 0);
  assert.equal(await limits.smtp.load(), undefined);
});
test('SMTP throttling blocks sends and replies before connection, never repeats delivery', async (t) => {
  const m = fake(t),
    limits = timers();
  m.sendMail.mock.mockImplementation(() => {
    throw Error('too many logins');
  });
  const send = () => mail(cfg('send'), 'send', msg, limits);
  await assert.rejects(send(), /unknown/);
  await assert.rejects(send(), { code: 'busy' });
  await assert.rejects(mail(cfg('reply'), 'reply', { ...msg, id }, limits), {
    code: 'busy',
  });
  assert.equal(m.connect.mock.callCount(), 0);
  assert.equal(m.sendMail.mock.callCount(), 1);
  assert.equal(await limits.imap.load(), undefined);
});
