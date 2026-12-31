import test from 'node:test';
import { ImapFlow } from 'imapflow';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { tools } from '../lib/tools.js';
import { useDisk } from '../lib/storage.js';
import { addMailbox, mailbox, readBox, runtime, saveBox, summary } from '../lib/browser.js';
import { paired } from '../lib/pair.js';
import { choices, accountSelection } from '../lib/connection.js';
import { issue } from '../lib/passkey.js';
import setup from '../api/setup.js';

const hash = v => createHash('sha256').update(v).digest('base64url');
const store = new Map();
useDisk({
  async get(path) {
    const bytes=store.get(path);
    return bytes && {statusCode:200,stream:new Response(bytes).body,blob:{etag:hash(bytes)}};
  },
  async put(path,bytes,opts) {
    assert.equal(opts.access,'private');
    if (store.has(path)) assert.equal(opts.ifMatch,hash(store.get(path)));
    else assert.equal(opts.allowOverwrite,false);
    store.set(path,bytes);
  }
});
const host='sample.vercel.app', origin='https://'+host;
const record = {root:randomBytes(32).toString('hex'),vercel:true};
const config = {VERCEL_ENV:'production',VERCEL_PROJECT_PRODUCTION_URL:host,
  YAHMAIL_INSTALL_PUBLIC:randomBytes(65).toString('base64url')+'.'+hash('owner')};
store.set('private/owner-'+hash(origin+':'+config.YAHMAIL_INSTALL_PUBLIC)+'.json',JSON.stringify(record));
const env = {...config,installRoot:record.root};
const headers={host,origin,'content-type':'application/json'};
const make = email => mailbox({email,key:'fictional-credential',permissions:'per-connection'});
const first=make('a@att.net'), second=make('b@yahoo.com');
const redirect_uri='https://chatgpt.com/connector_platform_oauth_redirect';
const code_verifier=randomBytes(32).toString('hex');
const oauth = async () => {
  const live=await runtime({headers},config);
  const api=paired({...live,browserApproval:(proof,id)=>proof===id});
  const {client_id}=api.register({redirect_uris:[redirect_uri]});
  const pending=api.start({client_id,redirect_uri,response_type:'code',state:'test',
    code_challenge_method:'S256',code_challenge:hash(code_verifier)});
  const proof = selected => {
    const mailboxes=JSON.stringify(selected);
    const request=selected ? accountSelection(live,pending.id,pending.scope,mailboxes).request
      : choices(live,pending.id,pending.scope).allwrite00.request;
    return {mailboxes,request,owner:request,allowChanges:'yes'};
  };
  const grant=async selected=>{
    const code=new URL(await api.finish(pending.ticket,proof(selected))).searchParams.get('code');
    return api.token({client_id,redirect_uri,code_verifier,code,grant_type:'authorization_code'});
  };
  return {api,grant,proof,pending,client_id,live};
};
const access=(api,t)=>api.access('Bearer '+t.access_token);
const refresh=(api,client_id,t)=>api.token({client_id,grant_type:'refresh_token',refresh_token:t.refresh_token});

