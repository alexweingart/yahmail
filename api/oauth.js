import { approvalPage } from '../lib/approval-page.js';
import { clientTitles, clientNotice } from '../lib/clients.js';
import { runtime } from '../lib/browser.js';
import { writeScopes } from '../lib/paired-actions.js';
import { paired, PairingApprovalRequired } from '../lib/pair.js';
import { approvalSteps, permissionRows, sendPairingPage } from '../lib/pairing-page.js';
const cookie = '__Host-yahmail';
function params(q) {
  const entries = [...q];
  if (new Set(q.keys()).size !== entries.length) throw Error();
  return Object.fromEntries(entries);
}
function basicAuth(header) {
  if (!header) return;
  if (!header.startsWith('Basic ')) throw Error();
  const [id, secret] = Buffer.from(header.slice(6), 'base64')
    .toString()
    .split(':');
  return { id: decodeURIComponent(id), secret: decodeURIComponent(secret) };
}
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  // Keep the Origin on the same-site approval POST, suppress cross-site referrers.
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const send = (data, status = 200) =>
    res
      .writeHead(status, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(data));
  try {
    const env = await runtime(req);
    const oauth = paired(env);
    if (req.headers.host !== new URL(env.PUBLIC_ORIGIN).host) throw Error();
    const url = new URL(req.url, env.PUBLIC_ORIGIN);
    const path = url.pathname.split('/').at(-1);
    if (req.method === 'GET') {
      if (
        ['oauth-authorization-server', 'discovery'].includes(path) ||
        url.pathname === '/.well-known/oauth-authorization-server/mcp'
      )
        return send(oauth.discovery);
      if (path !== 'authorize') throw Error();
      const request = params(url.searchParams);
      // A cached ChatGPT registration may request actions after a downgrade.
      // Remove only known writes. Never turn a write-only request into default access.
      if (request.scope && !oauth.discovery.scopes_supported.includes('mail.mark')) {
        const requested = request.scope.split(/ +/);
        if (requested.some((s) => s === 'mail.search' || s === 'mail.read')) {
          request.scope = requested.filter((s) => !writeScopes.includes(s)).join(' ');
        }
      }
      const { ticket, name, id, label, scope, actions } = oauth.start(request);
      const notice = clientNotice(name, request.redirect_uri);
      // A previously registered client may still ask for its original scopes.
      // The optional owner choice needs an independent signature and POST.
      const extra =
        !env.connectionChoices && name === 'chatgpt' &&
        !actions.length &&
        scope.split(' ').includes('mail.search') &&
        scope.split(' ').includes('mail.read') &&
        oauth.discovery.scopes_supported.includes('mail.mark')
          ? oauth.start({
              ...request,
              scope: [
                scope,
                ...oauth.discovery.scopes_supported.filter(
                  (s) => s.startsWith('mail.') && !scope.split(' ').includes(s),
                ),
              ].join(' '),
            })
          : null;
      const attrs = '; Secure; SameSite=Lax; HttpOnly; Path=/';
      res.setHeader('Set-Cookie', [
        cookie + '=' + ticket + '; Max-Age=600' + attrs,
        cookie +
          '-actions=' +
          (extra?.ticket || '') +
          '; Max-Age=' +
          (extra ? 600 : 0) +
          attrs,
      ]);
      if (env.connectionChoices) return approvalPage(res, env, {name,scope,label,id}, request.redirect_uri);
      const heading = `Connect ${clientTitles.get(name)} to YahMail`;
      return sendPairingPage(res, heading, `${notice}
        <div class="context">${label} · Up to 30 days</div>
        <section aria-label="Requested permissions">
          ${permissionRows(scope)}
        </section>
        ${env.browserApproval ? `<div class="filters">Verification code filter <b>${env.HIDE_CODES==='block'?'on':'off'}</b> · Financial mail filter <b>${env.HIDE_FINANCIAL==='block'?'on':'off'}</b></div>` : ''}
        <p>${actions.length ? '' : '<strong>Read-only.</strong> '}Retrieved mail goes to ${clientTitles.get(name)}. Only approve a request you started in your own account.</p>
        ${actions.length && !env.browserApproval ? '<p>Actions can run immediately.</p>' : ''}
        ${env.passkey ? '<script type="module" src="/approve.js?v=2"></script>' : ''}
        ${env.browserApproval ? ownerForm(env,id, '/api/oauth/finish',actions.length>0) :
          approvalSteps(name, id, '/api/oauth/finish', 'Allow listed access')}
        ${extra ? `<details><summary>Optional mailbox actions</summary>
          <p>Also allow these actions.</p>
          ${permissionRows(extra.actions.join(' '))}
          ${env.browserApproval ? ownerForm(env,extra.id,'/api/oauth/finish?access=actions',true) : approvalSteps(name, extra.id, '/api/oauth/finish?access=actions', 'Allow mailbox actions')}
        </details>` : ''}
        <footer>Close this tab to cancel · <a href="https://github.com/alexweingart/yahmail/blob/main/docs/paired.md">Pairing help</a></footer>
      `, 200, request.redirect_uri);

    }
    if (req.method !== 'POST' || Number(req.headers['content-length']) > 16384)
      throw Error();
    if (path === 'finish') {
      if (req.headers.origin !== env.PUBLIC_ORIGIN)
        return send({ error: 'invalid_origin' }, 403);
      const wantsActions = url.searchParams.get('access') === 'actions';
      const selected =
        wantsActions
          ? cookie + '-actions'
          : cookie;
      const ticket = req.headers.cookie
        ?.split(/; */)
        .find((s) => s.startsWith(selected + '='))
        ?.slice(selected.length + 1);
      if (!ticket) {
        return sendPairingPage(res, 'Start a new connection',
          '<p>This approval session is missing or expired. Close this tab and click Connect again in your assistant.</p>', 400);
      }
      let location;
      try {
        let proof;
        if (env.browserApproval) {
          if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded')
            throw Error();
          proof = typeof req.body === 'string' || Buffer.isBuffer(req.body)
            ? params(new URLSearchParams(req.body.toString())) : req.body;
        }
        location = await oauth.finish(ticket, proof);
      } catch (error) {
        if (env.browserApproval) return sendPairingPage(res,'Approval failed',
          '<p>Restart Connect in the assistant. Use only the newest tab. Approval links expire in ten minutes.</p>',403);
        if (!(error instanceof PairingApprovalRequired)) throw error;
        const action = wantsActions ? '/api/oauth/finish?access=actions' : '/api/oauth/finish';
        return sendPairingPage(res, 'Approve in the pairing terminal first', `
          <p>Go back to the approval page and paste its request line into your YahMail pairing terminal.
          Once the terminal confirms approval, try again here.</p>
          <form method="post" action="${action}"><button>Try again</button></form>
          <p>If the terminal is closed or the request expired, restart pairing from your assistant.
          <a href="https://github.com/alexweingart/yahmail/blob/main/docs/paired.md">Pairing help</a></footer>
        `, 400);
      }
      return res
        .writeHead(303, {
          Location: location,
          'Set-Cookie': [cookie, cookie + '-actions'].map(
            (key) =>
              key + '=; Max-Age=0; Secure; SameSite=Lax; HttpOnly; Path=/',
          ),
        })
        .end();
    }
    const mime = req.headers['content-type']?.split(';')[0];
    if (['register', 'approve'].includes(path)) {
      if (mime !== 'application/json') throw Error();
      const p = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      if (path === 'register') return send(oauth.register(p), 201);
      if (env.browserApproval) throw Error();
      await oauth.approve(p);
      return send({ approved: true });
    }
    if (mime !== 'application/x-www-form-urlencoded') throw Error();
    const p =
      typeof req.body === 'string' || Buffer.isBuffer(req.body)
        ? params(new URLSearchParams(req.body.toString()))
        : req.body;
    if (!p || !Object.values(p).every((v) => typeof v === 'string'))
      throw Error();
    const basic = basicAuth(req.headers.authorization);
    if (path === 'token') return send(await oauth.token(p, basic));
    if (path === 'revoke') {
      await oauth.revoke(p, basic);
      return send({});
    }
    throw Error();
  } catch {
    return send({ error: 'invalid_request' }, 400);
  }
}

function ownerForm(env,id, action, changes) {
  const consent = changes ? ' name="allowChanges" value="yes"' : '';
  const label = changes ? 'Allow read and write' : 'Allow read-only access';
  return `<form method="post" action="${action}">
  <input type="hidden" name="request" value="${id}">
  ${env.passkey ? '<input type="hidden" name="owner" required><p role="alert"></p>' : `<label>YahMail owner key<input name="owner" type="password" required maxlength="128" autocomplete="current-password"></label>
  <p>Check the domain against your Vercel project. Never enter your email password here.</p>`}
  ${changes ? '<p><strong>YahMail can run the listed actions without asking again.</strong></p>' : ''}
  ${env.vercelLogin ? `<button type="submit" data-login="vercel"${consent}>${label} with Vercel</button> ` : ''}
  ${!env.vercelLogin || env.hasPasskey ? `<button type="submit" data-login="passkey"${consent}>${label}${env.vercelLogin?' with backup passkey':''}</button>` : ''}</form>`;
}
