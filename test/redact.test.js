import test from 'node:test';
import assert from 'node:assert/strict';
import { maskText, privacyMode, hiddenEnvelope } from '../lib/privacy.js';
import { readParts, bodyParts } from '../lib/content.js';
import { parseMessage, selectedMail } from '../lib/mail.js';
import { execute } from '../lib/execute.js';
const privacy = {
  hideCodes: 'redact',
  hideFinancial: 'redact',
  imageHosts: ['images.example.org'],
};

test('off, block and redact keep old settings and reject typos', async () => {
  for (const [mode, value] of [
    ['off', false],
    ['block', true],
    ['redact', 'redact'],
    ['true', true],
    ['false', false],
    [undefined, false],
  ]) {
    assert.equal(privacyMode(mode), value);
    const cfg = await execute(
      {
        MAIL_MODE: 'att',
        MAIL_USER: 'owner@att.net',
        MAIL_KEY: 'test',
        HIDE_FINANCIAL: mode,
        HIDE_CODES: 'redact',
      },
      'search',
      {},
      (c) => c,
    );
    assert.equal(cfg.privacy.hideFinancial, value);
    assert.equal(cfg.privacy.hideCodes, 'redact');
  }
  assert.throws(() => privacyMode('redcat'));
});
test('block still wins over masking, including senders and alternate bodies', async () => {
  const source = Buffer.from(
    'Subject: hello\r\n\r\nInvoice with verification code 246810',
  );
  for (const p of [
    { ...privacy, hideCodes: true },
    { ...privacy, hideFinancial: true },
  ])
    await assert.rejects(parseMessage(source, p), { code: 'filtered' });
  assert.ok(
    hiddenEnvelope(
      { from: [{ address: 'foo@example.org' }] },
      { ...privacy, blockedSenders: ['@example.org'] },
    ),
  );
  const { parts } = await parseMessage(source, privacy);
  assert.equal(
    (await readParts(parts, {}, {})).text,
    'Invoice with verification code 246810',
  );
});
test('redaction masks numeric, split, mixed and alphanumeric values while keeping context', () => {
  for (const [input, secret] of [
    ['Verification code: １２３４５６', '123456'],
    ['OTP: AB12CD', 'AB12CD'],
    ['login code is\nORCHID', 'ORCHID'],
    ['PIN: 1-2-3-4-5-6', '1-2'],
    ['Card ending 1234', '1234'],
    ['Payment $12.34', '12.34'],
    ['Total 23.00 USD', '23.00'],
    ['Invoice 4111 1111 1111 1111', '4111'],
    ['Code: １２３\u200b４５６', '123'],
    ['Code: ABC123456', 'ABC'],
  ]) {
    const safe = maskText('Meeting tomorrow. ' + input, privacy);
    assert.ok(safe.startsWith('Meeting tomorrow.'), safe);
    assert.ok(safe.includes('[redacted]') && !safe.includes(secret), safe);
  }
  assert.equal(
    maskText('Refund requested', { hideFinancial: 'redact' }),
    'Refund requested',
  );
  assert.equal(maskText('USD 23.99', { hideCodes: 'redact' }), 'USD 23.99');
});
test('mask before paging, strip links and withhold pixels, raw files and remote requests', async () => {
  const text = 'a'.repeat(11998) + ' 987654 https://host.invalid/private';
  const parts = bodyParts({
    text,
    html: '<a href="https://example.org/private">Help</a><img src="https://images.example.org/private">',
    attachments: [
      {
        contentType: 'text/plain',
        filename: 'bill-987654.txt',
        cid: 'private',
        content: Buffer.from('Payment $62.77'),
      },
    ],
  });
  const a = await readParts(parts, {}, privacy);
  assert.equal(a.privacyMode, 'redact');
  assert.deepEqual(a.links, []);
  const b = await readParts(parts, { offset: a.nextOffset }, privacy);
  assert.equal(a.text + b.text, maskText(text, privacy));
  const attachment = await readParts(parts, { attachment: 1 }, privacy);
  assert.match(attachment.text, /Payment/);
  assert.doesNotMatch(
    JSON.stringify([a, b, attachment]),
    /private|987654|62\.77/,
  );
  for (const args of [
    { attachment: 1, binary: true },
    { attachment: 1, pdfPage: 1 },
    { remoteImage: 1 },
  ])
    assert.equal((await readParts(parts, args, privacy)).status, 'redacted');
});
test('search and reads mask headers, displayed HTML and opaque identifiers', async () => {
  const source = Buffer.from(
    'From: user987654@example.org\r\nSubject: Payment $56.12\r\nMessage-ID: <private@example.org>\r\nContent-Type: text/html\r\n\r\n<p>Verification code <b>987</b>654</p>',
  );
  const item = {
    uid: 7,
    size: source.length,
    envelope: {
      subject: 'Payment $56.12',
      from: [{ address: 'user987654@example.org' }],
    },
  };
  const cfg = { host: 'imap.invalid', user: 'demo', folder: 'INBOX', privacy };
  const client = {
    options: { auth: { user: cfg.user }, host: cfg.host },
    mailboxOpen() {
      this.mailbox = { readOnly: true, uidValidity: 2, exists: 1 };
    },
    search: () => [7],
    async *fetch() {
      yield item;
    },
    fetchOne: (id, f) => (f.source ? { uid: 7, source } : item),
  };
  const search = await selectedMail(client, cfg, 'search', { limit: 10 });
  const read = await selectedMail(client, cfg, 'read', {
    id: search.messages[0].id,
  });
  assert.equal(read.id, '2:7');
  assert.match(read.text, /redacted/);
  assert.doesNotMatch(
    JSON.stringify([search, read]),
    /987|654|56\.12|private@/,
  );
});

