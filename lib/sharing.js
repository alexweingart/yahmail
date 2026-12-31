import {createHash,randomBytes} from 'node:crypto';
import {choices} from './connection.js';
import {writeScopes} from './paired-actions.js';
import {get} from './storage.js';

const now = () => Math.floor(Date.now()/1000);
const digest = value => createHash('sha256').update(value).digest('base64url');
const idFor = family => digest('connection:'+family);
const version = () => randomBytes(18).toString('base64url');
const supported = grant => ['chatgpt','claude'].includes(grant.name) &&
  grant.scope.split(' ').includes('mail.search') && grant.scope.split(' ').includes('mail.read');

async function revoked(family) {
  const marker = await get('oauth/revoked-'+family,{access:'private',useCache:false});
  await marker?.stream?.cancel();
  return !!marker;
}

// A family is one OAuth approval. Never identify it by app name alone.
// Tokens retain the original grant. The owner can separately share mailboxes
// with that same family until it expires or is revoked.
export function sharing(load,save) {
  async function remember(grant) {
    if (!supported(grant)) return [];
    for (let attempt=0;attempt<3;attempt++) {
      const record = await load();
      const rows = (record?.box ?? []).filter(r=>r.until>now());
      const existing = rows.find(r=>r.family===grant.family);
      if (existing && existing.until>=grant.until) return existing.extra;
      if (existing) existing.until=grant.until;
      else rows.push({
        name:grant.name, family:grant.family, scope:grant.scope, until:grant.until,
        since:grant.approvedAt ?? now(), original:grant.selected?.map(([id])=>id) ?? ['primary'],
        extra:[], version:version()
      });
      try {
        await save(rows,record);
        return existing?.extra ?? [];
      } catch (error) {
        if (attempt===2) throw error;
      }
    }
  }
  async function list(mailbox) {
    const record = await load();
    const active = (record?.box ?? []).filter(r=>r.until>now());
    const visible = await Promise.all(active.map(async row=>{
      if (await revoked(row.family)) return null;
      return {
        name:row.name, id:idFor(row.family), since:row.since, version:row.version,
        original:row.original.includes(mailbox),
        write:writeScopes.every(s=>row.scope.split(' ').includes(s)),
        key:row.extra.find(([id])=>id===mailbox)?.[1] ?? ''
      };
    }));
    return visible.filter(Boolean).sort((a,b)=>b.since-a.since);
  }
  async function update(mailbox,changes,env) {
    const record=await load();
    if (!record?.etag || !Array.isArray(changes) || !changes.length) throw Error();
    const rows=record.box;
    for (const change of changes) {
      const row=rows.find(r=>idFor(r.family)===change.id);
      if (!row || row.until<=now() || row.version!==change.version ||
          row.original.includes(mailbox) || await revoked(row.family)) throw Error();
      const key=change.key;
      if (typeof key!=='string' || (key && !Object.hasOwn(choices(env,'sharing',row.scope),key)) ||
          (key.includes('write') && !writeScopes.every(s=>row.scope.split(' ').includes(s)))) throw Error();
      row.extra=row.extra.filter(([id])=>id!==mailbox);
      if (key) row.extra.push([mailbox,key]);
      row.version=version();
    }
    await save(rows,record);
  }
  return {remember,list,update};
}

export function sharingPurpose(input) {
  return 'share:'+digest(JSON.stringify([input.mailbox,input.changes]));
}
