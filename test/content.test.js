import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { simpleParser } from 'mailparser';
import {
  bodyParts,
  readParts,
  parseOptions,
  filtered,
  compose,
  MiB,
} from '../lib/content.js';
import { selectedMail, readSession } from '../lib/mail.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { tools } from '../lib/tools.js';
const from = 'From: a@example.org\r\nMIME-Version: 1.0\r\n';
const config = {
  host: 'imap.mail.att.net',
  user: 'x@att.net',
  password: 'test',
  folder: 'INBOX',
  privacy: { hideCodes: true },
};
function inbox(source) {
  return {
    options: { host: config.host, auth: { user: config.user } },
    usable: true,
    connect() {},
    logout() {},
    close() {},
    mailboxOpen() {
      this.mailbox = { exists: 5000, uidValidity: 391n, readOnly: true };
    },
    search() {
      return [88];
    },
    fetchOne(uid, fields) {
      return fields.source
        ? { uid, source }
        : { uid, size: source.length, envelope: {}, flags: new Set() };
    },
  };
}
const read = (raw, args = {}) =>
  selectedMail(inbox(Buffer.from(raw)), config, 'read', {
    id: '391:88',
    ...args,
  });
const alternative = (html) =>
  from +
  'Content-Type: multipart/alternative; boundary=X\r\n\r\n--X\r\nContent-Type: text/plain\r\n\r\nhttps://example.org/short\r\nUnsubscribe\r\n--X\r\nContent-Type: text/html; charset=utf-8\r\n\r\n' +
  html +
  '\r\n--X--\r\n';
test('newsletter prefers rich HTML over footer-only alternative, skips trackers and scripts', async () => {
  const r = await read(
    alternative(
      '<style>ignore</style><h1>Today &amp; tomorrow</h1><p>Details from our contributors.</p><a href="https://example.org/story">See story</a><script>secret</script><img src="https://example.org/pixel" alt="Library">',
    ),
  );
  assert.equal(r.bodySource, 'html');
  assert.match(r.text, /Today & tomorrow/);
  assert.match(r.text, /Library/);
  assert.doesNotMatch(r.text, /secret|ignore|pixel/);
  assert.equal(r.remoteImages, 1);
  assert.equal(r.unread, true);
  assert.deepEqual(r.links, ['https://example.org/story']);
});
test('quoted-printable HTML and non-UTF8 encoding', async () => {
  const r = await read(
    from +
      'Content-Type: text/html; charset=iso-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n<p>caf=E9</p>',
  );
  assert.equal(r.text, 'café');
});
test('privacy checks both alternatives even beyond first page', async () => {
  await assert.rejects(
    read(
      alternative('x'.repeat(12200) + '<br>Your verification code is 123456'),
    ),
    (e) => e.code === 'filtered',
  );
  assert.equal(
    filtered(
      bodyParts({ text: 'OTP', html: '<b>longer innocuous message</b>' }),
      config.privacy,
    ),
    true,
  );
});
test('64 MiB read budget handles a large attachment and paginates without losing body', async () => {
  const raw =
    from +
    'Content-Type: multipart/mixed; boundary=X\r\n\r\n--X\r\nContent-Type: text/plain\r\n\r\n' +
    'a'.repeat(11999) +
    '😀 hello\r\n--X\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=a.bin\r\nContent-Transfer-Encoding: base64\r\n\r\n' +
    Buffer.alloc(MiB, 49)
      .toString('base64')
      .match(/.{1,76}/g)
      .join('\r\n') +
    '\r\n--X--\r\n';
  const r = await read(raw);
  assert.equal(r.attachments[0].bytes, MiB);
  assert.equal(r.nextOffset, 11999);
  assert.equal((await read(raw, { offset: r.nextOffset })).text, '😀 hello');
  const part = await read(raw, { attachment: 1, binary: true });
  assert.equal(part.nextOffset, 49152);
  assert.equal(Buffer.from(part.base64, 'base64')[0], 49);
});
test('embedded data URI images are listed and readable, missing text is explained', async () => {
  const raw =
    from +
    'Content-Type: text/html\r\n\r\n<img src="data:image/png;base64,iVBORw0KGgo=">';
  const body = await read(raw);
  assert.equal(body.attachmentCount, 1);
  assert.match(body.notice, /No readable/);
  assert.equal(
    (await read(raw, { attachment: 1 })).image.mimeType,
    'image/png',
  );
});
test('eight simultaneous reads queue on one login, including policy denials', async () => {
  let n = 0;
  const open = () => {
    n++;
    return inbox(Buffer.from(alternative('hello security code')));
  };
  const session = readSession(open);
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, () => session(config, 'read', { id: '391:88' })),
  );
  assert.equal(n, 1);
  for (const r of results) assert.equal(r.reason.code, 'filtered');
});
test('MCP returns a policy reason for a valid withheld ID without exposing the body', async (t) => {
  const server = tools(
    { name: 'test', read: true },
    { MAIL_MODE: 'att', MAIL_USER: config.user, MAIL_KEY: 'test' },
    () => read(alternative('your security code is 543210')),
  );
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const r = await client.callTool({
    name: 'mail_read',
    arguments: { id: '391:88' },
  });
  assert.equal(JSON.parse(r.content[0].text).status, 'filtered');
  assert.doesNotMatch(JSON.stringify(r), /543210/);
});
const file = (name, content, type = 'application/octet-stream') =>
  readParts(
    { files: [{ filename: name, content, contentType: type }] },
    { attachment: 1 },
    config.privacy,
  );
