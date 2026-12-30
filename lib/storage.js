// Vercel functions keep their existing default. Only the standalone entry
// point installs a disk adapter, before accepting the first request.
import * as blob from '@vercel/blob';
let disk;
export function useDisk(adapter) {
  if (disk || process.env.VERCEL) throw Error('Storage already configured');
  disk = adapter;
}
export const get = (...args) => (disk ?? blob).get(...args);
export const put = (...args) => (disk ?? blob).put(...args);
export const hasStorage = (env) => !!disk || !!env.BLOB_READ_WRITE_TOKEN || !!env.BLOB_STORE_ID;
