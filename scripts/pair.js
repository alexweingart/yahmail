import { generateKeyPairSync, sign } from 'node:crypto';
import { createInterface } from 'node:readline';
const origin = process.argv[2];
if (!origin?.startsWith('https://') || new URL(origin).origin !== origin)
  throw Error('Specify HTTPS origin');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
console.log(
  'PAIR_PUBLIC_KEY=' +
    publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
);
console.log(
  'Enter only a request you started yourself. Closing this process discards the private key.',
);
for await (const line of createInterface({ input: process.stdin })) {
  if (line === 'exit') break;
  if (!/^(chatgpt|claude|local|hosted) [\w-]{43}$/.test(line)) continue;
  const [name, id] = line.split(' ');
  const signature = sign(
    null,
    Buffer.from([origin, name, id].join('\n')),
    privateKey,
  ).toString('base64url');
  const r = await fetch(origin + '/api/oauth/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, id, signature }),
    redirect: 'error',
  });
  console.log(name, r.status);
}