test('DOCX, PPTX and XLSX readers extract local text only', async () => {
  for (const [ext, part, xml] of [
    ['docx', 'word/document.xml', '<w:p><w:t>hello</w:t></w:p>'],
    ['pptx', 'ppt/slides/slide1.xml', '<a:p><a:t>hello</a:t></a:p>'],
    ['xlsx', 'xl/worksheets/sheet1.xml', '<row><c t="s"><v>0</v></c></row>'],
  ]) {
    const data = zipSync({
      [part]: strToU8(xml),
      'xl/sharedStrings.xml': strToU8('<si><t>hello</t></si>'),
    });
    const r = await file('file.' + ext, Buffer.from(data));
    assert.equal(r.text, 'hello');
  }
});
test('PDF text extraction and privacy on decoded files', async () => {
  const stream = 'BT /F1 12 Tf 10 100 Td (Hello PDF) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let raw = '%PDF-1.4\n',
    xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (const [i, obj] of objects.entries()) {
    xref += String(raw.length).padStart(10, '0') + ' 00000 n \n';
    raw += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
  }
  raw +=
    xref +
    'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' +
    raw.length +
    '\n%%EOF';
  assert.match(
    (await file('doc.pdf', Buffer.from(raw), 'application/pdf')).text,
    /Hello PDF/,
  );
  assert.equal(
    (await file('a.csv', Buffer.from('your passcode is 1234'), 'text/csv'))
      .status,
    'filtered',
  );
});

test('sensitive file names and file contents return a clear privacy notice, even for binary reads', async () => {
  for (const [filename, text] of [
    ['verification code.txt', 'hidden'],
    ['file.txt', 'Your verification code is 123456'],
  ]) {
    const result = await readParts(
      {
        files: [
          { filename, content: Buffer.from(text), contentType: 'text/plain' },
        ],
      },
      { attachment: 1, binary: true },
      config.privacy,
    );
    assert.deepEqual(result, {
      status: 'filtered',
      notice: 'Withheld by privacy settings. Do not retry.',
    });
  }
});

