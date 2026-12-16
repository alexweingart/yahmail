import test from 'node:test';
import assert from 'node:assert/strict';
import tls from 'node:tls';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { tools } from '../lib/tools.js';
import handler from '../api/mcp.js';
import { digest } from '../lib/auth.js';

const message = [
  'Subject: Library hours',
  'From: team@example.invalid',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="fixture"',
  '',
  '--fixture',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Opens Saturday at 9.',
  '--fixture',
  'Content-Type: application/octet-stream',
  'Content-Disposition: attachment; filename="hidden.bin"',
  '',
  'attachment-only-marker',
  '--fixture--',
  '',
].join('\r\n');

// Scripted responses to a small IMAP conversation. The actual client performs
// authentication, command serialization, TLS verification and MIME parsing.
function mailbox(socket, transcript, large) {
  socket.setEncoding('utf8');
  const send = (line) => socket.write(line + '\r\n');
  send('* OK IMAP test ready');
  let buffer = '';
  socket.on('data', (chunk) => {
    buffer += chunk;
    while (buffer.includes('\r\n')) {
      const pos = buffer.indexOf('\r\n');
      const line = buffer.slice(0, pos);
      buffer = buffer.slice(pos + 2);
      const [tag, ...parts] = line.split(' ');
      const command = parts.join(' ');
      transcript.push(command.startsWith('LOGIN ') ? 'LOGIN' : command);
      if (command === 'LOGOUT') send('* BYE signed out');
      else if (command === 'CAPABILITY')
        send(
          '* CAPABILITY IMAP4rev1 MOVE SPECIAL-USE' +
            (large ? ' ENABLE UIDONLY ESEARCH PARTIAL MESSAGELIMIT=1000' : ''),
        );
      else if (command.startsWith('ENABLE ')) send('* ENABLED UIDONLY');
      else if (command.startsWith('STATUS '))
        send('* STATUS INBOX (MESSAGES 34048)');
      else if (command.startsWith('UID SEARCH RETURN '))
        send('* ESEARCH (TAG "' + tag + '") UID PARTIAL (-1:-100 712)');
      else if (command.startsWith('LOGIN ')) {
      } else if (command === 'LIST "" ""') {
        send('* LIST (\\Noselect) "/" ""');
      } else if (command.startsWith('LIST ')) {
        send('* LIST () "/" "INBOX"');
        send('* LIST (\\HasNoChildren) "/" "Test"');
        send('* LIST (\\Archive) "/" "Archive"');
        send('* LIST (\\Trash) "/" "Trash"');
      } else if (command.startsWith('LSUB ')) {
        send('* LSUB () "/" "INBOX"');
      } else if (command.startsWith('UID MOVE 712 ')) {
        send('* 501 EXPUNGE');
      } else if (/^(SELECT|EXAMINE) /.test(command)) {
        send('* FLAGS (\\Seen)');
        send(large ? '* 34048 EXISTS' : '* 501 EXISTS');
        send('* OK [UIDVALIDITY 47] valid');
        const mode = command.startsWith('SELECT ') ? 'READ-WRITE' : 'READ-ONLY';
        send(tag + ' OK [' + mode + '] selected');
        continue;
      } else if (command.startsWith('UID SEARCH ')) send('* SEARCH 712');
      else if (command.startsWith('UID FETCH 712 ')) {
        if (command.includes('BODY.PEEK'))
          send(
            (large ? '* 712 UIDFETCH (' : '* 501 FETCH (UID 712 ') +
              'BODY[]<0> {' +
              Buffer.byteLength(message) +
              '}\r\n' +
              message +
              ')',
          );
        else
          send(
            (large ? '* 712 UIDFETCH (' : '* 501 FETCH (UID 712 ') +
              'FLAGS () RFC822.SIZE ' +
              Buffer.byteLength(message) +
              ' ENVELOPE (NIL "Library hours" ((NIL NIL "team" "example.invalid")) NIL NIL NIL NIL NIL NIL NIL))',
          );
      } else {
        send(tag + ' BAD unexpected');
        continue;
      }
      send(tag + ' OK done');
    }
  });
}

async function startMailbox(t, host, large) {
  const dir = mkdtempSync(join(tmpdir(), 'yahmail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=mail.invalid',
      '-addext',
      'subjectAltName=DNS:mail.invalid',
      '-keyout',
      'key',
      '-out',
      'cert',
    ],
    { cwd: dir, stdio: 'ignore' },
  );
  const cert = readFileSync(join(dir, 'cert'));
  const transcript = [];
  const imap = tls
    .createServer({ cert, key: readFileSync(join(dir, 'key')) }, (socket) =>
      mailbox(socket, transcript, large),
    )
    .listen(0, '127.0.0.1');
  await once(imap, 'listening');
  t.after(() => imap.close());
  const connect = tls.connect;
  t.mock.method(tls, 'connect', (opts, cb) => {
    assert.equal(opts.host, host);
    assert.equal(opts.port, 993);
    assert.equal(opts.rejectUnauthorized, true);
    return connect(
      {
        ...opts,
        host: '127.0.0.1',
        servername: 'mail.invalid',
        port: imap.address().port,
        ca: cert,
      },
      cb,
    );
  });
  return transcript;
}

