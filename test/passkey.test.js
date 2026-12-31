import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { useDisk } from '../lib/storage.js';
import { browserOrigin, runtime, saveBox } from '../lib/browser.js';
import { authenticate, authentication, issue, valid } from '../lib/passkey.js';
import setup from '../api/setup.js';

const b64 = bytes => Buffer.from(bytes).toString('base64url');
const hash = s => createHash('sha256').update(s).digest();
const host = 'fixture.vercel.app', origin = 'https://' + host;
const keys = () => generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const guide = keys(), passkey = keys();
const raw = key => key.publicKey.export({format:'der',type:'spki'}).subarray(-65);
const env = {VERCEL_ENV:'production',VERCEL_PROJECT_PRODUCTION_URL:host,
  YAHMAIL_INSTALL_PUBLIC:b64(raw(guide))};
const db = new Map();
useDisk({
  async get(p) {return db.has(p) ? {statusCode:200,stream:new Response(db.get(p)).body} : null;},
  async put(p,b,o) {
    assert.equal(o.access,'private');
    assert.equal(o.allowOverwrite,false);
    if (db.has(p)) throw Error();
    db.set(p,b);
  },
});
async function call(body,from=origin,cookie='') {
  const result = {};
  await setup({method:'POST',headers:{origin:from,host,cookie,'content-type':'application/json'},body},{
    setHeader(k,v){if(k==='Set-Cookie')result.cookie=v;},writeHead(code){result.code=code;return this;},end(v){result.body=JSON.parse(v);},
  });
  return result;
}
const client = (challenge,type,site=origin) => Buffer.from(JSON.stringify({challenge,type,origin:site}));
const id = randomBytes(32);
const common = {id:b64(id),rawId:b64(id),type:'public-key',clientExtensionResults:{}};
function makeRegistration(challenge, signer=guide, expires=Date.now()+60000) {
  const key = raw(passkey);
  const cose = isoCBOR.encode(new Map([[1,2],[3,-7],[-1,1],[-2,new Uint8Array(key.subarray(1,33))],[-3,new Uint8Array(key.subarray(33))]]));
  const authData = Buffer.concat([hash(host),Buffer.from([0x45]),Buffer.alloc(21),Buffer.from([id.length]),id,cose]);
  const att = isoCBOR.encode(new Map([['fmt','none'],['attStmt',new Map()],['authData',new Uint8Array(authData)]]));
  const proof = Buffer.from(['yahmail-enroll-v1',origin,challenge,expires].join('\n'));
  const signature = expires+'.'+b64(sign('sha256',proof,{key:signer.privateKey,dsaEncoding:'ieee-p1363'}));
  return {action:'enroll',challenge,signature,response:{...common,response:{
    clientDataJSON:b64(client(challenge,'webauthn.create')),attestationObject:b64(att)}}};
}
function assertion({optionsJSON,token},flags=5,site=origin) {
  const json = client(optionsJSON.challenge,'webauthn.get',site);
  const auth = Buffer.concat([hash(host),Buffer.from([flags,0,0,0,0])]);
  const sig = sign('sha256',Buffer.concat([auth,hash(json)]),passkey.privateKey);
  return {action:'unlock',token,response:{...common,response:{
    clientDataJSON:b64(json),authenticatorData:b64(auth),signature:b64(sig)}}};
}

test('only the initiating browser can enroll once, and approval is origin, purpose and request bound',async t=>{
  const previous = process.env;
  process.env = env;
  t.after(()=>{process.env=previous;});
  assert.throws(()=>browserOrigin({...env,VERCEL_ENV:'preview'}));
  assert.throws(()=>browserOrigin({...env,YAHMAIL_OWNER_KEY:randomBytes(32).toString('hex')}));
  await assert.rejects(runtime({headers:{host}},env));
  assert.equal((await call({action:'begin'},'https://other.vercel.app')).code,403);
  const {challenge} = (await call({action:'begin'})).body.optionsJSON;
  for (const body of [makeRegistration(challenge,keys()),makeRegistration(challenge,guide,Date.now()-1),
    {action:'connect',owner:env.YAHMAIL_INSTALL_PUBLIC}, {action:'enroll',challenge}])
    assert.equal((await call(body)).code,403);
  assert.equal(db.size,0);
  const enroll = makeRegistration(challenge);
  const enrolled = await call(enroll);
  assert.equal(enrolled.code,200);
  assert.equal((await call(enroll)).code,403);
  const record=JSON.parse([...db.values()][0]);
  const cookie=enrolled.cookie.split(';')[0];
  const token=cookie.split('=')[1];
  assert.match(enrolled.cookie,/^__Host-yahmail-setup=.*; Path=\/; Max-Age=86400; Secure; HttpOnly; SameSite=Strict$/);
  assert.ok(valid(record,'browser-setup',token));
  assert.ok(!valid(record,'setup',token));
  assert.equal((await call({action:'connect',session:token,preferences:{}})).code,403);
  assert.equal((await call({action:'begin'},origin,cookie)).body.ready,false);
  assert.equal((await call({action:'begin',request:b64(randomBytes(32)),useSession:true},origin,cookie)).code,401);
  const begin=(await call({action:'begin'})).body;
  assert.equal((await call(assertion(begin,1))).code,403);
  assert.equal((await call(assertion(begin,5,'https://other.vercel.app'))).code,403);
  assert.equal((await call(assertion(begin))).code,200);
  assert.equal((await call(assertion(begin))).code,403);
  const approval=assertion(await authentication(env,record,'oauth:read'));
  await assert.rejects(authenticate(env,record,'oauth:write',approval));
  assert.equal((await call(approval)).code,403);
  assert.ok(await authenticate(env,record,'oauth:read',approval));
  await assert.rejects(authenticate(env,record,'oauth:read',approval));
});

