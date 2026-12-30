import { ownerEnv } from '../lib/browser-owner.js';
import { paired } from '../lib/pair.js';
import { metadata } from '../lib/auth.js';
export default async function resource(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!['paired', 'oauth'].includes(process.env.AUTH_MODE)) throw Error();
    const info =
      process.env.AUTH_MODE === 'paired'
        ? paired(await ownerEnv(process.env)).metadata
        : metadata(process.env);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(info));
  } catch {
    res.writeHead(404).end();
  }
}
