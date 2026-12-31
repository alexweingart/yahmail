import { createHash } from 'node:crypto';

// A UID and UIDVALIDITY pair is only meaningful within one folder.
const tag = value => createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0,22);
const batchSize = 64;
const perPage = 6;
const validPart = /^(?:-|x|[1-9]\d{0,9}:[1-9]\d{0,9})$/;

export async function folderMail(client, config, action, args, query, stale) {
  const entries = await client.list();
  const paths = [...new Set(entries.filter(box => box.listed && box.flags instanceof Set &&
    !box.flags.has('\\Noselect') && !box.flags.has('\\NonExistent') && box.path &&
    !/[\x00-\x1f\x7f]/.test(box.path)).map(box=>box.path))].sort();
  if (!paths.length) throw stale();
  const inbox=paths.indexOf('INBOX');
  if (inbox>0) paths.unshift(...paths.splice(inbox,1));
  const folderId = path => tag([config.host,config.user,path]);
  if (action !== 'search') {
    const [key,...parts] = args.id.split(':');
    const path = paths.find(p=>folderId(p)===key);
    if (!path || parts.length!==2) throw stale();
    const result = await query(path,{...args,id:parts.join(':')});
    if (result.id) result.id=args.id;
    if (action==='read') result.folder=path;
    return result;
  }

  const folders = args.folder ? paths.filter(p=>p===args.folder) : paths;
  if (!folders.length) throw stale();
  const signature = tag([config.host,config.user,folders,args.query,args.from,args.since,args.before,args.unread]);
  // Bound cursor size and IMAP round trips. Rotate through the group so a
  // busy Inbox cannot prevent matches in other folders from appearing.
  let start=0, index=0, states;
  if (args.cursor) {
    const [key,offset,position,progress,...extra] = args.cursor.split('.');
    if (extra.length || key!==signature || !progress || !/^\d+$/.test(offset) || !/^\d+$/.test(position))
      throw stale();
    start=Number(offset);
    index=Number(position);
    states=progress.split(',');
    if (start>=folders.length || start%batchSize || index>=states.length ||
        states.length!==Math.min(batchSize,folders.length-start) || !states.every(s=>validPart.test(s)))
      throw stale();
  }
  states ??= Array(Math.min(batchSize,folders.length-start)).fill('-');
  const messages=[], searchedFolders=[];
  const budget=Math.min(perPage,args.limit,states.filter(s=>s!=='x').length);
  for(let visited=0; visited<states.length && searchedFolders.length<budget; visited++) {
    const n=index;
    index=(index+1)%states.length;
    if(states[n]==='x') continue;
    const path=folders[start+n];
    const limit=Math.ceil((args.limit-messages.length)/(budget-searchedFolders.length));
    const page=await query(path,{...args,limit,cursor:states[n]==='-'?undefined:states[n]});
    states[n]=page.nextCursor || 'x';
    searchedFolders.push(path);
    for(const message of page.messages)
      messages.push({...message,folder:path,id:folderId(path)+':'+message.id});
  }
  messages.sort((a,b)=>(b.date??'').localeCompare(a.date??''));
  if(states.every(s=>s==='x')) {
    start+=states.length;
    index=0;
    states=Array(Math.min(batchSize,folders.length-start)).fill('-');
  }
  const nextCursor=states.length ? [signature,start,index,states.join(',')].join('.') : null;
  return {messages,searchedFolders,nextCursor};
}
