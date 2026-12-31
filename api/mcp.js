import { runtime } from '../lib/browser.js';
import { paired } from '../lib/pair.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { access } from '../lib/access.js';
import { metadata } from '../lib/auth.js';
import { tools } from '../lib/tools.js';

import { mail, readSession } from '../lib/mail.js';
import { cooldown } from '../lib/cooldown.js';
const limits = {
  imap: cooldown(),
  smtp: cooldown(undefined, undefined, 'smtp'),
};
const ownerReads = readSession(undefined, undefined, limits.imap);

export default async function handler(req, res) {
  let env;
  try { env = await runtime(req); }
  catch { return res.writeHead(503, {'Cache-Control':'no-store'}).end(); }
  res.setHeader('Cache-Control', 'no-store');
  if (
    env.AUTH_MODE === 'paired' &&
    'https://' + req.headers.host !== env.PUBLIC_ORIGIN
  )
    return res.writeHead(403).end();
  if (req.headers.origin && req.headers.origin !== env.PUBLIC_ORIGIN)
    return res.writeHead(403).end();
  if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
  let session;
  try {
    session = await access(req.headers.authorization, env);
  } catch {
    let challenge = 'Bearer';
    if (env.AUTH_MODE === 'oauth' || env.AUTH_MODE === 'paired') {
      try {
        env.AUTH_MODE === 'paired' ? paired(env) : metadata(env);
        challenge +=
          ' resource_metadata="' +
          env.PUBLIC_ORIGIN +
          '/.well-known/oauth-protected-resource/mcp"';
      } catch {
        return res.writeHead(503).end();
      }
    }
    return res.writeHead(401, { 'WWW-Authenticate': challenge }).end();
  }
  const server = tools(
    session.accounts?.[0].client ?? session.client,
    session.accounts?.[0].env ?? session.env,
    env.AUTH_MODE === 'paired'
      ? (cfg, action, args) =>
          ['search', 'read'].includes(action)
            ? ownerReads(cfg, action, args)
            : mail(cfg, action, args, limits)
      : undefined,
    env,
    undefined,
    session.accounts,
  );
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.once('close', () => server.close().catch(() => {}));
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}
