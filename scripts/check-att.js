import { connect } from 'node:tls';
const host = 'imap.mail.att.net';
const socket = connect({
  host,
  servername: host,
  port: 993,
  minVersion: 'TLSv1.2',
  rejectUnauthorized: true,
});
const timer = setTimeout(() => socket.destroy(Error('Timeout')), 10000);
let greeting = '';
socket.on('data', (data) => {
  greeting += data.toString('ascii');
  if (greeting.includes('\n') || greeting.length > 4096) {
    if (!/^\* OK\b/i.test(greeting))
      return socket.destroy(Error('Unexpected greeting'));
    console.log(
      'Verified AT&T certificate and IMAP greeting over ' +
        socket.getProtocol() +
        '. No sign-in attempted.',
    );
    socket.destroy();
  }
});
socket.on('close', () => {
  clearTimeout(timer);
  if (!/^\* OK\b/i.test(greeting)) process.exitCode = 1;
});
socket.on('error', () => {
  process.exitCode = 1;
  console.error('AT&T IMAP unavailable');
});
