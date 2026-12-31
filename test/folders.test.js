import test from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../lib/execute.js';
import { selectedMail } from '../lib/mail.js';

const env={MAIL_MODE:'att',MAIL_USER:'fixture@att.net',MAIL_KEY:'fictional',MAIL_FOLDER:'INBOX',ALL_FOLDERS:true,
  HIDE_CODES:'off',HIDE_FINANCIAL:'off'};
function fixture(names) {
  const writes=[],opens=[];
  const client={
    options:{auth:{user:env.MAIL_USER},host:'imap.mail.att.net'},
    list:async()=>names.map(path=>({path,listed:true,flags:new Set(path==='Parent'?['\\Noselect']:[])})),
    async mailboxOpen(path,{readOnly}) {
      opens.push(path);
      this.mailbox={path,readOnly,uidValidity:42n,exists:2};
    },
    async search(filter){
      if (filter.uid==='1:1') return [1];
      if(filter.uid==='2') return [2];
      return [1,2];
    },
    async *fetch(uids){
      for(const uid of uids.split(','))yield {uid:Number(uid),envelope:{subject:this.mailbox.path}};
    },
    async fetchOne(uid,fields){
      const source=Buffer.from('Subject: Example\r\n\r\nFolder '+this.mailbox.path);
      return fields.source ? {uid,source} : {uid,size:source.length,envelope:{}};
    },
    async messageFlagsAdd(uid){writes.push([this.mailbox.path,uid]);return true;}
  };
  const run=(action,args,settings=env)=>execute(settings,action,args,(cfg,a,data)=>selectedMail(client,cfg,a,data));
  return {run,writes,opens};
}

test('all-folder search, reads and writes disambiguate identical UIDs across folders',async()=>{
  const {run,writes,opens}=fixture(['Parent','Sent','INBOX','Team/資料']);
  const {messages,nextCursor}=await run('search',{});
  assert.equal(nextCursor,null);
  assert.equal(messages.length,6);
  assert.equal(new Set(messages.map(m=>m.id)).size,6);
  const id=messages.find(m=>m.folder==='Team/資料').id;
  const read=await run('read',{id});
  assert.equal(read.id,id);
  assert.equal(read.folder,'Team/資料');
  assert.match(read.text,/Team/);
  assert.equal((await run('mark',{id,seen:true})).id,id);
  assert.deepEqual(writes,[['Team/資料',2]]);
  assert(!opens.includes('Parent'));
  const limited={...env,ALL_FOLDERS:false};
  await assert.rejects(run('read',{id},limited));
  await assert.rejects(run('mark',{id,seen:true},limited));
  await assert.rejects(run('search',{folder:'Sent'},limited));
  await assert.rejects(run('read',{id:'42:2'}));
  assert.equal(writes.length,1);
  assert.deepEqual((await run('search',{folder:'Sent'})).searchedFolders,['Sent']);
});

test('folder pagination rotates, rejects changed folder sets and covers every selectable folder',async()=>{
  const names=['INBOX','Sent','Drafts','Trash','Bulk','Archive',...Array.from({length:64},(_,i)=>'F'+i)];
  const {run}=fixture(names);
  const ids=new Set();
  let cursor;
  do {
    const page=await run('search',{limit:3,cursor});
    assert(page.messages.length<=3);
    for(const row of page.messages) {
      assert(!ids.has(row.id));
      ids.add(row.id);
    }
    cursor=page.nextCursor;
  } while(cursor);
  assert.equal(ids.size,names.length*2);
  const first=await run('search',{limit:1});
  const next=await run('search',{limit:1,cursor:first.nextCursor});
  assert.notEqual(first.messages[0].folder,next.messages[0].folder);
  names.pop();
  await assert.rejects(run('search',{cursor:first.nextCursor}));
});
