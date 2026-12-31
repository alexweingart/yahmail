import {
  ownerCookie, displayCookie, displayProof, canDisplay,
  allowed,
  available,
  enroll,
} from '../lib/browser-owner.js';
import { optionsFor, register } from '../lib/guided-passkey.js';
import { verifyInbox } from '../lib/mail.js';
import { readFileSync } from 'node:fs';

export default async function setup(req, res) {
  const env = process.env;
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
  const end = (status, text = '') =>
    res
      .writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end(text);
  const blocked = () =>
    end(
      403,
      'Open your private YahMail setup file in the browser you will use to approve connections. If setup is complete, open your assistant instead.',
    );
  try {
    if (
      !env.BROWSER_SETUP ||
      'https://' + req.headers.host !== env.PUBLIC_ORIGIN ||
      req.url.includes('?')
    )
      return end(404);
    const mime = req.headers['content-type']?.split(';')[0];
    const cookie = (value, seconds) =>
      res.setHeader(
        'Set-Cookie',
        ownerCookie +
          '=' +
          value +
          '; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=' +
          seconds,
      );
    if (Number(req.headers['content-length']) > 16384) return end(413);
    if (req.method === 'POST' && mime === 'application/x-www-form-urlencoded') {
      const token =
        typeof req.body === 'string' || Buffer.isBuffer(req.body)
          ? new URLSearchParams(String(req.body)).get('launch')
          : req.body?.launch;
      if (!allowed(env, token) || !(await available(env))) return blocked();
      cookie(token, 1800);
      return res.writeHead(303, { Location: '/api/setup' }).end();
    }
    const token = req.headers.cookie
      ?.split(/; */)
      .find((s) => s.startsWith(ownerCookie + '='))
      ?.slice(ownerCookie.length + 1);
    if (req.method==='POST' && mime==='application/json' && req.headers.origin===env.PUBLIC_ORIGIN) {
      const input=typeof req.body==='string'||Buffer.isBuffer(req.body)?JSON.parse(String(req.body)):req.body;
      if (input?.action==='displayEmail') {
        const value=canDisplay(env,req.headers.cookie)?{email:env.MAIL_USER}:{};
        return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(value));
      }
    }
    if (!allowed(env, token)) return blocked();
    if (req.method === 'GET') {
      if (!(await available(env))) return blocked();
      const html = readFileSync(
        new URL('../lib/owner.html', import.meta.url),
        'utf8',
      )
        .replace('OWNER_ADDRESS', () =>
          env.MAIL_USER.replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('"', '&quot;'),
        )
        .replace('OWNER_MODE', env.MAIL_MODE);
      return res
        .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        .end(html);
    }
    if (
      req.method !== 'POST' ||
      mime !== 'application/json' ||
      req.headers.origin !== env.PUBLIC_ORIGIN
    )
      return blocked();
    const data =
      typeof req.body === 'string' || Buffer.isBuffer(req.body)
        ? JSON.parse(String(req.body))
        : req.body;
    if (data?.action === 'passkey') {
      if (!(await available(env))) return blocked();
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(await optionsFor(env,token)));
    }
    const { registration, ...values } = data;
    if (!registration || values.passkey || values.publicKey) return blocked();
    try { values.passkey = await register(env,token,registration); }
    catch { return end(400,'Passkey verification failed.'); }
    const status = await enroll(env, token, values, verifyInbox);
    if (status === 201) {
      const expires=Date.now()+1800000;
      res.setHeader('Set-Cookie',[
        ownerCookie+'=; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=0',
        displayCookie+'='+expires+'.'+displayProof(env,expires)+'; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age=1800',
      ]);
    }
    return end(status);
  } catch {
    return end(
      503,
      'Setup unavailable. Check private storage and the server configuration.',
    );
  }
}
