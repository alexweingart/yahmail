import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { get, put } from './storage.js';

const hash = value => createHash('sha256').update(value).digest('base64url');
const options = {access:'private', addRandomSuffix:false, allowOverwrite:false};
const rp = env => env.VERCEL_PROJECT_PRODUCTION_URL;
const origin = env => 'https://' + rp(env);
const path = env => 'private/owner-' + hash(origin(env) + ':' + env.YAHMAIL_INSTALL_PUBLIC) + '.json';

export async function readOwner(env) {
  const result = await get(path(env), {access:'private',useCache:false});
  if (!result) return null;
  if (result.statusCode !== 200) throw Error();
  const record = await new Response(result.stream).json();
  if (!record?.credential?.id || !/^[a-f0-9]{64}$/.test(record.root)) throw Error();
  return record;
}

// The deploy URL carries only a raw P-256 public key. A visitor who knows
// the URL cannot claim the installation. The guide signs the actual opener
// origin and a fresh registration nonce, never an origin supplied in a URL.
export async function registration(env) {
  const optionsJSON = await generateRegistrationOptions({
    rpName:'YahMail', rpID:rp(env), userName:'YahMail owner',
    authenticatorSelection:{residentKey:'required',userVerification:'required'},
    attestationType:'none',
  });
  return {optionsJSON, install:env.YAHMAIL_INSTALL_PUBLIC};
}
export async function enroll(env, {challenge, signature, response}) {
  const raw = Buffer.from(env.YAHMAIL_INSTALL_PUBLIC,'base64url');
  if (raw.length !== 65 || raw[0] !== 4 || !/^[\w-]{43}$/.test(challenge)) throw Error();
  const key = createPublicKey({format:'jwk',key:{kty:'EC',crv:'P-256',
    x:raw.subarray(1,33).toString('base64url'),y:raw.subarray(33).toString('base64url')}});
  if (typeof signature !== 'string' || !/^\d{13}\.[\w-]{86}$/.test(signature)) throw Error();
  const [expires,signed] = signature.split('.');
  if (+expires < Date.now() || +expires > Date.now()+660000) throw Error();
  const proof = Buffer.from(['yahmail-enroll-v1',origin(env),challenge,expires].join('\n'));
  if (!verify('sha256',proof,{key,dsaEncoding:'ieee-p1363'},Buffer.from(signed,'base64url'))) throw Error();
  const result = await verifyRegistrationResponse({response,expectedChallenge:challenge,
    expectedOrigin:origin(env),expectedRPID:rp(env),requireUserVerification:true});
  if (!result.verified) throw Error();
  const {id,publicKey,counter} = result.registrationInfo.credential;
  const record = {root:randomBytes(32).toString('hex'),
    credential:{id,publicKey:Buffer.from(publicKey).toString('base64url'),counter}};
  await put(path(env),JSON.stringify(record),options);
  return record;
}

function tag(record, purpose, value) {
  return createHmac('sha256',record.root).update(JSON.stringify([purpose,value])).digest('base64url');
}
export function issue(record, purpose, seconds = 300) {
  const value = (Date.now()+seconds*1000) + '.' + randomBytes(24).toString('base64url');
  return value + '.' + tag(record,purpose,value);
}
export function valid(record, purpose, token) {
  if (typeof token !== 'string' || !/^\d{13}\.[\w-]{32}\.[\w-]{43}$/.test(token)) return false;
  const [time,salt,mac] = token.split('.');
  return Number(time)>Date.now() && timingSafeEqual(Buffer.from(mac),Buffer.from(tag(record,purpose,time+'.'+salt)));
}
export async function authentication(env,record,purpose) {
  const token = issue(record,purpose);
  const optionsJSON = await generateAuthenticationOptions({
    rpID:rp(env),userVerification:'required',challenge:Buffer.from(hash(token),'base64url'),
    allowCredentials:[{id:record.credential.id}],
  });
  return {optionsJSON,token};
}
export async function authenticate(env,record,purpose,{token,response}) {
  if (!valid(record,purpose,token) || response?.id !== record.credential.id) throw Error();
  const result = await verifyAuthenticationResponse({response,expectedChallenge:hash(token),
    expectedOrigin:origin(env),expectedRPID:rp(env),requireUserVerification:true,
    credential:{...record.credential,publicKey:Buffer.from(record.credential.publicKey,'base64url')}});
  if (!result.verified) throw Error();
  // Synced passkeys often have no counter. Consume every challenge exactly once.
  await put('private/used-'+hash(token),'1',options);
  return true;
}
