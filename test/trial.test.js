import test from 'node:test';
import assert from 'node:assert/strict';
import { trial } from '../scripts/trial.js';
test('private trial limits the account, folder, tools, filters and returned data', async () => {
  const calls = [];
  const result = await trial(
    'person@att.net',
    'synthetic',
    async (config, action, args) => {
      assert.equal(config.folder, 'YahMail Test');
      assert.equal(config.host, 'imap.mail.att.net');
      assert.equal(config.privacy.hideCodes, true);
      assert.equal(config.privacy.hideFinancial, true);
      assert.equal(config.approvedAction, undefined);
      calls.push(action);
      if (action === 'search') {
        assert.deepEqual(args, { limit: 1 });
        return { messages: [{ id: '7:3', subject: 'private' }] };
      }
      assert.deepEqual(args, { id: '7:3' });
      return { id: '7:3', text: 'private' };
    },
  );
  assert.deepEqual(calls, ['search', 'read']);
  assert.deepEqual(result, { search: true, read: true, revoked: true });
});
test('missing test folder never falls back to INBOX and failure details stay private', async () => {
  const calls = [];
  await assert.rejects(
    trial('person@att.net', 'synthetic', async (c) => {
      calls.push(c.folder);
      throw Error('sensitive');
    }),
    /^Error: Search unavailable$/,
  );
  assert.deepEqual(calls, ['YahMail Test']);
});
test('empty folder does not trigger reads', async () => {
  assert.equal(
    (await trial('person@att.net', 'synthetic', async () => ({ messages: [] })))
      .read,
    'no eligible message',
  );
});
