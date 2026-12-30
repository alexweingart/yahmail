import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import { generateKeyPair,SignJWT } from 'jose';
import { clientID,verifyVercel } from '../lib/vercel-login.js';
import { browserOrigin } from '../lib/browser.js';
import { authentication,authenticate,backupOptions,addBackup } from '../lib/passkey.js';

const digest=s=>createHash('sha256').update(s).digest('base64url');
const install=randomBytes(65).toString('base64url');
const env={VERCEL_ENV:'production',VERCEL_PROJECT_PRODUCTION_URL:'example.vercel.app',
  YAHMAIL_INSTALL_PUBLIC:install+'.'+digest(install+'\nowner')};
test('Vercel identity is pinned before deployment, scoped to one client, domain and challenge',async()=>{
  const {publicKey,privateKey}=await generateKeyPair('RS256');
  const challenge=digest('test');
  const nonce=digest(['yahmail-login-v1',browserOrigin(env),challenge].join('\n'));
  const token=(changes={})=>new SignJWT({iss:'https://vercel.com',aud:clientID,sub:'owner',nonce,...changes})
    .setProtectedHeader({alg:'RS256'}).setIssuedAt().setExpirationTime('2m').sign(privateKey);
  const good=await token();
  assert.ok(await verifyVercel(env,good,challenge,publicKey));
  for(const changes of [{iss:'https://example.org'},{aud:'other'},{sub:'visitor'},{nonce:'stale'}])
    await assert.rejects(verifyVercel(env,await token(changes),challenge,publicKey));
  await assert.rejects(verifyVercel(env,good,digest('other'),publicKey));
  await assert.rejects(verifyVercel({...env,VERCEL_PROJECT_PRODUCTION_URL:'other.vercel.app'},good,challenge,publicKey));
  await assert.rejects(verifyVercel(env,good,challenge,(await generateKeyPair('RS256')).publicKey));
});
test('no fallback passkey until enrollment, no cross-purpose approvals',async()=>{
  const record={vercel:true,root:randomBytes(32).toString('hex')};
  const login=await authentication(env,record,'setup');
  assert.ok(login.vercel && !login.optionsJSON);
  await assert.rejects(authenticate(env,record,'setup',login));
  await assert.rejects(authenticate(env,record,'oauth:x',login));
  await assert.rejects(addBackup(env,record,login));
  const {backup}=await backupOptions(env,record);
  await assert.rejects(authenticate(env,record,'setup',backup));
  assert.deepEqual(await backupOptions(env,{...record,credential:{id:'existing'}}),{});
});
