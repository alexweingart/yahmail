import {createHash} from 'node:crypto';
import {createRemoteJWKSet,jwtVerify} from 'jose';

export const clientID='cl_8SUX3pxMBogq2cCtAI7F3pUXcbePslGw';
const keys=createRemoteJWKSet(new URL('https://vercel.com/.well-known/jwks'));
const digest = s => createHash('sha256').update(s).digest('base64url');
export async function verifyVercel(env,idToken,challenge,keySet=keys) {
  const [install,expected]=env.YAHMAIL_INSTALL_PUBLIC.split('.');
  if (!expected || !/^[\w-]{43}$/.test(challenge) || typeof idToken!=='string' || idToken.length>8192) throw Error();
  const {payload}=await jwtVerify(idToken,keySet,{
    issuer:'https://vercel.com',audience:clientID,algorithms:['RS256'],
    requiredClaims:['sub','exp','iat','nonce'],maxTokenAge:'5m',clockTolerance:5,
  });
  const site='https://'+env.VERCEL_PROJECT_PRODUCTION_URL;
  if (typeof payload.sub!=='string' || !payload.sub ||
      payload.nonce!==digest(['yahmail-login-v1',site,challenge].join('\n')) ||
      expected!==digest(install+'\n'+payload.sub)) throw Error();
  return true;
}
