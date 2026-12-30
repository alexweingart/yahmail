import { browserOrigin, matchesOwner, readBox, saveBox, mailbox } from '../lib/browser.js';
import { verifyInbox } from '../lib/mail.js';

export default async function setup(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Content-Type','application/json');
  const reply = (status, data) => res.writeHead(status).end(JSON.stringify(data));
  const env = process.env;
  try {
    const origin = browserOrigin(env);
    if (!origin || 'https://' + req.headers.host !== origin ||
        req.headers.origin !== origin || req.method !== 'POST' ||
        req.headers['content-type'] !== 'application/json' ||
        Number(req.headers['content-length']) > 4096)
      return reply(403,{error:'Open your production deployment and try again.'});
    const input = req.body;
    if (!matchesOwner(env,input?.owner))
      return reply(401,{error:'Check the owner key you saved in Vercel.'});
    const current = await readBox(env);
    if (current) return reply(200,{ready:true,email:current.user,access:current.preferences?.access ?? 'read'});
    if (input.action === 'check') return reply(200,{ready:false});
    if (input.action !== 'connect') return reply(400,{error:'Invalid step.'});
    let box;
    try {
      box = mailbox(input);
      if (box.key === input.owner) throw Error();
    } catch {
      return reply(400,{error:'Check the address and dedicated mail credential. Keep the owner key separate.'});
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
