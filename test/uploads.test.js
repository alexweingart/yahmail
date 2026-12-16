import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { staging } from '../lib/uploads.js';
import { tools } from '../lib/tools.js';
const env = {
  AUTH_MODE: 'paired',
  PAIR_SECRET: 'synthetic',
  BLOB_READ_WRITE_TOKEN: 'mock',
  PUBLIC_ORIGIN: 'https://example.org',
};
const sender = {
  name: 'claude',
  id: 'claude:' + 'x'.repeat(32),
  modes: { draft: 'allow' },
};
const hash = (data) => createHash('sha256').update(data).digest('hex');
function mockStore() {
  const storage = new Map();
  return {
    storage,
    async put(key, b, options) {
      assert.equal(options.access, 'private');
      assert.equal(options.ttlDays, 1);
      assert.equal(options.allowOverwrite, false);
      storage.set(key, b);
    },
    async get(key) {
      return { statusCode: 200, stream: storage.get(key) };
    },
  };
}
test('encrypted upload receipts are scoped, temporary and checked before assembly', async () => {
  let time = Date.now();
  const io = mockStore();
  const owner = staging(env, sender, io, () => time);
  const other = staging(env, { id: 'other' }, io);
  const receipt = async (s) =>
    (await owner.upload({ base64: Buffer.from(s).toString('base64') })).receipt;
  const first = await receipt('private sample'),
    last = await receipt(' file');
  assert.ok(![...io.storage.values()][0].includes('private sample'));
  const file = { parts: [first, last], sha256: hash('private sample file') };
  await assert.rejects(other.resolve([file]));
  await assert.rejects(owner.resolve([{ ...file, parts: [last, first] }]));
  await assert.rejects(owner.resolve([{ ...file, parts: [first] }]));
  await assert.rejects(
    owner.resolve([{ ...file, parts: [first + 'a', last] }]),
  );
  await assert.rejects(owner.resolve([{ ...file, base64: 'YWJj' }]));
  assert.equal(
    Buffer.from((await owner.resolve([file]))[0].base64, 'base64').toString(),
    'private sample file',
  );
  const buf = [...io.storage.values()][0];
  buf[0] ^= 1;
  await assert.rejects(owner.resolve([file]));
  buf[0] ^= 1;
  time += 1800000;
  await assert.rejects(owner.resolve([file]));
});
async function connect(t, grant, run) {
  const server = tools(
    grant,
    { MAIL_MODE: 'att', MAIL_USER: 'test@att.net', MAIL_KEY: 'mock' },
    run,
    env,
    mockStore(),
  );
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  return client;
}
test('only authorized writers can stage files and 18 MB round-trips over MCP without sending', async (t) => {
  let calls = 0;
  const data = Buffer.alloc(18000000, 65);
  data[0] = 1;
  const digest = hash(data);
  const run = async (cfg, action, args) => {
    assert.equal(action, 'draft');
    assert.equal(
      hash(Buffer.from(args.attachments[0].base64, 'base64')),
      digest,
    );
    calls++;
    return { action };
  };
  const reader = await connect(
    t,
    {
      ...sender,
      scopes: ['mail.read'],
      read: true,
      modes: { read: 'allow', draft: 'allow' },
    },
    run,
  );
  assert.deepEqual(
    (await reader.listTools()).tools.map((t) => t.name),
    ['mail_read'],
  );
  const client = await connect(t, sender, run);
  const upload = (await client.listTools()).tools.find(
    (tool) => tool.name === 'mail_upload',
  );
  assert.equal(upload.title, 'Stage an attachment');
  assert.equal(upload.annotations.readOnlyHint, false);
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), [
    'mail_draft',
    'mail_upload',
  ]);
  const call = async (name, args) =>
    JSON.parse(
      (await client.callTool({ name, arguments: args })).content[0].text,
    );
  const parts = [];
  for (let i = 0; i < data.length; i += 3000000) {
    const result = await call('mail_upload', {
      base64: data.subarray(i, i + 3000000).toString('base64'),
    });
    assert.equal(result.bytes, 3000000);
    parts.push(result.receipt);
  }
  assert.equal(calls, 0);
  const draft = (sha256) =>
    call('mail_draft', {
      to: 'self@example.org',
      subject: 'Test',
      text: 'Sample',
      attachments: [
        {
          filename: 'sample.bin',
          contentType: 'application/octet-stream',
          parts,
          sha256,
        },
      ],
    });
  assert.equal((await draft('0'.repeat(64))).status, 'invalid_upload');
  assert.equal(calls, 0);
  assert.equal((await draft(digest)).status, 'completed');
  assert.equal(calls, 1);
});
