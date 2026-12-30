import { browserOrigin, matchesOwner, readBox, saveBox, mailbox } from '../lib/browser.js';
import { backupOptions, addBackup, readOwner, registration, enroll, authentication, authenticate, valid, issue } from '../lib/passkey.js';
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
    let extras={};
    if (env.YAHMAIL_INSTALL_PUBLIC) {
      if (!input || JSON.stringify(input).length > 32768) return reply(400,{error:'Invalid request.'});
      let record = await readOwner(env);
      const denied = () => reply(403,{error:'Verification failed or expired. Reload and use the original Vercel account or a saved passkey. For first setup, use the browser that started the deployment.'});
      if (input.action === 'begin') {
        if (!record) return reply(200,await registration(env));
        const purpose = input.request ? 'oauth:'+input.request : 'setup';
        if (input.request && !/^[a-zA-Z0-9_-]{43}$/.test(input.request)) return denied();
        return reply(200,await authentication(env,record,purpose));
      }
      if (input.action === 'enroll' && !record) {
        try { record = await enroll(env,input); } catch { return denied(); }
        return reply(200,{session:issue(record,'connect',600),...await backupOptions(env,record)});
      }
      if (!record) return denied();
      if (input.action === 'backup') {
        try { await addBackup(env,record,input); } catch { return denied(); }
        return reply(200,{saved:true});
      }
      if (input.action === 'unlock') {
        try { await authenticate(env,record,'setup',input); } catch { return denied(); }
        extras=await backupOptions(env,record);
      } else if (input.action !== 'connect' || !valid(record,'connect',input.session) || !input.preferences) {
        return denied();
      }
      env = {...env,installRoot:record.root};
    } else if (!matchesOwner(env,input?.owner))
      return reply(401,{error:'Check the owner key you saved in Vercel.'});
    const current = await readBox(env);
    if (current) return reply(200,{...extras,ready:true,email:current.user,access:current.preferences?.access ?? 'read'});
    if (input.action === 'unlock' && env.YAHMAIL_INSTALL_PUBLIC)
      return reply(200,{...extras,session:issue({root:env.installRoot},'connect',600)});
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
    return reply(200,{ready:true,email:box.user,access:box.preferences?.access ?? 'read'});
  } catch {
    return reply(503,{error:'Check that your private Blob store is connected to Production, then redeploy. Reopen setup to check the saved state.'});
  }
}
