// Run on the owner's machine. Only the non-secret verifier goes to the host.
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
const [origin, file] = process.argv.slice(2);
if (
  !origin?.startsWith('https://') ||
  new URL(origin).origin !== origin ||
  !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(origin) ||
  !file?.endsWith('.html') ||
  resolve(file).startsWith(resolve('.') + sep)
)
  throw Error(
    'Specify your HTTPS origin and a new private .html file outside the source directory.',
  );
const token = randomBytes(32).toString('base64url');
const expiry = Date.now() + 86400000;
writeFileSync(
  file,
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action ${origin}">
<meta name="referrer" content="no-referrer"><title>Open private setup · YahMail</title>
<style>body{margin:12vh auto;max-width:460px;padding:26px;font:17px/1.55 system-ui;color:#28203b}strong{color:#5929b6}button{font:inherit;background:#5726b4;color:white;border:0;border-radius:12px;padding:12px 22px;cursor:pointer}small{display:block;margin-top:24px}</style>
<strong>✉ YahMail</strong><h1>Set up your Inbox</h1>
<p>Open this file in your regular browser profile. Continue only if you recognize your private server.</p><p><strong>${origin}</strong></p>
<form method="post" action="${origin}/api/setup"><input type="hidden" name="launch" value="${token}"><button>Continue to private setup →</button></form>
<small>Keep this file private. It can authorize one setup until ${new Date(expiry).toUTCString()}. Delete it after connecting.</small></html>`,
  { flag: 'wx', mode: 0o600 },
);
console.log(createHash('sha256').update(token).digest('hex') + '.' + expiry);
