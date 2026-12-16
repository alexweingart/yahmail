import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ImapFlow } from 'imapflow';
import { mail, readSession } from '../lib/mail.js';

const config = {
  host: 'imap.example.org',
  user: 'user',
  password: 'synthetic',
  folder: 'INBOX',
};

function mockImap(t, overrides = {}) {
  const methods = {
    connect() {
      assert.equal(this.options.port, 993);
      assert.equal(this.options.secure, true);
      assert.equal(this.options.tls.rejectUnauthorized, true);
    },
    mailboxOpen(folder, options) {
      assert.equal(folder, 'INBOX');
      assert.deepEqual(options, { readOnly: true });
      this.mailbox = { readOnly: true, exists: 701, uidValidity: 47n };
    },
    search() {
      return [712];
    },
    fetchOne() {
      assert.fail('Unexpected fetchOne');
    },
    async *fetch() {
      assert.fail('Unexpected fetch');
    },
    close() {},
    ...overrides,
  };
  return Object.fromEntries(
    Object.entries(methods).map(([name, fn]) => [
      name,
      t.mock.method(ImapFlow.prototype, name, fn),
    ]),
  );
}

test('search uses the full folder and returns latest matching UIDs first', async (t) => {
  const mocks = mockImap(t, {
    search(criteria, options) {
      assert.deepEqual(criteria, {
        subject: 'invoice',
        from: 'example.org',
      });
      assert.deepEqual(options, { uid: true });
      return [712, 702, 706];
    },
    async *fetch(range, fields, options) {
      assert.equal(range, '712,706');
      assert.equal(fields.source, undefined);
      assert.equal(options.uid, true);
      yield { uid: 706, envelope: {} };
      yield { uid: 712, envelope: {} };
    },
  });
  const { messages } = await mail(config, 'search', {
    query: 'invoice',
    from: 'example.org',
    limit: 2,
  });
  assert.deepEqual(
    messages.map((m) => m.id),
    ['47:712', '47:706'],
  );
  assert.equal(mocks.close.mock.callCount(), 1);
});

test('read uses a bounded UID fetch and truncates plain text', async (t) => {
  const source = Buffer.from(
    'Content-Type: text/plain\r\n\r\n' + 'a'.repeat(12345),
  );
  mockImap(t, {
    search(criteria) {
      assert.deepEqual(criteria, { uid: '712' });
      return [712];
    },
    fetchOne(uid, fields, options) {
      assert.equal(uid, 712);
      assert.equal(options.uid, true);
      if (!fields.source) return { uid, size: source.length, envelope: {} };
      assert.equal(fields.source.maxLength, 1048577);
      return { uid, source };
    },
  });
  const result = await mail(config, 'read', { id: '47:712' });
  assert.equal(result.text.length, 12000);
  assert.equal(result.truncated, true);
});

test('invalid and stale identifiers never reach IMAP search', async (t) => {
  const mocks = mockImap(t);
  for (const id of ['48:712', '47:*', '47:1,2', '47:4294967296'])
    await assert.rejects(mail(config, 'read', { id }), /Invalid or expired/);
  assert.equal(mocks.search.mock.callCount(), 0);
});

test('read rejects missing messages even with a valid UID', async (t) => {
  mockImap(t, {
    search() {
      return [];
    },
  });
  await assert.rejects(mail(config, 'read', { id: '47:712' }), /recent window/);
});

test('oversize mail rejected before fetching body', async (t) => {
  const mocks = mockImap(t, {
    fetchOne(uid) {
      return { uid, size: 64 * 1024 * 1024 + 1, envelope: {} };
    },
  });
  await assert.rejects(mail(config, 'read', { id: '47:712' }), /exceeds/);
  assert.equal(mocks.fetchOne.mock.callCount(), 1);
});

test('writable selection is refused', async (t) => {
  mockImap(t, {
    mailboxOpen() {
      this.mailbox = { readOnly: false, uidValidity: 47n };
    },
  });
  await assert.rejects(mail(config, 'search', { limit: 1 }), /Read-only/);
});

test('mail provider errors are sanitized and connections closed', async (t) => {
  const mocks = mockImap(t, {
    connect() {
      throw new Error('sensitive detail');
    },
  });
  await assert.rejects(
    mail(config, 'search', { limit: 1 }),
    /Mail request failed/,
  );
  assert.equal(mocks.close.mock.callCount(), 1);
});

