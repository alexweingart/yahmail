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
