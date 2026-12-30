import {createHash} from 'node:crypto';
import {generateRegistrationOptions, verifyRegistrationResponse, verifyAuthenticationResponse} from '@simplewebauthn/server';

const challenge = (env, token) => createHash('sha256')
  .update(JSON.stringify(['yahmail:setup',env.PUBLIC_ORIGIN,token])).digest();
export const optionsFor = (env,token) => generateRegistrationOptions({
  rpID:new URL(env.PUBLIC_ORIGIN).hostname,rpName:'YahMail',userName:'YahMail owner',
  challenge:challenge(env,token),attestationType:'none',
  authenticatorSelection:{residentKey:'required',userVerification:'required'},
});
export async function register(env,token,response) {
  const result = await verifyRegistrationResponse({
    response,expectedOrigin:env.PUBLIC_ORIGIN,expectedRPID:new URL(env.PUBLIC_ORIGIN).hostname,
    expectedChallenge:challenge(env,token).toString('base64url'),requireUserVerification:true,
  });
  if(!result.verified) throw Error();
  const {id,publicKey,counter}=result.registrationInfo.credential;
  return {id,publicKey:Buffer.from(publicKey).toString('base64url'),counter};
}
export async function approvePasskey(origin,credential,id,response) {
  if(response?.id!==credential.id) throw Error();
  const {verified}=await verifyAuthenticationResponse({
    response,expectedOrigin:origin,expectedRPID:new URL(origin).hostname,
    expectedChallenge:id,requireUserVerification:true,
    credential:{...credential,publicKey:Buffer.from(credential.publicKey,'base64url')},
  });
  if(!verified) throw Error();
}
