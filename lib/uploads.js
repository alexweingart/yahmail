// A receipt belongs to one paired OAuth grant. Only the encrypted bytes go to
// private storage. An upload cannot trigger mail delivery or read mailbox data.
import { get, put, hasStorage } from './storage.js';
import {
  createHmac,
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { z } from 'zod';
import { MiB, maxOutgoing, richFields } from './content.js';

const chunkSize = 3 * MiB;
const ttl = 30 * 60 * 1000;
const maxParts = 64;
const max64 = (4 * chunkSize) / 3;
const basicFile = richFields.attachments.unwrap().element;
export const uploadSchema = z.strictObject({
  base64: z
    .string()
    .min(4)
    .max(max64)
    .describe(
      'One independently base64-encoded block of at most 3 MiB. No file paths or URLs.',
    ),
});
export const stagedFiles = z
  .array(
    basicFile.extend({
      base64: basicFile.shape.base64.max(max64).optional(),
      parts: z
        .array(z.string().min(1).max(128))
        .min(1)
        .max(maxParts)
        .optional()
        .describe(
          'Ordered receipts from mail_upload instead of base64. Include sha256 of the complete file.',
        ),
      sha256: z
        .string()
        .length(64)
        .optional()
        .describe('Hex digest of the original bytes, required with parts.'),
    }),
  )
  .max(10)
  .optional()
  .describe(
    '3 MiB total directly or use mail_upload in chunks. Finished email including encoding must fit 25 MB.',
  );
function valid(ok) {
  if (!ok) throw Error('Invalid or expired file upload.');
}
export function staging(env, client, io = { get, put }, now = Date.now) {
  if (
    env.AUTH_MODE !== 'paired' ||
    !hasStorage(env) ||
    !env.PAIR_SECRET ||
    !client.id
  )
    return null;
  const key = createHmac('sha256', env.PAIR_SECRET)
    .update('yahmail:upload:v1:' + client.id)
    .digest();
  const mac = (s) =>
    createHmac('sha256', key)
      .update('receipt:' + s)
      .digest();
  const location = (id) => 'mail/uploads/' + id + '.enc';
  async function upload({ base64 }) {
    const b = Buffer.from(base64, 'base64');
    valid(b.length && b.length <= chunkSize && b.toString('base64') === base64);
    const iv = randomBytes(12),
      id = iv.toString('hex'),
      expiry = now() + ttl;
    const label = [id, b.length, expiry].join('.');
    const enc = createCipheriv('aes-256-gcm', key, iv);
    enc.setAAD(Buffer.from(label));
    const encrypted = Buffer.concat([
      enc.update(b),
      enc.final(),
      enc.getAuthTag(),
    ]);
    await io.put(location(id), encrypted, {
      access: 'private',
      ttlDays: 1,
      allowOverwrite: false,
      addRandomSuffix: false,
    });
    return {
      receipt: label + '.' + mac(label).toString('base64url'),
      bytes: b.length,
      sha256: createHash('sha256').update(b).digest('hex'),
      expires: new Date(expiry).toISOString(),
    };
  }
  function verify(receipt) {
    valid(/^[0-9a-f]{24}\.\d{1,7}\.\d{13}\.[\w-]{43}$/.test(receipt));
    const [id, size, expiry, signature] = receipt.split('.');
    const label = [id, size, expiry].join('.');
    valid(
      timingSafeEqual(mac(label), Buffer.from(signature, 'base64url')) &&
        +expiry > now(),
    );
    return { id, size: +size, label };
  }
  async function load({ id, size, label }) {
    const result = await io.get(location(id), {
      access: 'private',
      useCache: false,
    });
    valid(result?.statusCode === 200);
    const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
    valid(bytes.length === size + 16);
    const dec = createDecipheriv('aes-256-gcm', key, Buffer.from(id, 'hex'));
    dec.setAAD(Buffer.from(label));
    dec.setAuthTag(bytes.subarray(size));
    return Buffer.concat([dec.update(bytes.subarray(0, size)), dec.final()]);
  }
  async function resolve(files) {
    let direct = 0,
      total = 0,
      count = 0;
    const plans = files.map(({ parts, sha256, ...file }) => {
      if (!parts) {
        valid(file.base64 && !sha256);
        const size = Buffer.byteLength(file.base64, 'base64');
        direct += size;
        total += size;
        return { file };
      }
      valid(file.base64 === undefined && /^[0-9a-f]{64}$/i.test(sha256 || ''));
      const blocks = parts.map(verify);
      for (const block of blocks) total += block.size;
      count += blocks.length;
      return { file, blocks, sha256 };
    });
    valid(count <= maxParts && direct <= chunkSize && total <= maxOutgoing);
    const done = [];
    for (const { file, blocks, sha256 } of plans) {
      if (blocks) {
        const buffers = [];
        for (let i = 0; i < blocks.length; i += 4)
          buffers.push(
            ...(await Promise.all(blocks.slice(i, i + 4).map(load))),
          );
        const data = Buffer.concat(buffers);
        valid(
          createHash('sha256').update(data).digest('hex') ===
            sha256.toLowerCase(),
        );
        file.base64 = data.toString('base64');
      }
      done.push(file);
    }
    return done;
  }
  return { upload, resolve };
}