test('metadata filters use full subjects, all sender addresses and exact domain boundaries', async (t) => {
  const privacy = {
    hideCodes: true,
    hideFinancial: true,
    blockedSenders: ['@private.example', 'Person@example.com'],
  };
  const headers = [
    { subject: 'a'.repeat(600) + ' Security code' },
    { subject: 'Monthly statement' },
    {
      from: [
        { address: 'other@example.org' },
        { address: 'PERSON@example.com' },
      ],
    },
    { sender: [{ address: 'friend@PRIVATE.example' }] },
    { from: [{ address: 'team@sub.private.example' }] },
    { from: [{ address: 'team@notprivate.example' }] },
  ];
  const from = [{ address: 'team@example.org' }];
  mockImap(t, {
    search() {
      return headers.map((_, i) => i + 1);
    },
    async *fetch() {
      for (const [index, header] of headers.entries())
        yield { uid: index + 1, envelope: { from, ...header } };
    },
  });
  const result = await mail({ ...config, privacy }, 'search', { limit: 10 });
  assert.deepEqual(
    result.messages.map((m) => m.id),
    ['47:6', '47:5'],
  );
});

test('direct read cannot bypass metadata filters and does not fetch a blocked body', async (t) => {
  const mocks = mockImap(t, {
    fetchOne(uid) {
      return { uid, size: 10, envelope: { subject: 'One-time password' } };
    },
  });
  await assert.rejects(
    mail({ ...config, privacy: { hideCodes: true } }, 'read', { id: '47:712' }),
    /unavailable/,
  );
  assert.equal(mocks.fetchOne.mock.callCount(), 1);
});

test('read checks decoded content before truncation, with independent opt-outs', async (t) => {
  let body = 'a'.repeat(12001) + ' Your sign-in code is 123456';
  mockImap(t, {
    fetchOne(uid, fields) {
      const source = Buffer.from(
        'From: team@example.org\r\nSubject: Hello\r\n\r\n' + body,
      );
      if (fields.source) return { uid, source };
      return { uid, size: source.length, envelope: { subject: 'Hello' } };
    },
  });
  const read = (privacy) =>
    mail(
      {
        ...config,
        privacy: { hideCodes: true, hideFinancial: true, ...privacy },
      },
      'read',
      { id: '47:712' },
    );
  await assert.rejects(read(), /unavailable/);
  await assert.rejects(read({ hideFinancial: false }), /unavailable/);
  assert.equal((await read({ hideCodes: false })).truncated, true);
  body = 'Your account balance is available.';
  await assert.rejects(read({ hideCodes: false }), /unavailable/);
  assert.equal((await read({ hideFinancial: false })).text, body);
});

test('direct read rejects a blocked address even if the envelope differs from the MIME headers', async (t) => {
  const privacy = { blockedSenders: ['@private.example'] };
  const source = Buffer.from(
    'From: user@private.example\r\nSubject: Hello\r\n\r\nHello',
  );
  mockImap(t, {
    fetchOne(uid, fields) {
      if (fields.source) return { uid, source };
      return {
        uid,
        size: source.length,
        envelope: { from: [{ address: 'user@example.org' }] },
      };
    },
  });
  await assert.rejects(
    mail({ ...config, privacy }, 'read', { id: '47:712' }),
    /unavailable/,
  );
});

test('unread filters and dates search across the folder, paging past hidden matches', async (t) => {
  const calls = [];
  mockImap(t, {
    search(filter) {
      calls.push(filter);
      return filter.uid ? [2] : [3, 2, 1];
    },
    async *fetch(range, fields) {
      assert.equal(fields.flags, true);
      for (const uid of range.split(',').map(Number))
        yield {
          uid,
          flags: new Set(),
          envelope: { subject: uid === 3 ? 'Verification code' : 'OK' },
        };
    },
  });
  const args = {
    limit: 1,
    unread: true,
    since: '2020-01-01',
    before: '2021-01-01',
  };
  const page = await mail(
    { ...config, privacy: { hideCodes: true } },
    'search',
    args,
  );
  assert.equal(page.messages[0].unread, true);
  assert.equal(page.messages[0].id, '47:2');
  assert.equal(page.nextCursor, '47:2');
  assert.deepEqual(calls[0], {
    seen: false,
    since: new Date(args.since),
    before: new Date(args.before),
  });
  await mail(config, 'search', { ...args, cursor: page.nextCursor });
  assert.equal(calls[1].uid, '1:1');
  await assert.rejects(
    mail(config, 'search', { ...args, cursor: '45:2' }),
    /expired/,
  );
});
test('old reads are not limited by the write window and report Seen', async (t) => {
  const source = Buffer.from('Subject: Old\r\n\r\nOld text');
  mockImap(t, {
    search(q) {
      assert.deepEqual(q, { uid: '1' });
      return [1];
    },
    fetchOne(uid, f) {
      return f.source
        ? { uid, source }
        : {
            uid,
            flags: new Set(['\\Seen']),
            size: source.length,
            envelope: {},
          };
    },
  });
  assert.equal((await mail(config, 'read', { id: '47:1' })).unread, false);
});