for (const mode of ['imap', 'yahoo'])
  test(
    mode +
      ' MCP to TLS IMAP uses EXAMINE and BODY.PEEK, isolates grants and lists files without disclosing bytes',
    { timeout: 15000 },
    async (t) => {
      const transcript = await startMailbox(
        t,
        mode === 'yahoo' ? 'imap.mail.yahoo.com' : 'mail.invalid',
      );
      const tokens = [
        randomBytes(32).toString('hex'),
        randomBytes(32).toString('hex'),
      ];
      Object.assign(process.env, {
        AUTH_MODE: 'keys',
        MAIL_MODE: mode,
        IMAP_HOST: 'mail.invalid',
        MAIL_FOLDER: 'INBOX',
        MAIL_USER: mode === 'yahoo' ? 'fixture@yahoo.com' : 'fixture',
        MAIL_KEY: 'dummy',
        CLIENTS: JSON.stringify(
          tokens.map((key, i) => ({
            name: 'client' + i,
            read: i === 1,
            sha256: digest(key),
            expires: new Date(Date.now() + 60000),
          })),
        ),
      });
      const http = createServer(handler).listen(0, '127.0.0.1');
      await once(http, 'listening');
      t.after(() => http.close());
      const url = new URL('http://127.0.0.1:' + http.address().port + '/mcp');
      const clients = [];
      for (const token of tokens) {
        const client = new Client({ name: 'test', version: '1' });
        await client.connect(
          new StreamableHTTPClientTransport(url, {
            requestInit: { headers: { Authorization: 'Bearer ' + token } },
          }),
        );
        t.after(() => client.close());
        clients.push(client);
      }
      const result = await clients[0].callTool({
        name: 'mail_search',
        arguments: {
          query: 'Library',
          from: 'team',
          unread: true,
          since: '2025-01-01',
          before: '2026-01-02',
        },
      });
      assert.ok(!result.isError, JSON.stringify(transcript));
      const { messages } = JSON.parse(result.content[0].text).untrustedEmail;
      assert.equal(messages[0].subject, 'Library hours');
      assert.equal(messages[0].unread, true);
      assert.equal(messages[0].from, 'team@example.invalid');
      assert.equal(messages[0].id, '47:712');
      assert.doesNotMatch(result.content[0].text, /Saturday/);
      const request = { name: 'mail_read', arguments: { id: messages[0].id } };
      const count = transcript.length;
      assert.equal((await clients[0].callTool(request)).isError, true);
      assert.equal(transcript.length, count);
      const read = await clients[1].callTool(request);
      assert.ok(!read.isError, JSON.stringify(transcript));
      assert.match(read.content[0].text, /Opens Saturday/);
      assert.doesNotMatch(read.content[0].text, /attachment-only-marker/);
      assert.match(read.content[0].text, /hidden.bin/);
      const commands = transcript.join('\n');
      assert.equal(
        transcript.filter((c) => c.startsWith('EXAMINE ')).length,
        2,
      );
      assert.match(commands, /UID SEARCH .*SUBJECT .*Library.*FROM .*team/i);
      assert.match(commands, /UID SEARCH .*UID 712/);
      assert.match(commands, /UNSEEN.*SINCE.*1-Jan-2025.*BEFORE.*2-Jan-2026/i);
      assert.equal(transcript.filter((c) => c === 'LOGOUT').length, 2);
      assert.match(commands, /BODY\.PEEK\[\]/);
      assert.doesNotMatch(
        commands,
        /^(?:UID )?(?:SELECT|STORE|MOVE|EXPUNGE|APPEND|COPY)\b/m,
      );
    },
  );

for (const [mode, domain] of [
  ['att', 'att.net'],
  ['yahoo', 'yahoo.com'],
])
  test(
    mode +
      ' MCP move, archive and trash use UID MOVE over TLS without deletion fallback',
    { timeout: 15000 },
    async (t) => {
      const transcript = await startMailbox(t, 'imap.mail.' + domain);
      const server = tools(
        {
          name: 'fixture',
          modes: { move: 'allow', archive: 'allow', trash: 'allow' },
        },
        { MAIL_MODE: mode, MAIL_USER: 'fixture@' + domain, MAIL_KEY: 'dummy' },
        undefined,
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
      for (const [action, folder] of [
        ['move', 'Test'],
        ['archive', 'Archive'],
        ['trash', 'Trash'],
      ]) {
        transcript.length = 0;
        const result = await client.callTool({
          name: 'mail_' + action,
          arguments: { id: '47:712', ...(action === 'move' ? { folder } : {}) },
        });
        assert.ok(!result.isError, JSON.stringify(transcript));
        assert.equal(JSON.parse(result.content[0].text).result.folder, folder);
        const moves = transcript.filter((c) => c.startsWith('UID MOVE '));
        assert.deepEqual(
          moves.map((c) => c.replaceAll('"', '')),
          ['UID MOVE 712 ' + folder],
        );
        assert.doesNotMatch(
          transcript.join('\n'),
          /^(?:UID )?(?:STORE|EXPUNGE|COPY)\b/m,
        );
      }
    },
  );

test(
  'large AT&T folder uses read-only UID pagination and decodes UIDFETCH',
  { timeout: 15000 },
  async (t) => {
    const { mail } = await import('../lib/mail.js');
    const host = 'imap.mail.att.net';
    const transcript = await startMailbox(t, host, true);
    const cfg = {
      host,
      user: 'owner@att.net',
      password: 'test',
      folder: 'INBOX',
      privacy: {},
    };
    const page = await mail(cfg, 'search', { limit: 100 });
    assert.equal(page.messages[0].id, '47:712');
    const result = await mail(cfg, 'read', { id: '47:712' });
    assert.match(result.text, /Saturday/);
    assert.ok(transcript.some((s) => s.includes('RETURN (PARTIAL -1:-100)')));
    assert.ok(!transcript.some((s) => s.startsWith('SELECT ')));
  },
);
