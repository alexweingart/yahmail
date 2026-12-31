import { createHash } from 'node:crypto';
import { writeScopes } from './paired-actions.js';

// Each combination has its own owner challenge. Recompute from the signed
// pending ticket at finish, never trust scopes or filters from the browser.
export function choices(env, id, scope) {
  const requested = scope.split(' ');
  const read = requested.filter(s => !writeScopes.includes(s)).join(' ');
  const result = {};
  for (const access of read === scope ? ['read'] : ['write','read']) {
    for (const codes of env.HIDE_CODES === 'block' ? [1] : [0,1]) {
      for (const financial of env.HIDE_FINANCIAL === 'block' ? [1] : [0,1]) {
        const key = access + codes + financial;
        const request = createHash('sha256').update('connection-v1:' + id + ':' + key).digest('base64url');
        result[key] = {request, scope:access === 'write' ? scope : read,
          filters:{codes:!!codes,financial:!!financial}};
      }
    }
  }
  return result;
}

export function selection(env, id, scope, request) {
  const choice = Object.values(choices(env,id,scope)).find(c => c.request === request);
  if (!choice) throw Error('Invalid connection choice');
  return choice;
}