test('a large mailbox pages back by stable UID, not offsets from incoming mail', async (t) => {
  const filters = [];
  mockImap(t, {
    mailboxOpen() {
      this.mailbox = { readOnly: true, exists: 20010, uidValidity: 47n };
    },
    search(q) {
      filters.push(q);
      return q.uid ? [20008, 20007] : [20010, 20009];
    },
    fetchOne(id) {
      return { seq: id, uid: id };
    },
    async *fetch(range) {
      for (const n of range.split(','))
        yield { uid: +n, envelope: {}, flags: new Set() };
    },
  });
  const first = await mail(config, 'search', { limit: 1 });
  assert.equal(first.nextCursor, '47:20010');
  await mail(config, 'search', { limit: 1, cursor: first.nextCursor });
  assert.deepEqual(filters, [
    { seq: '10011:20010' },
    { seq: '10010:20009', uid: '1:20009' },
  ]);
});

test('paired session serializes reads, isolates credentials, expires and refuses writes', async () => {
  let opened = 0,
    closed = 0,
    pending = 0;
  const session = readSession(
    (cfg) => ({
      options: { host: cfg.host, auth: { user: cfg.user } },
      usable: true,
      async connect() {
        opened++;
      },
      async mailboxOpen(folder, options) {
        assert.equal(options.readOnly, true);
        assert.equal(pending++, 0);
        await new Promise((resolve) => setImmediate(resolve));
        pending--;
        this.mailbox = {
          path: folder,
          exists: 0,
          uidValidity: 1,
          readOnly: true,
        };
      },
      async logout() {
        closed++;
      },
      close() {},
    }),
    30,
  );
  const search = (c) => session(c, 'search', { limit: 1 });
  await Promise.all([search(config), search(config)]);
  assert.equal(opened, 1);
  await assert.rejects(session(config, 'send', {}), /Read-only/);
  await search({ ...config, password: 'different' });
  assert.equal(opened, 2);
  assert.equal(closed, 1);
  await new Promise((resolve) => setTimeout(resolve, 55));
  assert.equal(closed, 2);
});
test('authentication denial applies a cooldown without retrying credentials', async () => {
  let count = 0;
  const session = readSession(() => ({
    connect() {
      count++;
      throw Object.assign(Error('sensitive'), { authenticationFailed: true });
    },
    close() {},
  }));
  await assert.rejects(
    session(config, 'search', { limit: 1 }),
    /connection unavailable/,
  );
  await assert.rejects(session(config, 'search', { limit: 1 }), /busy/);
  assert.equal(count, 1);
});

test('a fully filtered page still leads to older visible mail', async (t) => {
  mockImap(t, {
    search(criteria) {
      if (criteria.uid) {
        assert.equal(criteria.uid, '1:1');
        return [1];
      }
      return Array.from({ length: 101 }, (_, i) => i + 1);
    },
    async *fetch(range) {
      for (const uid of range.split(',').map(Number)) {
        const subject = uid === 1 ? 'Visible' : 'Your verification code';
        yield { uid, envelope: { subject } };
      }
    },
  });
  const cfg = { ...config, privacy: { hideCodes: true } };
  const first = await mail(cfg, 'search', { limit: 25 });
  assert.deepEqual(first, { messages: [], nextCursor: '47:2' });
  const next = await mail(cfg, 'search', {
    cursor: first.nextCursor,
    limit: 25,
  });
  assert.deepEqual(
    next.messages.map((m) => m.subject),
    ['Visible'],
  );
  assert.equal(next.messages[0].unread, null);
  assert.equal(next.nextCursor, null);
});