test('automatic setup requires the signed domain, account, tab and expiry and cannot unlock',async t=>{
  const previous=process.env;
  const domain='yahmail-a1b2c3d4.vercel.app';
  const site='https://'+domain;
  const binding=env.YAHMAIL_INSTALL_PUBLIC+'.'+b64(hash('account'));
  process.env={...env,VERCEL_PROJECT_PRODUCTION_URL:domain,YAHMAIL_INSTALL_PUBLIC:binding};
  t.after(()=>{process.env=previous;});
  const verifier=b64(randomBytes(32));
  function proof(url=site,key=binding,expires=Date.now()+30000) {
    const data=Buffer.from(['yahmail-resume-v1',url,key,b64(hash(verifier)),expires].join('\n'));
    return {action:'resume',verifier,signature:expires+'.'+b64(sign('sha256',data,{key:guide.privateKey,dsaEncoding:'ieee-p1363'}))};
  }
  const send=async (body,cookie='')=>{
    const result={};
    await setup({method:'POST',headers:{origin:site,host:domain,cookie,'content-type':'application/json'},body},{
      setHeader(k,v){if(k==='Set-Cookie')result.cookie=v;},writeHead(code){result.code=code;return this;},end(v){result.body=JSON.parse(v);},
    });
    return result;
  };
  const good=proof();
  for(const bad of [proof(origin),proof(site,binding+'x'),proof(site,binding,Date.now()-1000),
    {...good,verifier:b64(randomBytes(32))},{...good,signature:makeRegistration(b64(hash(verifier))).signature}])
    assert.equal((await send(bad)).code,403);
  const first=await send(good);
  assert.equal(first.code,200);
  assert.deepEqual(first.body,{remaining:86400000,ready:false,vercel:true});
  assert.ok(first.cookie);
  assert.equal((await send(good)).code,403);
  assert.equal((await send({...good,action:'unlock'})).code,403);
  const later=await send({action:'begin'});
  assert.ok(later.body.vercel && !later.body.install && !later.body.optionsJSON);
});

test('refresh keeps a fixed lifetime, logout revokes the cookie, and OAuth still requires its own proof',async t=>{
  const previous=process.env;
  const local={...env,YAHMAIL_INSTALL_PUBLIC:b64(raw(keys()))+'.'+b64(hash('owner'))};
  process.env=local;
  t.after(()=>{process.env=previous;});
  const record={root:randomBytes(32).toString('hex'),vercel:true};
  db.set('private/owner-'+b64(hash(origin+':'+local.YAHMAIL_INSTALL_PUBLIC))+'.json',JSON.stringify(record));
  await saveBox({...local,installRoot:record.root},{user:'fixture@att.net',key:'fictional-only',preferences:{access:'read'}});
  const token=issue(record,'browser-setup',60);
  const cookie='other=value; __Host-yahmail-setup='+token;
  const begin={action:'begin'};
  const display={action:'displayEmail'};
  assert.deepEqual((await call(display,origin,cookie)).body,{email:'fixture@att.net'});
  assert.deepEqual((await call(display)).body,{});
  assert.equal((await call(display,'https://other.vercel.app',cookie)).code,403);
  const refreshed=await call(begin,origin,cookie);
  assert.equal(refreshed.cookie,undefined);
  assert.equal(refreshed.body.email,'fixture@att.net');
  assert.equal(refreshed.body.access,'read');
  assert.ok(refreshed.body.remaining>0 && refreshed.body.remaining<=60000);
  assert.ok(!JSON.stringify(refreshed.body).includes('fictional-only'));
  const request=b64(randomBytes(32));
  const choice={...begin,request,useSession:true};
  const consent=await call(choice,origin,cookie);
  assert.equal(consent.code,200);
  assert.deepEqual(Object.keys(consent.body),['consent']);
  const proof=JSON.stringify(consent.body);
  const validate=async (currentCookie,selected=request,from=origin)=>{
    const live=await runtime({method:'POST',headers:{cookie:currentCookie,host,origin:from}},local);
    return live.browserApproval(proof,selected);
  };
  assert.equal(await validate(cookie),true);
  assert.equal(await validate(cookie,b64(randomBytes(32))),false);
  assert.equal(await validate(cookie,request,'https://other.vercel.app'),false);
  assert.equal(await validate('__Host-yahmail-setup='+issue(record,'browser-setup',60)),false);
  assert.equal(await validate(''),false);
  assert.equal((await call(choice)).code,401);
  assert.equal((await call(choice,'https://other.vercel.app',cookie)).code,403);
  const approval=await call({...begin,request},origin,cookie);
  assert.ok(valid(record,'oauth:'+request,approval.body.token));
  assert.equal(approval.body.email,undefined);
  await assert.rejects(authenticate(local,record,'oauth:'+request,{token}));
  for(const bad of [token+'x',issue(record,'browser-setup',-1),issue(record,'setup')]){
    const denied=await call(begin,origin,'__Host-yahmail-setup='+bad);
    assert.ok(denied.body.challenge && !denied.body.email);
  }
  assert.equal((await call({action:'logout'},'https://other.vercel.app',cookie)).code,403);
  const out=await call({action:'logout'},origin,cookie);
  assert.match(out.cookie,/Max-Age=0/);
  assert.equal(await validate(cookie),false);
  assert.equal((await call(choice,origin,cookie)).code,401);
  assert.deepEqual((await call(display,origin,cookie)).body,{});
  assert.equal((await call(begin,origin,cookie)).body.email,undefined);
  assert.equal((await call({action:'connect',preferences:{}},origin,cookie)).code,403);
  assert.equal((await call({action:'logout'},origin,cookie)).code,200);
});
