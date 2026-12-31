import { randomBytes } from 'node:crypto';
export function sendPairingPage(res, heading, content, status = 200, destination = '') {
  const nonce = randomBytes(16).toString('base64');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'nonce-" + nonce + "'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' " + destination,
  );
  return res
    .writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
    .end(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${heading} | YahMail</title>
<style nonce="${nonce}">
  :root { font: 15px/1.45 system-ui,sans-serif; color: #241f39; background: #f7f7fc; }
  body { margin: 0; padding: clamp(12px,4vh,48px) 12px; }
  main { max-width: 480px; margin: auto; padding: clamp(18px,4vw,34px); overflow-wrap: anywhere;
    background: white; border: 1px solid #deddef; border-radius: 20px; box-shadow: 0 6px 24px #38227608; }
  .brand { display:flex; align-items:center; gap:8px; font-weight:750; color:#5636bd; }
  .brand svg { width:32px; height:32px; stroke:none; }
  h1 { font-size:clamp(23px,4vw,29px); line-height:1.15; letter-spacing:-.045em; margin:18px 0 8px; }
  .context,p,footer,.filters,.row { color:#5c5875; }
  section { margin:20px 0 12px; border:1px solid #e3e1f1; border-radius:14px; }
  .row { display:flex; gap:12px; padding:12px 15px; font-size:14px; }
  .row + .row { border-top:1px solid #eeedf6; }
  svg { width:19px; height:19px; flex:none; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linejoin:round; color:#5838c1; }
  strong,b { color:#241f39; }
  .filters,footer { font-size:13px; text-align:center; }
  p { margin:16px 0; font-size:14px; }
  label { display:flex; align-items:flex-start; gap:10px; color:#241f39; font-weight:600; }
  label:has(input[type=password]) { display:block; }
  [role=alert] { color:#97233a; }
  li { margin-bottom: .85rem; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; padding: .75rem; border-radius: .5rem;
    background: #f5f1fa; user-select: all; }
  button { width:100%; font:inherit; font-weight:650; cursor:pointer; color:white; background:#5636bd;
    border:0; border-radius:10px; padding:12px; }
  button:hover { background:#42249c; }
  button + button { margin-top:8px; background:white; color:#5636bd; border:1px solid #deddef; }
  button + button:hover { background:#f7f7fc; }
  footer,details { margin-top:16px; }
  a,summary { color:#5636bd; cursor:pointer; }
  fieldset { border:0; padding:0; margin:18px 0 0; min-width:0; display:flex; flex-wrap:wrap; gap:8px 16px; }
  legend { padding:0; margin-bottom:8px; font-weight:700; }
  fieldset label { font-size:14px; font-weight:500; align-items:center; gap:7px; cursor:pointer; }
  input { accent-color:#5636bd; margin:0; }
  input[type=password] { display:block; width:100%; box-sizing:border-box; padding:12px; margin:6px 0 16px; border:1px solid #999; border-radius:8px; }
  .privacy { display:grid; grid-template-columns:minmax(0,1fr); gap:8px; }
  .privacy input { width:16px; height:16px; flex:none; }
  .access label { flex:1 0 auto; padding:9px 12px; border:1px solid #deddef; border-radius:10px; font-weight:600; }
  .access label:has(:checked) { border-color:#6743db; color:#4625ac; background:#f5f2ff; }
  .access + section { margin:10px 0; }
  [data-actions] .row { border-top:1px solid #eeedf6; }
  form[data-choices] .row { padding:9px 12px; }
  form[data-choices] footer { margin-top:10px; }
  button:disabled { opacity:.6; cursor:default; }
  [hidden], [role=alert]:empty { display:none; }
</style>
</head>
<body><main><div class="brand"><svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 512 512">
<rect width="512" height="512" rx="128" fill="#251a43"/>
<path fill="#eae5fc" d="M82 132Q79 120 93 125L267 210 231 295 127 242Q115 236 112 225Z"/>
<path fill="#6743cb" d="M189 410 231 292 328 256 286 359Q281 372 270 377L199 419Q184 426 189 410Z"/>
<path fill="#a894f4" d="M230 294 263 209 425 101Q440 92 435 110L389 228Q385 239 373 246L190 406Z"/>
</svg>YahMail</div><h1>${heading}</h1>${content}</main></body>
</html>`);
}

export function approvalSteps(name, id, action, button) {
  return `<ol>
<li>In your YahMail pairing terminal, paste this line and press Enter:
<pre>${name} ${id}</pre></li>
<li>Wait for the terminal to confirm approval. Then return here and continue within ten minutes.</li>
</ol><form method="post" action="${action}"><button>${button}</button></form>`;
}

export function permissionRows(scope) {
  const allowed = new Set(scope.split(' '));
  const rows = [
    ['Read', 'M3 5h18v14H3z M3 6l9 7 9-7', {
      search: 'Search message headers', read: 'Read message bodies',
    }],
    ['Organize', 'M2 6V4h7l3 3h10v13H2z', {
      mark: 'Mark as read or unread', move: 'Move', archive: 'Archive', trash: 'Move to Trash',
    }],
    ['Write', 'M4 16L17 3l4 4L8 20l-5 1z M14 6l4 4', {
      draft: 'Save drafts', send: 'Send mail', reply: 'Reply',
    }],
  ];
  return rows.map(([title, path, names]) => {
    const items = Object.entries(names).filter(([key]) => allowed.has('mail.' + key)).map(([,text]) => text);
    if (!items.length) return '';
    return `<div class="row"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>
      <div><strong>${title}</strong><div>${items.join(' · ')}</div></div></div>`;
  }).join('');
}