import { backoff, cooldown } from '../lib/cooldown.js';
test('paired instances share only timing after explicit rate limits and never replay calls', async () => {
  let saved,
    attempts = 0;
  const shared = cooldown(
    async () =>
      saved ? { statusCode: 200, stream: new Response(saved).body } : null,
    async (_, data) => {
      saved = data;
    },
  );
  const worker = () =>
    readSession(
      () => ({
        connect() {
          attempts++;
          throw Object.assign(Error('private'), {
            response: 'NO [RATE LIMIT] private',
          });
        },
        close() {},
      }),
      60000,
      shared,
    );
  await assert.rejects(
    worker()(config, 'search', { limit: 1 }),
    (e) => e.code === 'busy' && e.retryAfterSeconds > 295,
  );
  assert.deepEqual(Object.keys(JSON.parse(saved)).sort(), ['delay', 'until']);
  await assert.rejects(worker()(config, 'search', { limit: 1 }), /busy/);
  assert.equal(attempts, 1);
  let state = await shared.load();
  for (const minutes of [5, 10, 20, 40, 60, 60]) {
    assert.equal(state.delay, minutes * 60000);
    state = backoff(state, state.until + 1);
  }
  assert.equal(backoff(state, state.until + 3600001).delay, 300000);
});

test('mail_read preserves supplied message fields and omits authentication headers', async (t) => {
  const source = Buffer.from(
    [
      'From: Alice <alice@example.org>',
      'Sender: agent@example.org',
      'Reply-To: reply@example.org',
      'To: Bob <bob@example.org>, charlie@example.org',
      'Cc: cc@example.org',
      'Bcc: bcc@example.org',
      'Date: Mon, 14 Dec 2026 10:00:00 +0000',
      'Subject: ' + 'x'.repeat(510),
      'Message-ID: <a@example.org>',
      'In-Reply-To: <b@example.org>',
      'References: <b@example.org> <c@example.org>',
      'Authentication-Results: hidden-marker',
      'Content-Type: text/plain',
      '',
      'Hi',
    ].join('\r\n'),
  );
  mockImap(t, {
    fetchOne(uid, fields) {
      return fields.source
        ? { uid, source }
        : {
            uid,
            size: source.length,
            envelope: {},
            flags: new Set(['\\Flagged']),
            internalDate: new Date(0),
          };
    },
  });
  const m = await mail(config, 'read', { id: '47:712' });
  assert.equal(m.fromAddresses[0].name, 'Alice');
  assert.equal(m.sender[0].address, 'agent@example.org');
  assert.equal(m.to.length, 2);
  assert.equal(m.cc[0].address, 'cc@example.org');
  assert.equal(m.bcc[0].address, 'bcc@example.org');
  assert.equal(m.replyTo[0].address, 'reply@example.org');
  assert.equal(m.messageId, '<a@example.org>');
  assert.equal(m.inReplyTo, '<b@example.org>');
  assert.equal(m.references.length, 2);
  assert.equal(m.subject.length, 510);
  assert.equal(m.receivedAt, new Date(0).toISOString());
  assert.equal(m.date, '2026-12-14T10:00:00.000Z');
  assert.equal(m.unread, true);
  assert.deepEqual(m.flags, ['\\Flagged']);
  assert.doesNotMatch(JSON.stringify(m), /hidden-marker/);
});

test('short reads need a matching whole-message fetch before any content is exposed', async (t) => {
  const source = Buffer.from('From: a@example.org\r\n\r\nHello');
  let complete = source;
  mockImap(t, {
    fetchOne(uid, fields) {
      if (!fields.source) return { uid, size: source.length + 3, envelope: {} };
      return { uid, source: fields.source === true ? complete : source };
    },
  });
  const read = () => mail(config, 'read', { id: '47:712' });
  assert.equal((await read()).text, 'Hello');
  complete = Buffer.from('unexpected');
  await assert.rejects(read(), (e) => e.code === 'incomplete');
});

