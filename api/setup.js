import { browserOrigin, matchesOwner, readBox, saveBox, mailbox } from '../lib/browser.js';
import { resumeEnrollment, readOwner, registration, enroll, authentication, authenticate } from '../lib/passkey.js';
import { startSession, sessionTime, issueConsent } from '../lib/setup-session.js';
import { verifyInbox } from '../lib/mail.js';

export default async function setup(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Content-Type','application/json');
  const reply = (status, data) => res.writeHead(status).end(JSON.stringify(data));
  let env = process.env;
  try {
    const origin = browserOrigin(env);
    if (!origin || 'https://' + req.headers.host !== origin ||
        req.headers.origin !== origin || req.method !== 'POST' ||
        req.headers['content-type'] !== 'application/json' ||
        Number(req.headers['content-length']) > 32768)
      return reply(403,{error:'Open your production deployment and try again.'});
    const input = req.body;
    let state = {};
    if (env.YAHMAIL_INSTALL_PUBLIC) {
      if (!input || JSON.stringify(input).length > 32768) return reply(400,{error:'Invalid request.'});
      let record = await readOwner(env);
      const denied = () => reply(403,{error:'Verification failed or expired. Reload and use the original Vercel account or a saved passkey. For first setup, use the browser that started the deployment.'});
      if (input.action === 'displayEmail') {
        if (!record || !(await sessionTime(record,req,res))) return reply(200,{});
        const box = await readBox({...env,installRoot:record.root});
        return reply(200,{email:box?.user});
      }
      if (input.action === 'begin' && input.request !== undefined) {
        if (!record || typeof input.request !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(input.request)) return denied();
        if (input.useSession === true) {
          const consent=await issueConsent(record,req,input.request);
          return consent ? reply(200,{consent}) : reply(401,{error:'Sign in again.'});
        }
        return reply(200,{...await authentication(env,record,'oauth:'+input.request),
          deployment:record.vercel ? env.YAHMAIL_INSTALL_PUBLIC.split('.')[0] : undefined});
      }
      if (input.action === 'begin' && !record) return reply(200,await registration(env));
      if (input.action === 'logout' && record) {
        await sessionTime(record,req,res,true);
        return reply(200,{signedOut:true});
      }
      let remaining;
      if (!record && ['resume','enroll'].includes(input.action)) {
        try { record = await (input.action === 'resume' ? resumeEnrollment : enroll)(env,input); }
        catch { return denied(); }
        remaining=startSession(record,res);
      } else if (record && input.action === 'unlock') {
        try { await authenticate(env,record,'setup',input); } catch { return denied(); }
        remaining=startSession(record,res);
      } else if (record && ['begin','connect'].includes(input.action)) {
        remaining=await sessionTime(record,req,res);
        if (!remaining && input.action === 'begin') return reply(200,{...await authentication(env,record,'setup'),deployment:record.vercel ? env.YAHMAIL_INSTALL_PUBLIC.split('.')[0] : undefined});
        if (!remaining || (input.action === 'connect' && !input.preferences && input.permissions !== 'per-connection')) return denied();
      } else return denied();
      state={remaining,vercel:!!record.vercel};
      env = {...env,installRoot:record.root};
    } else if (!matchesOwner(env,input?.owner))
      return reply(401,{error:'Check the owner key you saved in Vercel.'});
    const current = await readBox(env);
    if (current) return reply(200,{...state,ready:true,email:current.user,access:current.permissions ?? current.preferences?.access ?? 'read'});
    if (env.YAHMAIL_INSTALL_PUBLIC && input.action !== 'connect') return reply(200,{...state,ready:false});
    if (input.action === 'check') return reply(200,{ready:false});
    if (input.action !== 'connect') return reply(400,{error:'Invalid step.'});
    let box;
    try {
      box = mailbox(input);
      if (box.key === input.owner) throw Error();
    } catch {
      return reply(400,{error:'Check the address and dedicated mail credential.'});
    }
    try { await verifyInbox(box); } catch {
      return reply(422,{error:'Could not open INBOX. Check the email and dedicated mail credential. If the provider is busy, wait before trying again.'});
    }
    await saveBox(env,box);
    return reply(200,{ready:true,email:box.user,access:box.permissions ?? box.preferences?.access ?? 'read'});
  } catch {
    return reply(503,{error:'Check that your private Blob store is connected to Production, then redeploy. Reopen setup to check the saved state.'});
  }
}
