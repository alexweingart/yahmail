import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { useDisk } from '../lib/storage.js';
import { browserOrigin, mailbox, readBox, saveBox, runtime } from '../lib/browser.js';
import oauth from '../api/oauth.js';
import setup from '../api/setup.js';
import { paired } from '../lib/pair.js';

const host = 'unit-test.vercel.app', origin = 'https://' + host;
const owner = randomBytes(32).toString('hex');
const env = {VERCEL_ENV:'production',VERCEL_PROJECT_PRODUCTION_URL:host,YAHMAIL_OWNER_KEY:owner};
const data = new Map();
useDisk({
  put: async (path,body,opts) => {
    assert.equal(opts.access,'private');
    assert.equal(opts.allowOverwrite,false);
    if (data.has(path)) throw Error('duplicate');
    data.set(path,Buffer.from(body));
  },
  get: async path => data.has(path) ? {statusCode:200,stream:new Response(data.get(path)).body} : null,
});
const headers = {host,origin,'content-type':'application/json'};
async function call(handler,url,body,h={}) {
  const result = {headers:{}};
  await handler({method:body?'POST':'GET',body,url,headers:{...headers,...h}},{
    setHeader(k,v){ result.headers[k]=v; },
    writeHead(code,values){ result.code=code; Object.assign(result.headers,values);return this; },
    end(value){result.body=value;},
  });
  return result;
}
test('only production and the exact owner can configure an empty store',async t=>{
  const original = process.env;
  process.env = {...env};
  t.after(()=>{process.env=original;});
  assert.equal(browserOrigin(env),origin);
  for(const bad of [{VERCEL_ENV:'preview'},{YAHMAIL_OWNER_KEY:'guess'},{AUTH_MODE:'paired'}])
    assert.throws(()=>browserOrigin({...env,...bad}));
  assert.equal((await call(setup,'/api/setup',{owner:'bad'})).code,401);
  assert.equal((await call(setup,'/api/setup',{owner},{origin:'https://elsewhere.test'})).code,403);
  assert.equal((await call(setup,'/api/setup',{owner,action:'check'})).body,'{"ready":false}');
  assert.throws(()=>mailbox({email:'a@unknown.example',key:'test-only'}));
  assert.equal(data.size,0);
});
test('one encrypted mailbox, read-only consent tied to this request, token exchange and revocation', async t=>{
  const original = process.env;
  process.env = {...env};
  t.after(()=>{process.env=original;});
  const box = mailbox({email:'fixture@att.net',key:'test-only-credential'});
  await saveBox(env,box);
  await assert.rejects(saveBox(env,box));
  assert.deepEqual(await readBox(env),box);
  assert.equal([...data.values()][0].includes(box.key),false);
  const status = await call(setup,'/api/setup',{action:'check',owner});
  assert.equal(JSON.parse(status.body).email,box.user);
  assert.ok(!status.body.includes(box.key));
  assert.equal(await readBox({...env,YAHMAIL_OWNER_KEY:randomBytes(32).toString('hex')}),null);
  await assert.rejects(runtime({headers:{host:'other.vercel.app'}},env));
  const api = paired(await runtime({headers},env));
  assert.deepEqual(api.discovery.scopes_supported,['mail.search','mail.read','offline_access']);
  const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const {client_id} = api.register({redirect_uris:[redirect_uri]});
  const code_verifier=randomBytes(32).toString('base64url');
  const auth = '/api/oauth/authorize?' + new URLSearchParams({client_id,redirect_uri,
    response_type:'code',state:'fixture',code_challenge_method:'S256',
    code_challenge:createHash('sha256').update(code_verifier).digest('base64url')});
  const page = await call(oauth,auth);
  assert.equal(page.code,200);
  assert.doesNotMatch(page.body,/terminal|Allow mailbox actions/);
  assert.ok(!page.body.includes(box.user) && !page.body.includes(owner));
  const request = page.body.match(/name="request" value="([^"]+)"/)[1];
  const cookie = page.headers['Set-Cookie'][0].split(';')[0];
  const finish = (form,h={}) => call(oauth,'/api/oauth/finish',new URLSearchParams(form).toString(),
    {cookie,'content-type':'application/x-www-form-urlencoded',...h});
  assert.equal((await finish({owner:'wrong',request})).code,403);
  assert.equal((await finish({owner,request:'wrong'})).code,403);
  assert.equal((await finish({owner,request},{origin:'https://other.test'})).code,403);
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+601000);
  assert.equal((await finish({owner,request})).code,403);
  Date.now.mock.restore();
  const approved=await finish({owner,request});
  assert.equal(approved.code,303);
  assert.equal((await finish({owner,request})).code,403);
  const url=new URL(approved.headers.Location);
  assert.equal(url.origin+url.pathname,redirect_uri);
  const tokens=await api.token({client_id,code_verifier,redirect_uri,grant_type:'authorization_code',code:url.searchParams.get('code')});
  const header='Bearer '+tokens.access_token;
  assert.equal((await api.access(header)).env.MAIL_USER,box.user);
  await api.revoke({client_id,token:tokens.refresh_token});
  await assert.rejects(api.access(header));
});