test('PDFs can return page images for visual reading without an OCR provider', async () => {
  const stream = '0 0 0 rg 20 20 30 50 re f';
  const doc = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents 4 0 R >> endobj',
    '4 0 obj << /Length ' + stream.length + ' >>',
    'stream',
    stream,
    'endstream',
    'endobj',
    'trailer << /Root 1 0 R /Size 5 >>',
    '%%EOF',
  ].join('\n');
  const parts = {
    files: [{ content: Buffer.from(doc), contentType: 'application/pdf' }],
  };
  const r = await readParts(parts, { attachment: 1, pdfPage: 1 });
  assert.equal(r.image?.mimeType, 'image/jpeg');
  assert.equal(r.pages, 1);
  assert.equal(
    (await readParts(parts, { attachment: 1, pdfPage: 2 })).status,
    'page_unavailable',
  );
});
test('remote images default to counts only, with exact host opt-in and pixel exclusion', async () => {
  const parts = bodyParts({
    html: '<p>Hello</p><img src="https://images.example.org/a"><img src="https://images.example.org/pixel" width="1"><img src="https://bad.example.org/b">',
  });
  const off = await readParts(parts, {});
  assert.equal(off.remoteImages, 3);
  assert.match(off.remoteImageNotice, /not loaded/);
  assert.deepEqual(off.eligibleImages, []);
  assert.doesNotMatch(JSON.stringify(off), /images.example.org/);
  assert.equal(
    (await readParts(parts, { remoteImage: 1 })).status,
    'image_blocked',
  );
  const on = await readParts(parts, {}, { imageHosts: ['images.example.org'] });
  assert.deepEqual(on.eligibleImages, [
    { index: 1, host: 'images.example.org' },
  ]);
});
test('external images cannot be enabled for spam, even by mailbox preferences', async () => {
  const { execute } = await import('../lib/execute.js');
  for (const folder of ['Junk', 'Spam', 'Bulk Mail', 'Drafts']) {
    const e = {
      MAIL_MODE: 'att',
      MAIL_USER: config.user,
      MAIL_KEY: 'test',
      MAIL_FOLDER: folder,
      REMOTE_IMAGE_HOSTS: 'images.example.org',
    };
    await execute(e, 'read', { id: '1:1', remoteImage: 1 }, async (cfg) =>
      assert.deepEqual(cfg.privacy.imageHosts, []),
    );
  }
});
test('only public HTTPS image hosts can be selected and redirects are rejected', async () => {
  const { imageTarget, fetchPicture } = await import('../lib/images.js');
  const hosts = ['images.example.org'];
  for (const src of [
    'http://images.example.org/x',
    'https://images.example.org:444/x',
    'https://user@images.example.org/x',
    'https://other.images.example.org/x',
  ])
    assert.equal(imageTarget(src, hosts), undefined);
  const url = imageTarget('https://images.example.org/pic', hosts);
  await assert.rejects(
    fetchPicture(
      url,
      async () => [{ address: '127.0.0.1' }],
      () => assert.fail('unexpected request'),
    ),
  );
  const { EventEmitter } = await import('node:events');
  let contacted = false;
  await assert.rejects(
    fetchPicture(
      url,
      async () => [{ address: '93.184.216.34' }],
      (opts, done) => {
        contacted = true;
        assert.equal(opts.servername, hosts[0]);
        assert.equal(opts.hostname, '93.184.216.34');
        done({
          statusCode: 302,
          headers: { location: 'https://other.example.org/' },
          destroy() {},
        });
        return new EventEmitter();
      },
    ),
  );
  assert.equal(contacted, true);
});

test('nested newsletter tables preserve text, entities and inline emphasis', async () => {
  const row = '<table><tbody><tr><td>';
  const end = '</td></tr></tbody></table>';
  const r = await read(alternative(
    row.repeat(8) +
    '<p>Library &amp; garden <strong>opening hours</strong> for Saturday.</p>' +
    '<script>doNotInclude()</script>' + end.repeat(8)
  ));
  assert.equal(r.bodySource, 'html');
  assert.match(r.text, /Library & garden\s+opening hours\s+for Saturday/i);
  assert.doesNotMatch(r.text, /doNotInclude/);
  assert.equal(r.unread, true);
});