test('one server keeps existing grants isolated and enforces mailbox-specific MCP permissions', async t=>{
  await saveBox(env,first);
  const old=await oauth();
  const original=await old.grant();
  const updated=await addMailbox(env,second);
  const id=updated.additional[0].id;
  await assert.rejects(addMailbox(env,make('B@yahoo.com')));
  assert.equal(summary(await readBox(env)).accounts.length,2);
  assert(!JSON.stringify(summary(updated)).includes('credential'));
  const {api,grant,proof,pending,client_id,live}=await oauth();
  const previous=await access(api,await refresh(api,old.client_id,original));
  assert.equal(previous.env.MAIL_USER,first.user);
  assert.equal(previous.accounts,undefined);
  const selected=[['primary','allread10'],[id,'write01']];
  const signed=proof(selected);
  for(const bad of [[],[['primary','allwrite10'],[id,'write01']],[[id,'write01'],[id,'write01']],
      [['unknown','write00']], [['primary','read00']]]) {
    await assert.rejects(api.finish(pending.ticket,{...signed,mailboxes:JSON.stringify(bad)}));
  }
  const tokens=await grant(selected);
  const session=await access(api,await refresh(api,client_id,tokens));
  const [a,b]=session.accounts;
  assert.equal(a.env.HIDE_CODES,'block');
  assert.equal(b.env.HIDE_FINANCIAL,'block');
  assert.equal(b.env.ALL_FOLDERS,false);
  assert(!a.client.scopes.includes('mail.send'));
  assert(b.client.scopes.includes('mail.send'));
  const calls=[];
  const mock=async (cfg,action,args)=>{
    calls.push([cfg.user,action,args]);
    return action==='search'?{messages:[{id:'1:7'}],nextCursor:'1:6'}:{id:'1:7'};
  };
  const server=tools(a.client,a.env,mock,live,undefined,session.accounts);
  const client=new Client({name:'test',version:'1'});
  const [left,right]=InMemoryTransport.createLinkedPair();
  await server.connect(left);
  await client.connect(right);
  t.after(async()=>{await client.close();await server.close();});
  const list=(await client.listTools()).tools;
  assert(!JSON.stringify(list).includes('fictional-credential'));
  const call=(action,args)=>client.callTool({name:'mail_'+action,arguments:args});
  const send={to:'fixture@example.org',subject:'Fixture',text:'Test'};
  for(const args of [send,{...send,mailbox:first.user},{...send,mailbox:'third@yahoo.com'}])
    assert((await call('send',args)).isError);
  assert.equal(calls.length,0);
  const search=await call('search',{mailbox:first.user});
  const data=JSON.parse(search.content[0].text).untrustedEmail;
  assert.equal(data.mailbox,first.user);
  assert((await call('read',{mailbox:second.user,id:data.messages[0].id})).isError);
  assert((await call('search',{mailbox:second.user,cursor:data.nextCursor})).isError);
  assert((await call('trash',{mailbox:second.user,id:data.messages[0].id})).isError);
  assert.equal(calls.length,1);
  assert(!(await call('read',{mailbox:first.user,id:data.messages[0].id})).isError);
  assert.equal(calls.at(-1)[2].id,'1:7');
  assert(!(await call('send',{...send,mailbox:second.user})).isError);
  assert.deepEqual(calls.map(a=>a[0]),[first.user,first.user,second.user]);
  const only=await oauth();
  const restricted=await only.grant([[id,'read00']]);
  const subset=await access(only.api,await refresh(only.api,only.client_id,restricted));
  assert.deepEqual(subset.accounts.map(a=>a.env.MAIL_USER),[second.user]);
  assert(!subset.accounts[0].client.scopes.includes('mail.send'));
});

test('mailbox list and adding require an active session, duplicate requests stop before IMAP',async t=>{
  store.clear();
  store.set('private/owner-'+hash(origin+':'+config.YAHMAIL_INSTALL_PUBLIC)+'.json',JSON.stringify(record));
  await saveBox(env,first);
  const original=process.env;
  process.env=config;
  t.after(()=>{process.env=original;});
  const cookie='__Host-yahmail-setup='+issue(record,'browser-setup',60);
  async function call(action,auth='',email=first.user) {
    let status,body;
    await setup({method:'POST',headers:{...headers,cookie:auth},body:{action,email,key:first.key,permissions:first.permissions}},{
      setHeader(){},writeHead(value){status=value;return this;},end(value){body=JSON.parse(value);}
    });
    return {status,body};
  }
  assert.deepEqual((await call('displayEmail')).body,{});
  assert.equal((await call('add')).status,403);
  assert.equal((await call('add',cookie)).status,409);
  const imap=t.mock.method(ImapFlow.prototype,'connect',async function(){
    assert.equal(this.options.auth.user,second.user);
    assert.equal(this.options.host,'imap.mail.yahoo.com');
  });
  const open=t.mock.method(ImapFlow.prototype,'mailboxOpen',async (folder,opts)=>{
    assert.equal(folder,'INBOX');
    assert.equal(opts.readOnly,true);
  });
  t.mock.method(ImapFlow.prototype,'close',()=>{});
  const added=await call('add',cookie,second.user);
  assert.equal(added.status,200);
  assert.equal(imap.mock.callCount(),1);
  assert.equal(open.mock.callCount(),1);
  const result=await call('begin',cookie);
  assert.equal(result.body.accounts.length,2);
  assert(!JSON.stringify(result).includes(first.key));
});