test('new one-click setup requires explicit action consent and preserves per-client scopes', async t=>{
 const original=process.env;
 const owner=randomBytes(32).toString('hex');
 const config={...env,YAHMAIL_OWNER_KEY:owner};
 process.env=config;
 t.after(()=>{process.env=original});
 const account={email:'owner@att.net',key:'test-only-credential'};
 assert.throws(()=>mailbox({...account,preferences:{access:'write',codes:false,financial:false,consent:false}}));
 const box=mailbox({...account,preferences:{access:'write',codes:false,financial:true,consent:true}});
 await saveBox(config,box);
 const live=await runtime({headers},config);
 assert.equal(live.HIDE_CODES,'off');
 assert.equal(live.HIDE_FINANCIAL,'block');
 const api=paired(live);
 assert(api.discovery.scopes_supported.includes('mail.send'));
 for (const [redirect_uri,limited] of [['http://127.0.0.1:48765/callback',false],['https://chatgpt.com/connector_platform_oauth_redirect',true]]){
 const {client_id}=api.register({redirect_uris:[redirect_uri]});
 const code_verifier=randomBytes(32).toString('base64url');
 const query=new URLSearchParams({client_id,redirect_uri,response_type:'code',state:'check',code_challenge_method:'S256',
 code_challenge:createHash('sha256').update(code_verifier).digest('base64url'),...(limited?{scope:'mail.search mail.read offline_access'}:{})});
 const page=await call(oauth,'/api/oauth/authorize?'+query);
 assert.equal(page.code,200);
 assert(!page.body.includes('pairing terminal'));
 assert.doesNotMatch(page.body, /type="checkbox"/);
 assert.match(page.body, /<button [^>]*name="allowChanges" value="yes">Allow read and write/);
 if(limited)assert.doesNotMatch(page.body.split('<details>')[0], /allowChanges/);
 const ids=[...page.body.matchAll(/name="request" value="([^"]+)"/g)].map(x=>x[1]);
 assert.equal(ids.length,limited?2:1);
 const cookie=page.headers['Set-Cookie'].map(c=>c.split(';')[0]).join('; ');
 const finish=(proof,extra=false)=>call(oauth,'/api/oauth/finish'+(extra?'?access=actions':''),new URLSearchParams(proof).toString(),{cookie,'content-type':'application/x-www-form-urlencoded'});
 if(limited)assert.equal((await finish({owner,request:ids[0],allowChanges:'yes'},true)).code,403);
 else{
 assert(page.body.includes(redirect_uri));
 assert(page.headers['Content-Security-Policy'].includes(redirect_uri));
 assert.equal((await finish({owner,request:ids[0]})).code,403);
 }
 const ok=await finish({owner,request:ids[0],...(limited?{}:{allowChanges:'yes'})});
 assert.equal(ok.code,303);
 const code=new URL(ok.headers.Location).searchParams.get('code');
 const tokens=await api.token({client_id,code_verifier,redirect_uri,grant_type:'authorization_code',code});
 const session=await api.access('Bearer '+tokens.access_token);
 assert.equal(session.client.scopes.includes('mail.send'),!limited);
 assert.equal(!!session.client.modes,!limited);
 }
});
test('read-only selection with both filters off remains read-only', async()=>{
 const config={...env,YAHMAIL_OWNER_KEY:randomBytes(32).toString('hex')};
 await saveBox(config,mailbox({email:'fixture@att.net',key:'test-only-key',preferences:{access:'read',codes:false,financial:false,consent:true}}));
 const live=await runtime({headers},config);
 assert.equal(live.HIDE_FINANCIAL,'off');
 assert.equal(live.HIDE_CODES,'off');
 assert(!paired(live).discovery.scopes_supported.includes('mail.send'));
});

test('consent describes only the requested permissions', async () => {
  const { permissionRows } = await import('../lib/pairing-page.js');
  const limited = permissionRows('mail.search mail.mark offline_access');
  assert.match(limited, /Search message headers/);
  assert.match(limited, /Mark as read or unread/);
  assert.doesNotMatch(limited, /Read message bodies|Send mail|Move to Trash|Save drafts|Reply|Archive/);
  const write = permissionRows('mail.read mail.draft mail.send mail.reply mail.move mail.archive mail.trash');
  for (const text of ['Read message bodies', 'Save drafts', 'Send mail', 'Reply', 'Move · Archive · Move to Trash'])
    assert.ok(write.includes(text));
  assert.doesNotMatch(write, /Search message headers|Mark as read/);
});

