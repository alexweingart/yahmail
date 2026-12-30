import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { readFileSync } from 'node:fs';
const uri = 'ui://yahmail/connect-v1.html';
const mimeType = 'text/html;profile=mcp-app';

// Deliberately isolated from the authenticated mail endpoint. No storage,
// credential entry, mailbox identity or mailbox tools on this transport.
export function onboarding(origin, options = {}) {
  if (
    !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(origin) ||
    new URL(origin).origin !== origin
  )
    throw Error();
  const server = new McpServer({ name: 'yahmail-setup', version: '1.0.0' });
  const ui = { resourceUri: uri };
  server.registerResource('Connect YahMail', uri, { mimeType }, async () => ({
    contents: [
      {
        uri,
        mimeType,
        text: readFileSync(new URL('../lib/card.html', import.meta.url), 'utf8')
          .replaceAll('SERVER_ORIGIN', origin)
          .replace('ACCESS_MODE', options.write ? 'write' : 'read')
          .replace('LOCK_CODES', options.codes ? 'checked disabled' : '')
          .replace(
            'LOCK_FINANCIAL',
            options.financial ? 'checked disabled' : '',
          ),
        _meta: {
          ui: {
            csp: {
              connectDomains: [],
              resourceDomains: [],
              redirectDomains: [origin],
            },
            prefersBorder: true,
          },
        },
      },
    ],
  }));
  server.registerTool(
    'yahmail_setup',
    {
      title: 'Set up YahMail',
      description:
        'Choose mailbox permissions and privacy filters. Never provide credentials here. Finish in the private browser form.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      _meta: { ui, 'openai/outputTemplate': uri },
    },
    async () => ({
      content: [
        {
          type: 'text',
          text: 'Select your preferences, then open the secure form in your regular browser. If the card is unavailable, use the private setup file. Never enter a key in chat.',
        },
      ],
      _meta: { ui },
    }),
  );
  return server;
}
export default async function handler(req, res) {
  const env = process.env;
  res.setHeader('Cache-Control', 'no-store');
  if (
    !env.BROWSER_SETUP ||
    env.AUTH_MODE !== 'paired' ||
    'https://' + req.headers.host !== env.PUBLIC_ORIGIN
  )
    return res.writeHead(404).end();
  if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
  if (req.headers.origin && req.headers.origin !== env.PUBLIC_ORIGIN)
    return res.writeHead(403).end();
  if (Number(req.headers['content-length']) > 16384)
    return res.writeHead(413).end();
  const server = onboarding(env.PUBLIC_ORIGIN, {
    write: env.PAIR_ACTIONS === 'native',
    codes: env.HIDE_CODES === 'block',
    financial: env.HIDE_FINANCIAL === 'block',
  });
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
