import { approvalPage } from '../lib/approval-page.js';
import { clientTitles, clientNotice } from '../lib/clients.js';
import { ownerEnv } from '../lib/browser-owner.js';
import { paired } from '../lib/pair.js';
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
    const env = process.env;
    if (req.headers.host !== new URL(env.PUBLIC_ORIGIN).host) throw Error();
    const config = await ownerEnv(env);
    const oauth = paired(config);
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
      const { ticket, name, id, label, scope, actions } = oauth.start(request);
      const notice = clientNotice(name, request.redirect_uri);
      // A previously registered client may still ask for its original scopes.
      // The optional owner choice needs an independent signature and POST.
      const extra =
        !config.connectionChoices && name === 'chatgpt' &&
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
      if (config.connectionChoices) return approvalPage(res, config, {name,scope,label,id}, request.redirect_uri);
      if (env.BROWSER_SETUP) {
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self' " + request.redirect_uri,
        );
        const choice = (requestId, write, title) =>
          `<form data-passkey="${config.ownerPasskey?.id ?? ''}" data-key="${config.PAIR_PUBLIC_KEY}" data-name="${name}" data-id="${requestId}" method="post" action="/api/oauth/finish${write ? '?access=actions' : ''}"><button disabled>${title}</button></form>`;
        return res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
        })
          .end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Approve YahMail</title><link rel="stylesheet" href="/owner.css"><script defer src="/owner.js"></script></head>
        <body><main><header><span>✉</span> YahMail</header><small>${label} · UP TO 30 DAYS</small>
        <h1>Connect ${clientTitles.get(name)}?</h1>${notice}<p>Only approve a request you just started in your own account. Your assistant can ${[scope.includes('mail.search') ? 'search headers' : '', scope.includes('mail.read') ? 'read messages' : '', ...actions.map((s) => s.slice(5))].filter(Boolean).join(', ')}.</p>
        <p>Verification code filter ${config.HIDE_CODES==='block'?'on':'off'} · Financial mail filter ${config.HIDE_FINANCIAL==='block'?'on':'off'}. Retrieved mail goes to your assistant and may include sensitive content.</p>
        ${actions.length ? '<p>Authorized actions can run immediately. Your assistant controls confirmations.</p>' : ''}
        ${choice(id, false, actions.length ? 'Allow listed access' : 'Allow read-only access')}
        ${extra ? `<h2>Also allow changes?</h2><p>ChatGPT requested read-only access. You can also grant mark, move, archive, draft, send, reply and Trash. Actions can run immediately.</p>${choice(extra.id, true, 'Allow read and write')}` : ''}
        <p id="status" role="status"></p><p>Close this tab to cancel.</p></main></body></html>`);
      }
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' " + request.redirect_uri,
      );
      return res
        .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        .end(
          `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>YahMail approval</title><main><h1>Connect ${clientTitles.get(name)} to YahMail</h1>${notice}<p>${actions.length ? 'Mailbox actions' : 'Read-only'} · ${label} · up to 30 days</p><p>${scope.includes('mail.read') ? 'Can read message bodies. ' : ''}${scope.includes('mail.search') ? 'Can search headers. ' : ''}${actions.length ? 'Requested actions include ' + actions.map((s) => s.slice(5)).join(', ') + '. Your assistant controls confirmation. YahMail runs authorized actions immediately. No permanent deletion.' : 'No sending or changes.'}</p><p>Approve this request on your own computer within ten minutes. Only approve a connection you started in your own account.</p><pre>${name} ${id}</pre><form method="post" action="/api/oauth/finish"><button>Allow listed access</button></form>${extra ? `<hr><h2>Optional owner upgrade</h2><p>ChatGPT requested read-only access. You can authorize mark, move, archive, draft, send, reply and Trash. Your assistant controls confirmation. YahMail runs authorized actions immediately. There is no permanent deletion. Sign only the code for your choice.</p><pre>${name} ${extra.id}</pre><form method="post" action="/api/oauth/finish?access=actions"><button>Allow mailbox actions</button></form>` : ''}<p>Close this tab to cancel.</p></main></html>`,
        );
    }
    if (req.method !== 'POST' || Number(req.headers['content-length']) > 16384)
      throw Error();
    if (path === 'finish') {
      if (req.headers.origin !== env.PUBLIC_ORIGIN)
        return send({ error: 'invalid_origin' }, 403);
      const selected =
        url.searchParams.get('access') === 'actions'
          ? cookie + '-actions'
          : cookie;
      const ticket = req.headers.cookie
        ?.split(/; */)
        .find((s) => s.startsWith(selected + '='))
        ?.slice(selected.length + 1);
      if (!ticket) return send({ error: 'missing_session' }, 400);
      let proof;
      if (config.connectionChoices) {
        if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') throw Error();
        proof = typeof req.body === 'string' || Buffer.isBuffer(req.body)
          ? params(new URLSearchParams(req.body.toString())) : req.body;
      }
      const location = await oauth.finish(ticket,proof);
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
      if (config.ownerPasskey && req.headers.origin !== env.PUBLIC_ORIGIN) throw Error();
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
