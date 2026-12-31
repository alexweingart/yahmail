import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { optionsFor,register,approvePasskey } from '../lib/guided-passkey.js';
const b64 = bytes => Buffer.from(bytes).toString('base64url');
const hash = s => createHash('sha256').update(s).digest();
const host = 'mail.example.org', origin = 'https://' + host;
const keys = () => generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const passkey = keys();
const raw = key => key.publicKey.export({format:'der',type:'spki'}).subarray(-65);
const client = (challenge,type,site=origin) => Buffer.from(JSON.stringify({challenge,type,origin:site}));
const id = randomBytes(32);
const common = {id:b64(id),rawId:b64(id),type:'public-key',clientExtensionResults:{}};
function makeRegistration(challenge) {
  const key = raw(passkey);
  const cose = isoCBOR.encode(new Map([[1,2],[3,-7],[-1,1],[-2,new Uint8Array(key.subarray(1,33))],[-3,new Uint8Array(key.subarray(33))]]));
  const authData = Buffer.concat([hash(host),Buffer.from([0x45]),Buffer.alloc(21),Buffer.from([id.length]),id,cose]);
  const att = isoCBOR.encode(new Map([['fmt','none'],['attStmt',new Map()],['authData',new Uint8Array(authData)]]));

  return {response:{...common,response:{
    clientDataJSON:b64(client(challenge,'webauthn.create')),attestationObject:b64(att)}}};
}
function assertion({optionsJSON,token},flags=5,site=origin) {
  const json = client(optionsJSON.challenge,'webauthn.get',site);
  const auth = Buffer.concat([hash(host),Buffer.from([flags,0,0,0,0])]);
  const sig = sign('sha256',Buffer.concat([auth,hash(json)]),passkey.privateKey);
  return {action:'unlock',token,response:{...common,response:{
    clientDataJSON:b64(json),authenticatorData:b64(auth),signature:b64(sig)}}};
}


test('guided passkeys require the setup cookie, correct origin, user verification and the exact pending request',async()=>{
  const env={PUBLIC_ORIGIN:origin};
  const token=b64(randomBytes(32));
  const {challenge}=await optionsFor(env,token);
  const {response}=makeRegistration(challenge);
  const credential=await register(env,token,response);
  await assert.rejects(register(env,'different',response));
  const optionsJSON={challenge:b64(randomBytes(32))};
  const signed=assertion({optionsJSON}).response;
  await approvePasskey(origin,credential,optionsJSON.challenge,signed);
  await assert.rejects(approvePasskey(origin,credential,challenge,signed));
  await assert.rejects(approvePasskey(origin,credential,optionsJSON.challenge,assertion({optionsJSON},1).response));
  await assert.rejects(approvePasskey(origin,credential,optionsJSON.challenge,assertion({optionsJSON},5,'https://other.example.org').response));
});

test('guided passkey approval covers the exact access and filter selection',async()=>{
  const {paired}=await import('../lib/pair.js');
  const {choices}=await import('../lib/connection.js');
  const token=b64(randomBytes(32));
  const {challenge}=await optionsFor({PUBLIC_ORIGIN:origin},token);
  const ownerPasskey=await register({PUBLIC_ORIGIN:origin},token,makeRegistration(challenge).response);
  const env={PUBLIC_ORIGIN:origin,AUTH_MODE:'paired',MAIL_MODE:'att',MAIL_USER:'test@att.net',
    MAIL_KEY:'test',MAIL_FOLDER:'INBOX',HIDE_CODES:'off',HIDE_FINANCIAL:'off',
    PAIR_SECRET:'b'.repeat(64),PAIR_PUBLIC_KEY:'fixture',PAIR_ACTIONS:'native',PAIR_ACTION_KEY:'fixture',
    ownerPasskey,connectionChoices:true};
  const db=new Set();
  const api=paired(env,db);
  const redirect_uri='https://claude.ai/api/mcp/auth_callback';
  const {client_id}=api.register({redirect_uris:[redirect_uri]});
  const code_verifier=b64(randomBytes(32));
  const p=api.start({client_id,redirect_uri,state:'test',code_challenge:b64(hash(code_verifier)),
    code_challenge_method:'S256',response_type:'code'});
  const options=choices(env,p.id,p.scope);
  const request=options.read01.request;
  const signature=assertion({optionsJSON:{challenge:request}}).response;
  await api.approve({id:request,name:p.name,signature});
  await assert.rejects(api.finish(p.ticket,{request:options.write01.request}));
  await assert.rejects(api.finish(p.ticket,{request:options.read00.request}));
  const code=new URL(await api.finish(p.ticket,{request})).searchParams.get('code');
  const t=await api.token({client_id,code_verifier,code,redirect_uri,grant_type:'authorization_code'});
  const session=await api.access('Bearer '+t.access_token);
  assert(!session.client.scopes.includes('mail.send'));
  assert.equal(session.env.HIDE_FINANCIAL,'block');
  assert.equal(session.env.HIDE_CODES,'off');
});
