import { paired } from '../lib/pair.js';
import { mailboxEnv } from './execute.js';
import { authorize } from './auth.js';
import { loadSettings } from './settings.js';

export function managed(env) {
  return Boolean(
    env.ADMIN_SECRET ||
    env.SETTINGS_FILE ||
    env.UPSTASH_REDIS_REST_URL ||
    env.UPSTASH_REDIS_REST_TOKEN,
  );
}

// Resolve the grant for every HTTP request. The assistant never selects an
// account, folder, host or filter. Missing settings must not fall back to demo.
export async function access(header, env) {
  if (env.AUTH_MODE === 'paired') return paired(env).access(header);
  if (!managed(env)) return { client: await authorize(header, env), env };
  if (!/^Bearer [^\s]{32,8192}$/i.test(header ?? '')) throw Error();
  const state = await loadSettings(env);
  if (!state) throw Error();
  const client = await authorize(header, {
    ...env,
    AUTH_MODE: env.AUTH_MODE || 'keys',
    CLIENTS: JSON.stringify(state.clients),
  });
  const box = state.mailboxes.find((b) => b.id === client.mailboxId);
  const grant = state.clients.find((g) => g.id === client.id);
  client.modes = grant.modes;
  client.settingsVersion = state.version;
  return { client, env: mailboxEnv(box) };
}
