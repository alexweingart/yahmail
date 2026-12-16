import { randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { access } from '../lib/access.js';
import { digest } from '../lib/auth.js';
import { tools } from '../lib/tools.js';

// Deliberately no dashboard, listener, persistence, environment inheritance or remote AI.
export async function trial(user, password, runMail) {
  if (!/^[^@\s]+@att\.net$/i.test(user) || !password)
    throw Error('Invalid test account.');
  const key = randomBytes(32).toString('hex');
  const header = 'Bearer ' + key;
  const env = {
    AUTH_MODE: 'keys',
    MAIL_MODE: 'att',
    MAIL_FOLDER: 'YahMail Test',
    MAIL_USER: user,
    MAIL_KEY: password,
    HIDE_CODES: 'true',
    HIDE_FINANCIAL: 'true',
    CLIENTS: JSON.stringify([
      {
        name: 'live-check',
        read: true,
        sha256: digest(key),
        expires: new Date(Date.now() + 86400000),
      },
    ]),
  };
  const { client } = await access(header, env);
  const server = tools(client, env, runMail, env);
  const tester = new Client({ name: 'private-trial', version: '1' });
  const [left, right] = InMemoryTransport.createLinkedPair();
  let result;
  try {
    await server.connect(left);
    await tester.connect(right);
    const names = (await tester.listTools()).tools
      .map((t) => t.name)
      .sort()
      .join(',');
    if (names !== 'mail_read,mail_search') throw Error('Unexpected tool set');
    const search = await tester.callTool({
      name: 'mail_search',
      arguments: { limit: 1 },
    });
    if (search.isError) throw Error('Search unavailable');
    const { messages } = JSON.parse(search.content[0].text).untrustedEmail;
    result = { search: true, read: 'no eligible message' };
    if (messages.length) {
      const read = await tester.callTool({
        name: 'mail_read',
        arguments: { id: messages[0].id },
      });
      result.read = read.isError
        ? 'filtered or unavailable'
        : JSON.parse(read.content[0].text).untrustedEmail.id === messages[0].id;
    }
  } finally {
    env.CLIENTS = '[]';
    env.MAIL_KEY = '';
    await tester.close();
    await server.close();
    const revoked = await access(header, env).then(
      () => false,
      () => true,
    );
    if (!revoked) throw Error('Revocation failed');
  }
  return { ...result, revoked: true };
}