test('two assistants keep independent choices through refresh and cannot swap approvals', async () => {
 const config = {...env,YAHMAIL_OWNER_KEY:randomBytes(32).toString('hex')};
 await saveBox(config,mailbox({email:'sample@att.net',key:'test-only-key',permissions:'per-connection'}));
 const live = await runtime({headers},config);
 const {choices} = await import('../lib/connection.js');
 const {modeFor} = await import('../lib/execute.js');
 const api = paired({...live,browserApproval:(proof,id)=>proof === id});
 const code_verifier = randomBytes(32).toString('base64url');
 function start(redirect_uri,scope) {
   const {client_id} = api.register({redirect_uris:[redirect_uri]});
   const pending = api.start({client_id,redirect_uri,scope,state:'fixture',response_type:'code',
     code_challenge_method:'S256',code_challenge:createHash('sha256').update(code_verifier).digest('base64url')});
   return {client_id,redirect_uri,...pending,options:choices(live,pending.id,pending.scope)};
 }
 const chat = start('https://chatgpt.com/connector_platform_oauth_redirect');
 const claude = start('https://claude.ai/api/mcp/auth_callback');
 const restricted = start(chat.redirect_uri,'mail.search offline_access');
 assert(!restricted.options.write00);
 assert.equal(restricted.options.read00.scope,'mail.search offline_access');
 assert.equal(Object.keys(chat.options).length,16);
 const request = chat.options.read10.request;
 for (const proof of [
   {request,owner:chat.options.read00.request},
   {request,owner:chat.options.allread10.request},
   {request,owner:claude.options.read10.request},
   {request:chat.options.write10.request,owner:request,allowChanges:'yes'},
   {request:chat.options.write10.request,owner:chat.options.write10.request},
   {request:chat.id,owner:chat.id,allowChanges:'yes'},
 ]) await assert.rejects(api.finish(chat.ticket,proof));
 async function connect({ticket,options,client_id,redirect_uri},key) {
   const {request} = options[key];
   const proof = {owner:request,request,allowChanges:'yes'};
   const code = new URL(await api.finish(ticket,proof)).searchParams.get('code');
   await assert.rejects(api.finish(ticket,proof));
   const t = await api.token({client_id,redirect_uri,code_verifier,code,grant_type:'authorization_code'});
   const refresh = await api.token({client_id,refresh_token:t.refresh_token,grant_type:'refresh_token'});
   assert.equal(refresh.scope,t.scope);
   return api.access('Bearer '+refresh.access_token);
 }
 const [a,b] = await Promise.all([connect(chat,'read10'),connect(claude,'allwrite01')]);
 assert.equal(a.env.ALL_FOLDERS,false);assert.equal(b.env.ALL_FOLDERS,true);
 assert.equal(modeFor(a.client,'send'),'off');
 assert.equal(modeFor(b.client,'send'),'allow');
 assert.deepEqual([a.env.HIDE_CODES,a.env.HIDE_FINANCIAL],['block','off']);
 assert.deepEqual([b.env.HIDE_CODES,b.env.HIDE_FINANCIAL],['off','block']);
});

test('only new per-connection approvals renew for 30 days after each refresh', async t => {
  const config = {...env,YAHMAIL_OWNER_KEY:randomBytes(32).toString('hex')};
  await saveBox(config,mailbox({email:'sample@att.net',key:'test-only-key',permissions:'per-connection'}));
  const live = await runtime({headers},config);
  const {choices} = await import('../lib/connection.js');
  const start = Date.now();
  let day = 0;
  t.mock.method(Date,'now',()=>start + day * 86400000);
  const redirect_uri = 'https://claude.ai/api/mcp/auth_callback';
  async function connect(connectionChoices) {
    const api = paired({...live,connectionChoices,browserApproval:(proof,id)=>proof === id});
    const {client_id} = api.register({redirect_uris:[redirect_uri]});
    const code_verifier = randomBytes(32).toString('base64url');
    const params = {client_id,redirect_uri,state:'fixture',response_type:'code',
      code_challenge_method:'S256',code_challenge:createHash('sha256').update(code_verifier).digest('base64url')};
    const pending = api.start(params);
    const request = connectionChoices ? choices(live,pending.id,pending.scope).read10.request : pending.id;
    const code = new URL(await api.finish(pending.ticket,{owner:request,request,allowChanges:'yes'})).searchParams.get('code');
    const tokens = await api.token({client_id,redirect_uri,code_verifier,code,grant_type:'authorization_code'});
    return {api,params,tokens,refresh:({refresh_token})=>api.token({client_id,refresh_token,grant_type:'refresh_token'})};
  }
  const fixed = await connect(false);
  const rolling = await connect(true);
  const idle = await connect(true);
  day = 29;
  const old = await fixed.refresh(fixed.tokens);
  let current = await rolling.refresh(rolling.tokens);
  await assert.rejects(rolling.refresh(rolling.tokens));
  const inactive = await idle.refresh(idle.tokens);
  day = 30;
  await assert.rejects(fixed.refresh(old));
  day = 45;
  current = await rolling.refresh(current);
  day = 59;
  await assert.rejects(idle.refresh(inactive));
  for (day = 70; day <= 395; day += 25) current = await rolling.refresh(current);
  assert.throws(()=>rolling.api.start(rolling.params));
  current = await rolling.refresh(current);
  assert.equal(current.expires_in,1800);
  assert.equal(current.scope,rolling.tokens.scope);
  const header = 'Bearer '+current.access_token;
  assert.equal((await rolling.api.access(header)).env.HIDE_CODES,'block');
  await rolling.api.revoke({client_id:rolling.params.client_id,token:current.refresh_token});
  await assert.rejects(rolling.api.access(header));
  await assert.rejects(rolling.refresh(current));
});
