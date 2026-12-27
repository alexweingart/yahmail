// One paired mailbox per deployment. Keep only timing information in private storage.
import { get, put } from './storage.js';

const minute = 60000;
export function cooldown(read = get, write = put, protocol = 'imap') {
  const path =
    protocol === 'smtp' ? 'mail/smtp-cooldown.json' : 'mail/imap-cooldown.json';
  return {
    async load() {
      const result = await read(path, { access: 'private', useCache: false });
      if (!result) return null;
      if (result.statusCode !== 200) throw Error();
      const {
        until,
        delay,
        next = 0,
      } = await new Response(result.stream).json();
      if (
        !Number.isSafeInteger(until) ||
        !Number.isSafeInteger(next) ||
        next > until + 75 * minute ||
        !Number.isSafeInteger(delay) ||
        delay < 5 * minute ||
        delay > 60 * minute
      )
        throw Error();
      return { until, delay, next, etag: result.blob?.etag };
    },
    // After a rejection, allow a single fresh IMAP sign-in every 5–15
    // minutes for one hour. A successful reservation never extends the hour.
    async reserve(previous, now) {
      if (!previous) return 0;
      if (previous.until > now) return previous.until;
      if (protocol !== 'imap' || now >= previous.until + 60 * minute) return 0;
      if (previous.next > now) return previous.next;
      if (!previous.etag) throw Error('Missing cooldown version.');
      const { until, delay } = previous;
      const spacing = Math.min(delay, 15 * minute);
      try {
        await this.save({ until, delay, next: now + spacing }, previous.etag);
      } catch {
        // Another worker won or storage is unavailable. Never race a login.
        return now + spacing;
      }
      return 0;
    },
    async save(state, ifMatch) {
      await write(path, JSON.stringify(state), {
        access: 'private',
        allowOverwrite: true,
        ...(ifMatch ? { ifMatch } : {}),
        addRandomSuffix: false,
        ttlDays: 1,
      });
    },
  };
}

export function throttled(err) {
  return [
    err.message,
    err.response,
    err.responseText,
    err.reason,
    err.serverResponseCode,
  ].some(
    (v) =>
      typeof v === 'string' &&
      /rate[ _-]?limit|too many (?:logins|sign.ins|authentication attempts)/i.test(
        v,
      ),
  );
}

export function backoff(previous, now) {
  const recent = previous && now < previous.until + 60 * minute;
  const delay = recent ? Math.min(60 * minute, previous.delay * 2) : 5 * minute;
  return { until: now + delay, delay };
}
