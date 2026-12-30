import { createHash } from 'node:crypto';

export const modes = Object.freeze({
  search: 'allow',
  read: 'allow',
  mark: 'allow',
  move: 'allow',
  archive: 'allow',
  draft: 'allow',
  send: 'allow',
  reply: 'allow',
  trash: 'allow',
});
export const writeScopes = Object.keys(modes)
  .slice(2)
  .map((a) => 'mail.' + a);

export function enabled(env) {
  return (
    env.AUTH_MODE === 'paired' &&
    ['att', 'yahoo'].includes(env.MAIL_MODE) &&
    env.MAIL_FOLDER === 'INBOX' &&
    env.PAIR_ACTIONS === 'native' &&
    !!env.PAIR_ACTION_KEY
  );
}
export function binding(env) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        env.PUBLIC_ORIGIN,
        env.MAIL_USER,
        env.MAIL_FOLDER,
        env.HIDE_CODES,
        env.HIDE_FINANCIAL,
        env.PAIR_PUBLIC_KEY,
        env.PAIR_ACTION_KEY,
        env.PAIR_ACTIONS,
        env.PAIR_SECRET,
      ]),
    )
    .digest('hex');
}
export function grantFor(id) {
  if (!/^(chatgpt|claude|local|hosted):[A-Za-z0-9_-]{32}$/.test(id)) throw Error();
  return {
    id,
    name: id.split(':')[0],
    mailboxId: 'owner',
    read: true,
    modes,
    settingsVersion: 1,
  };
}
