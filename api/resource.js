import { runtime } from '../lib/browser.js';
import { paired } from '../lib/pair.js';
import { metadata } from '../lib/auth.js';
export default async function resource(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const env = process.env.YAHMAIL_OWNER_KEY ? await runtime(req) : process.env;
    if (!['paired', 'oauth'].includes(env.AUTH_MODE)) throw Error();
    const info =
      env.AUTH_MODE === 'paired'
        ? paired(env).metadata
        : metadata(env);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(info));
  } catch {
    res.writeHead(404).end();
  }
}
