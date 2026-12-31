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
        // Keep the original request ID Inbox-only for pending approvals.
        for (const allFolders of env.HIDE_NON_INBOX === 'block' ? [false] : [false,true]) {
          const key = (allFolders ? 'all' : '') + access + codes + financial;
          const request = createHash('sha256').update('connection-v1:' + id + ':' + key).digest('base64url');
          result[key] = {request, scope:access === 'write' ? scope : read,
            filters:{codes:!!codes,financial:!!financial,allFolders}};
        }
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

// The browser sends only opaque account IDs and option keys. Each option's
// request already binds the OAuth ticket, assistant, scope and filters.
export function accountSelection(env, id, scope, serialized) {
  const selected = JSON.parse(serialized);
  if (!Array.isArray(selected) || !selected.length || serialized.length > 3200) throw Error();
  const options = choices(env,id,scope);
  const seen = new Set();
  let write = false;
  const proof = selected.map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) throw Error();
    const [account, key] = pair;
    if (seen.has(account) || !env.accounts.some(b=>b.id===account) ||
        typeof key !== 'string' || !Object.hasOwn(options,key)) throw Error();
    seen.add(account);
    if (key.includes('write')) write = true;
    return [account, options[key].request];
  });
  return {
    selected,
    request:createHash('sha256').update(JSON.stringify(proof)).digest('base64url'),
    scope:write ? scope : options[selected[0][1]].scope,
  };
}
