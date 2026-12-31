import { browserOrigin, matchesOwner, readBox, saveBox, mailbox, accounts, summary, addMailbox, connections } from '../lib/browser.js';
import { resumeEnrollment, readOwner, registration, enroll, authentication, authenticate } from '../lib/passkey.js';
import { startSession, sessionTime, issueConsent } from '../lib/setup-session.js';
import { sharingPurpose } from '../lib/sharing.js';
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
        return reply(200,box ? summary(box) : {});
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
      if (['sharing','share','confirmShare'].includes(input.action)) {
        if (!record || !(await sessionTime(record,req,res))) return denied();
        const privateEnv={...env,installRoot:record.root};
        const box=await readBox(privateEnv);
        if (box?.permissions!=='per-connection' || box.preferences ||
            !box.additional?.some(b=>b.id===input.mailbox)) return denied();
        const manager=connections(privateEnv);
        if (input.action==='sharing') {
          return reply(200,{connections:await manager.list(input.mailbox),
            inboxOnly:env.HIDE_NON_INBOX==='block',passkey:!record.vercel});
        }
        if (input.action==='confirmShare')
          return reply(200,await authentication(env,record,sharingPurpose(input)));
        if (!record.vercel) {
          try { await authenticate(env,record,sharingPurpose(input),input.proof); }
          catch { return denied(); }
        }
        try {
          await manager.update(input.mailbox,input.changes,{HIDE_NON_INBOX:env.HIDE_NON_INBOX});
          return reply(200,{saved:true});
        } catch {
          return reply(409,{error:'Could not save access. Reload the connections and review your choices.'});
        }
      }
      let remaining;
      if (!record && ['resume','enroll'].includes(input.action)) {
        try { record = await (input.action === 'resume' ? resumeEnrollment : enroll)(env,input); }
        catch { return denied(); }
        remaining=startSession(record,res);
      } else if (record && input.action === 'unlock') {
        try { await authenticate(env,record,'setup',input); } catch { return denied(); }
        remaining=startSession(record,res);
      } else if (record && ['begin','connect','add'].includes(input.action)) {
        remaining=await sessionTime(record,req,res);
        if (!remaining && input.action === 'begin') return reply(200,{...await authentication(env,record,'setup'),deployment:record.vercel ? env.YAHMAIL_INSTALL_PUBLIC.split('.')[0] : undefined});
        if (!remaining || (input.action === 'connect' && !input.preferences && input.permissions !== 'per-connection')) return denied();
      } else return denied();
      state={remaining,vercel:!!record.vercel};
      env = {...env,installRoot:record.root};
    } else if (!matchesOwner(env,input?.owner))
      return reply(401,{error:'Check the owner key you saved in Vercel.'});
    const current = await readBox(env);
    const adding=input.action==='add';
    if (adding && (!env.YAHMAIL_INSTALL_PUBLIC || !state.remaining || current?.permissions!=='per-connection' ||
        current.preferences || input.permissions!=='per-connection' || input.preferences!==undefined))
      return reply(403,{error:'Sign in to a supported deployment before adding a mailbox.'});
    if (current && !adding) return reply(200,{...state,ready:true,...summary(current),access:current.permissions ?? current.preferences?.access ?? 'read'});
    if (!adding && env.YAHMAIL_INSTALL_PUBLIC && input.action !== 'connect') return reply(200,{...state,ready:false});
    if (input.action === 'check') return reply(200,{ready:false});
    if (!adding && input.action !== 'connect') return reply(400,{error:'Invalid step.'});
    let box;
    try {
      box = mailbox(input);
      if (box.key === input.owner) throw Error();
    } catch {
      return reply(400,{error:'Check the address and dedicated mail credential.'});
    }
    if (adding && accounts(current).some(b=>b.user.toLowerCase()===box.user.toLowerCase()))
      return reply(409,{error:'This mailbox is already on your list.'});
    try { await verifyInbox(box); } catch {
      return reply(422,{error:'Could not open INBOX. Check the email and dedicated mail credential. If the provider is busy, wait before trying again.'});
    }
    if (adding) {
      try {
        const updated=await addMailbox(env,box);
        return reply(200,{ready:true,...summary(updated),access:updated.permissions});
      } catch {
        return reply(409,{error:'Could not save the mailbox. Refresh to check your list before trying again.'});
      }
    }
    await saveBox(env,box);
    return reply(200,{ready:true,email:box.user,access:box.permissions ?? box.preferences?.access ?? 'read'});
  } catch {
    return reply(503,{error:'Check that your private Blob store is connected to Production, then redeploy. Reopen setup to check the saved state.'});
  }
}
