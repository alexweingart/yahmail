import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { tools } from '../lib/tools.js';
import { modeFor } from '../lib/execute.js';
import { hiddenEnvelope } from '../lib/privacy.js';
test('filters are opt-in and legacy permissions cannot write', () => {
  for (const subject of ['Your verification code', 'Bank statement']) {
    assert.equal(hiddenEnvelope({ subject }), false);
    assert.equal(
      hiddenEnvelope({ subject }, { hideCodes: true, hideFinancial: true }),
      true,
    );
  }
  for (const action of [
    'mark',
    'archive',
    'move',
    'draft',
    'send',
    'reply',
    'trash',
  ]) {
    for (const mode of ['ask', 'auto'])
      assert.equal(modeFor({ modes: { [action]: mode } }, action), 'off');
    assert.equal(modeFor({ read: true }, action), 'off');
    assert.equal(
      modeFor(
        { modes: { [action]: 'allow' }, scopes: ['mail.search'] },
        action,
      ),
      'off',
    );
  }
});
test('MCP advertises and routes every enabled mailbox action exactly once', async (t) => {
  const id = '9:4';
  const message = { to: 'self@example.org', subject: 'Test', text: 'Sample' };
  const cases = {
    search: {
      unread: false,
      since: '2026-01-01',
      before: '2026-02-01',
      cursor: '9:5',
      limit: 1,
    },
    read: { id },
    mark: { id, seen: false },
    move: { id, folder: 'Test' },
    archive: { id },
    trash: { id },
    send: message,
    draft: message,
    reply: { id, ...message },
  };
  const calls = [];
  const server = tools(
    {
      name: 'test',
      read: true,
      modes: Object.fromEntries(Object.keys(cases).map((k) => [k, 'allow'])),
    },
    { MAIL_MODE: 'att', MAIL_USER: 'user@att.net', MAIL_KEY: 'fixture' },
    async (cfg, action, args) => {
      calls.push([action, args, cfg.approvedAction]);
      return { action };
    },
    {},
  );
  const client = new Client({ name: 'test', version: '1' });
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(left);
  await client.connect(right);
  const advertised = (await client.listTools()).tools;
  assert.deepEqual(
    advertised.map((tool) => tool.name).sort(),
    Object.keys(cases)
      .map((k) => 'mail_' + k)
      .sort(),
  );
  for (const [action, args] of Object.entries(cases)) {
    const name = 'mail_' + action;
    const readOnly = ['search', 'read'].includes(action);
    const tool = advertised.find((item) => item.name === name);
    assert.equal(tool.annotations.readOnlyHint, readOnly);
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, name);
    const data = JSON.parse(result.content[0].text);
    assert.equal((readOnly ? data.untrustedEmail : data.result).action, action);
    assert.deepEqual(calls.splice(0), [
      [action, args, readOnly ? undefined : action],
    ]);
  }
});