test('short PINs, amounts without currency and split codes are masked in context', () => {
  assert.equal(maskText('PIN: 123', { hideCodes: 'redact' }), 'PIN [redacted]');
  assert.equal(
    maskText('Balance due: 24', { hideFinancial: 'redact' }),
    'Balance due [redacted]',
  );
  assert.equal(
    maskText('Code: 12.34', { hideCodes: 'redact' }),
    'Code [redacted]',
  );
});

test('redaction preserves a usable two-page body without disclosing values in alternate MIME or headers', async () => {
  const lines = [
    'From: Sender <owner@example.org>',
    'To: "OTP: 123456" <guest@example.org>',
    'Reply-To: support765432@example.org',
    'Subject: Purchase receipt',
    'Message-ID: <opaque@example.org>',
    'Content-Type: multipart/alternative; boundary=two',
    '',
    '--two',
    'Content-Type: text/plain',
    '',
    'Code: 123456',
    '--two',
    'Content-Type: text/html',
    '',
    '<p>' +
      'Sample line. '.repeat(935) +
      ' Payment USD 49.95</p><a href="https://example.org/opaque">Link</a>',
    '--two--',
    '',
  ];
  const source = Buffer.from(lines.join('\r\n'));
  const item = {
    uid: 7,
    size: source.length,
    envelope: { subject: 'Purchase receipt' },
  };
  const cfg = { host: 'imap.invalid', user: 'demo', folder: 'INBOX', privacy };
  const client = {
    options: { auth: { user: cfg.user }, host: cfg.host },
    mailboxOpen() {
      this.mailbox = { readOnly: true, uidValidity: 2, exists: 1 };
    },
    search: () => [7],
    fetchOne: (id, f) => (f.source ? { uid: 7, source } : item),
  };
  const read = (offset) =>
    selectedMail(client, cfg, 'read', { id: '2:7', offset });
  const first = await read(0);
  assert.equal(first.truncated, true);
  const last = await read(first.nextOffset);
  assert.match(last.text, /Payment \[redacted\]/);
  assert.doesNotMatch(
    JSON.stringify([first, last]),
    /opaque|49\.95|123456|765432/,
  );
  cfg.privacy = { ...privacy, hideCodes: true };
  await assert.rejects(read(0), { code: 'filtered' });
});

test('redact mode withholds the original and masks text in a forwarded message', async () => {
  const parts = bodyParts({
    text: 'See attached',
    attachments: [
      {
        filename: 'inbox.eml',
        contentType: 'message/rfc822',
        content: Buffer.from(
          'Subject: Sample\r\n\r\nYour verification code is １２３４５６. Paid $17.93',
        ),
      },
    ],
  });
  const read = await readParts(parts, { attachment: 1 }, privacy);
  assert.doesNotMatch(JSON.stringify(read), /123456|１２３４５６|17\.93/);
  assert.match(read.text, /redacted/);
  assert.equal(
    (await readParts(parts, { attachment: 1, binary: true }, privacy)).status,
    'redacted',
  );
});