test('optional private fields remain withheld without hiding a readable body or inventing BCC', async (t) => {
  const source = Buffer.from(
    'From: a@example.org\r\nTo: Verification code <x@example.org>\r\nMessage-ID: <1234567890123456@example.org>\r\n\r\nHi',
  );
  mockImap(t, {
    fetchOne(uid, fields) {
      return fields.source
        ? { uid, source }
        : { uid, size: source.length, envelope: {} };
    },
  });
  const result = await mail(
    { ...config, privacy: { hideFinancial: true, hideCodes: true } },
    'read',
    { id: '47:712' },
  );
  assert.equal(result.text, 'Hi');
  assert.deepEqual(result.bcc, []);
  assert.deepEqual(result.withheldFields, ['to', 'messageId']);
  assert.doesNotMatch(JSON.stringify(result), /1234567890123456|x@example.org/);
});

test('only one worker reserves a fresh IMAP sign-in after a cooldown', async () => {
  const now = Date.now();
  let value = { until: now - 1000, delay: 300000 },
    version = 1;
  const store = cooldown(
    async () => ({
      statusCode: 200,
      blob: { etag: String(version) },
      stream: new Response(JSON.stringify(value)).body,
    }),
    async (_, data, options) => {
      if (options.ifMatch !== String(version)) throw Error('stale');
      value = JSON.parse(data);
      version++;
    },
  );
  const state = await store.load();
  const outcomes = await Promise.all([
    store.reserve(state, now),
    store.reserve(state, now),
  ]);
  assert.deepEqual(
    outcomes.sort((a, b) => a - b),
    [0, now + 300000],
  );
  assert.equal(
    await store.reserve(await store.load(), now + 299999),
    now + 300000,
  );
  assert.equal(await store.reserve(await store.load(), now + 300000), 0);
  assert.equal(await store.reserve(await store.load(), now + 3600000), 0);
  assert.equal(version, 3);
  assert.deepEqual(Object.keys(value).sort(), ['delay', 'next', 'until']);
});

test('paired read bursts stay on one connection past two minutes, respecting idle and lifetime limits', async (t) => {
  let time = Date.now(),
    opens = 0;
  t.mock.method(Date, 'now', () => time);
  const session = readSession((cfg) => ({
    options: { host: cfg.host, auth: { user: cfg.user } },
    usable: true,
    connect() {
      opens++;
    },
    mailboxOpen() {
      this.mailbox = {
        path: cfg.folder,
        exists: 0,
        uidValidity: 1,
        readOnly: true,
      };
    },
    logout() {},
    close() {},
  }));
  const search = () => session(config, 'search', { limit: 100 });
  for (let i = 0; i < 5; i++) {
    await search();
    time += 3 * 60000;
  }
  assert.equal(opens, 1);
  await search();
  assert.equal(opens, 2);
  time += 5 * 60000;
  await search();
  assert.equal(opens, 3);
});

test('repeated throttling increases fresh login spacing to 15 minutes without extending the recovery window', async () => {
  const now = Date.now();
  for (const minutes of [5, 10, 20, 40, 60]) {
    let next;
    const store = cooldown(undefined, async (_, data) => {
      next = JSON.parse(data).next;
    });
    const previous = {
      until: now - 5000,
      delay: minutes * 60000,
      etag: 'test',
    };
    assert.equal(await store.reserve(previous, now), 0);
    assert.equal(next - now, Math.min(minutes, 15) * 60000);
    assert.equal(await store.reserve({ ...previous, next }, now + 5), next);
    assert.equal(await store.reserve(previous, now + 3600000), 0);
  }
});

test('UID-only pages keep filters, expand descending results and bound sparse gaps', async () => {
  const { searchLargeFolder } = await import('../lib/large-folder.js');
  const calls = [];
  const client = {
    mailbox: { uidNext: 40001 },
    capabilities: new Map([
      ['MESSAGELIMIT=1000', true],
      ['PARTIAL', true],
      ['ESEARCH', true],
    ]),
    search(query, opts) {
      calls.push([query, opts]);
      return { partial: { messages: '12000:11901' } };
    },
  };
  const first = await searchLargeFolder(client, { seen: false }, 20000);
  assert.equal(first.matches.length, 100);
  assert.equal(first.more, true);
  assert.deepEqual(calls[0][0], { seen: false, uid: '1:20000' });
  client.search = () => ({ partial: { messages: '1:4294967295' } });
  await assert.rejects(searchLargeFolder(client, {}, 20000));
  client.capabilities.delete('ESEARCH');
  client.search = (q) => {
    assert.deepEqual(q, { uid: '10901:11900' });
    return [];
  };
  assert.deepEqual(await searchLargeFolder(client, {}, 11900), {
    matches: [],
    boundary: 10901,
  });
});