test('a competing save cannot silently overwrite another addition',async()=>{
  const env={...config,installRoot:randomBytes(32).toString('hex')};
  await saveBox(env,first);
  const results=await Promise.allSettled([addMailbox(env,make('c@yahoo.com')),addMailbox(env,make('d@yahoo.com'))]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(summary(await readBox(env)).accounts.length,2);
});

test('owner shares and withdraws a mailbox on an existing token, independently per approval',async t=>{
  store.clear();
  store.set('private/owner-'+hash(origin+':'+config.YAHMAIL_INSTALL_PUBLIC)+'.json',JSON.stringify(record));
  await saveBox(env,first);
  const prior=process.env;
  process.env=config;
  t.after(()=>{process.env=prior;});
  const cookie='__Host-yahmail-setup='+issue(record,'browser-setup',60);
  const old=await oauth(), other=await oauth();
  const original=await old.grant();
  const otherToken=await other.grant();
  const before=await access(old.api,original);
  const connect=async (session,live)=>{
    const target=session.accounts?.[0] ?? session;
    const server=tools(target.client,target.env,async cfg=>({messages:[{id:'1:6',from:cfg.user}]}),live,undefined,session.accounts);
    const client=new Client({name:'test',version:'1'});
    const [a,b]=InMemoryTransport.createLinkedPair();
    await server.connect(a); await client.connect(b);
    t.after(async()=>{await client.close();await server.close();});
    return client;
  };
  const initial=await connect(before,old.live);
  const schema=async c=>(await c.listTools()).tools.map(({name,inputSchema})=>[name,inputSchema]);
  const baseline=await schema(initial);
  const updated=await addMailbox(env,second);
  const mailbox=updated.additional[0].id;
  const live=await runtime({headers},config);
  const api=paired(live);
  const call=async (action,changes,auth=cookie,box=mailbox)=>{
    let status,body;
    await setup({method:'POST',headers:{...headers,cookie:auth},body:{action,mailbox:box,changes}},{
      setHeader(){},writeHead(value){status=value;return this;},end(value){body=JSON.parse(value);}
    });
    return {status,body};
  };
  assert.equal((await call('sharing',null,'')).status,403);
  const list=async ()=>(await call('sharing')).body.connections;
  const connections=await list();
  assert.equal(connections.length,2);
  assert(connections.every(c=>!c.key));
  assert(!JSON.stringify(connections).includes('family'));
  const [chat]=connections;
  const changes=[{id:chat.id,version:chat.version,key:'read11'}];
  assert.equal((await call('share',changes,'')).status,403);
  assert.equal((await call('share',changes,cookie,'primary')).status,403);
  assert.equal((await call('share',changes)).status,200);
  assert.equal((await call('share',changes)).status,409);
  // Which connection is newest can differ at a second boundary.
  const firstSession=await access(api,original);
  const token=firstSession.accounts ? original : otherToken;
  const clientId=firstSession.accounts ? old.client_id : other.client_id;
  const session=await access(api,token);
  assert.equal((await access(api,firstSession.accounts?otherToken:original)).accounts,undefined);
  assert.equal(session.accounts[1].env.MAIL_USER,second.user);
  assert.equal(session.accounts[1].env.ALL_FOLDERS,false);
  assert.equal(session.accounts[1].env.HIDE_CODES,'block');
  assert.equal(session.accounts[1].env.HIDE_FINANCIAL,'block');
  assert(!session.accounts[1].client.scopes.includes('mail.send'));
  const after=await connect(session,live);
  assert.deepEqual(await schema(after),baseline);
  const invoke=(name,args)=>after.callTool({name,arguments:args});
  const info=JSON.parse((await invoke('mail_accounts',{})).content[0].text);
  assert.deepEqual(info.mailboxes.map(m=>m.mailbox),[first.user,second.user]);
  assert.equal(JSON.parse((await invoke('mail_search',{mailbox:second.user})).content[0].text).untrustedEmail.mailbox,second.user);
  assert((await invoke('mail_send',{mailbox:second.user,to:'nobody@example.org',subject:'test',text:'test'})).isError);
  const next=await refresh(api,clientId,token);
  assert.equal((await access(api,next)).accounts.length,2);
  const change=async key=>{
    const current=(await list()).find(c=>c.id===chat.id);
    return [{id:chat.id,version:current.version,key}];
  };
  assert.equal((await call('share',await change('allwrite00'))).status,200);
  assert((await access(api,next)).accounts[1].client.scopes.includes('mail.send'));
  assert.equal((await call('share',await change(''))).status,200);
  assert.equal((await access(api,next)).accounts,undefined);
  const stale=await change('read00');
  await api.revoke({client_id:clientId,token:next.refresh_token});
  assert.equal((await list()).length,1);
  assert.equal((await call('share',stale)).status,409);
  await assert.rejects(access(api,next));
  const onlyRead=await oauth();
  await onlyRead.grant([['primary','read00']]);
  const read=(await list()).find(c=>!c.write);
  assert.equal((await call('share',[{id:read.id,version:read.version,key:'write00'}])).status,409);
  assert.equal((await call('share',[{id:read.id,version:read.version,key:'read00'}])).status,200);
});
