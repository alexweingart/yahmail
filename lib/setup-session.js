import {createHash} from 'node:crypto';
import {get,put} from './storage.js';
import {issue,valid} from './passkey.js';

const name='__Host-yahmail-setup';
const lifetime=86400;
const cookie=(token,seconds)=>`${name}=${token}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`;
const marker=token=>'private/signed-out-'+createHash('sha256').update(token).digest('base64url');
const purpose='browser-setup';

export function startSession(record,res) {
  const token=issue(record,purpose,lifetime);
  res.setHeader('Set-Cookie',cookie(token,lifetime));
  return lifetime*1000;
}

// Check the signature before consulting storage. Reloads never extend the lifetime.
function sessionCookie(req) {
  return req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith(name+'='))?.slice(name.length+1);
}
export async function sessionTime(record,req,res,logout=false) {
  const token=sessionCookie(req);
  let remaining=0;
  if (valid(record,purpose,token)) {
    const path=marker(token);
    const revoked=await get(path,{access:'private',useCache:false});
    if (!revoked && logout)
      await put(path,'1',{access:'private',addRandomSuffix:false,allowOverwrite:false});
    else if (!revoked)
      remaining=Math.max(0,Number(token.split('.')[0])-Date.now());
  }
  if (logout || (token && !remaining)) res?.setHeader('Set-Cookie',cookie('',0));
  return remaining;
}

// An active Vercel session can approve only the exact request chosen in the
// same browser. The OAuth ticket is single-use, separately consumed by finish.
async function consentPurpose(record,req,request) {
  if (!record.vercel || !/^[\w-]{43}$/.test(request) || !(await sessionTime(record,req))) return;
  return 'approve:'+marker(sessionCookie(req))+':'+request;
}
export async function issueConsent(record,req,request) {
  const purpose=await consentPurpose(record,req,request);
  return purpose ? issue(record,purpose,60) : null;
}
export async function validConsent(record,req,request,proof) {
  const purpose=await consentPurpose(record,req,request);
  return !!purpose && valid(record,purpose,proof);
}
