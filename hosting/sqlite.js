import { DatabaseSync } from 'node:sqlite';
import { createHmac, randomUUID } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { mkdirSync, lstatSync } from 'node:fs';

export function openStorage(root, now = Date.now) {
  if (!root || !isAbsolute(root))
    throw Error('Use an absolute YAHMAIL_DATA directory');
  const dir = join(root, 'yahmail');
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.mode & 0o077 || info.uid !== process.getuid())
    throw Error('Expected private, owner-only storage');
  const db = new DatabaseSync(join(dir, 'state.sqlite'));
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA synchronous=FULL;
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS identity (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS objects (
      key TEXT PRIMARY KEY, value BLOB NOT NULL, version TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS expiry ON objects(expires);
  `);
  db.prepare('INSERT OR IGNORE INTO identity VALUES(1, ?)').run(randomUUID());
  const identity = db
    .prepare('SELECT value FROM identity WHERE id=1')
    .get().value;
  const find = db.prepare(
    'SELECT value, version FROM objects WHERE key=? AND expires>?',
  );
  const remove = db.prepare('DELETE FROM objects WHERE expires<=?');
  const write = db.prepare(`
    INSERT INTO objects VALUES(?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value, version=excluded.version, expires=excluded.expires
    WHERE objects.expires <= ? OR ?=1
  `);
  const update = db.prepare(
    'UPDATE objects SET value=?,version=?,expires=? WHERE key=? AND version=? AND expires>?',
  );
  const sweep = () => remove.run(now());
  sweep();
  const timer = setInterval(() => {
    try {
      sweep();
    } catch {
      console.error('YahMail storage cleanup failed');
    }
  }, 60000).unref();
  return {
    // A lost/replaced volume also invalidates all previous OAuth tokens.
    bind(secret) {
      return createHmac('sha256', secret)
        .update('yahmail:sqlite:v1:' + identity)
        .digest('hex');
    },
    healthy() {
      return (
        db.prepare('SELECT value FROM identity WHERE id=1').get()?.value ===
        identity
      );
    },
    async get(key) {
      const item = find.get(key, now());
      if (!item) return null;
      return {
        statusCode: 200,
        stream: new Response(item.value).body,
        blob: { etag: item.version },
      };
    },
    async put(key, data, { ttlDays, allowOverwrite, ifMatch, access }) {
      // The immutable browser owner's encrypted record lasts for this volume.
      const owner =
        /^owner\/[a-f0-9]{64}\.enc$/.test(key) &&
        allowOverwrite === false &&
        ifMatch === undefined;
      if (owner) ttlDays = 1;
      if (
        access !== 'private' ||
        !Number.isInteger(ttlDays) ||
        ttlDays < 1 ||
        ttlDays > 31
      )
        throw Error('Invalid storage policy');
      const time = now(),
        expires = owner ? Number.MAX_SAFE_INTEGER : time + ttlDays * 86400000;
      const value = Buffer.from(data),
        version = randomUUID();
      // One SQL statement per write, including replay and cooldown checks.
      const result =
        ifMatch !== undefined
          ? update.run(value, version, expires, key, ifMatch, time)
          : write.run(
              key,
              value,
              version,
              expires,
              time,
              allowOverwrite === true ? 1 : 0,
            );
      if (result.changes !== 1) throw Error('Storage conflict');
    },
    close() {
      clearInterval(timer);
      db.close();
    },
  };
}
