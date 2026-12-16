import test from 'node:test';
import assert from 'node:assert/strict';
import tls from 'node:tls';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';
import { mail } from '../lib/mail.js';

// A loopback-only recipient. Never contact the provider or forward mail.
for (const domain of ['att.net', 'yahoo.com'])
  test(
    domain +
      ' SMTP over TLS delivers one complete MIME message and never retries a lost acknowledgement',
    { timeout: 15000 },
    async (t) => {
      const dir = mkdtempSync(join(tmpdir(), 'yahmail-smtp-'));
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
          '/CN=smtp.invalid',
          '-addext',
          'subjectAltName=DNS:smtp.invalid',
          '-keyout',
          'key',
          '-out',
          'cert',
        ],
        { cwd: dir, stdio: 'ignore' },
      );
      const cert = readFileSync(join(dir, 'cert'));
      const deliveries = [],
        recipients = [];
      const server = tls
        .createServer(
          { cert, key: readFileSync(join(dir, 'key')) },
          (socket) => {
            socket.setEncoding('utf8');
            const send = (s) => socket.write(s + '\r\n');
            send('220 smtp.invalid ESMTP');
            let buf = '',
              data = null;
            socket.on('data', (chunk) => {
              buf += chunk;
              while (buf.includes('\r\n')) {
                const i = buf.indexOf('\r\n');
                const line = buf.slice(0, i);
                buf = buf.slice(i + 2);
                if (data !== null) {
                  if (line !== '.') {
                    data += line.replace(/^\.\./, '.') + '\r\n';
                    continue;
                  }
                  deliveries.push(data);
                  data = null;
                  if (deliveries.length === 2) {
                    socket.destroy();
                    return;
                  }
                  send('250 accepted');
                } else if (line.startsWith('EHLO '))
                  send('250-smtp.invalid\r\n250 AUTH PLAIN');
                else if (line.startsWith('AUTH PLAIN ')) send('235 accepted');
                else if (line.startsWith('MAIL FROM:')) send('250 sender');
                else if (line.startsWith('RCPT TO:')) {
                  recipients.push(line);
                  send('250 recipient');
                } else if (line === 'DATA') {
                  data = '';
                  send('354 continue');
                } else if (line === 'QUIT') socket.end('221 bye\r\n');
                else send('500 unexpected');
              }
            });
          },
        )
        .listen(0, '127.0.0.1');
      await once(server, 'listening');
      t.after(() => server.close());
      const create = nodemailer.createTransport;
      t.mock.method(nodemailer, 'createTransport', (opts) => {
        if (opts.streamTransport) return create(opts);
        assert.equal(opts.host, 'smtp.mail.' + domain);
        assert.equal(opts.secure, true);
        assert.equal(opts.port, 465);
        assert.equal(opts.tls.rejectUnauthorized, true);
        return create({
          ...opts,
          name: 'sender.invalid',
          host: '127.0.0.1',
          port: server.address().port,
          tls: { ...opts.tls, ca: cert, servername: 'smtp.invalid' },
        });
      });
      const cfg = {
        host: 'imap.mail.' + domain,
        user: 'sender@' + domain,
        password: 'synthetic',
        approvedAction: 'send',
      };
      const run = () =>
        mail(cfg, 'send', {
          to: 'demo@example.org',
          subject: 'Loopback test',
          html: '<p>Welcome</p>',
          attachments: [
            {
              filename: 'note.txt',
              contentType: 'text/plain',
              base64: Buffer.from('fixture').toString('base64'),
            },
          ],
        });
      assert.equal((await run()).accepted, true);
      const result = await simpleParser(deliveries[0]);
      assert.match(result.html, /Welcome/);
      assert.equal(result.attachments[0].content.toString(), 'fixture');
      await assert.rejects(run(), /outcome unknown/);
      assert.equal(deliveries.length, 2);
      assert.deepEqual(recipients, Array(2).fill('RCPT TO:<demo@example.org>'));
    },
  );
