export function sendPairingPage(res, heading, content, status = 200) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://chatgpt.com/connector_platform_oauth_redirect https://claude.ai/api/mcp/auth_callback",
  );
  return res
    .writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
    .end(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${heading} | YahMail</title>
<style>
  :root { color-scheme: light dark; font: 100%/1.6 system-ui, sans-serif; }
  body { margin: 0; padding: clamp(1.25rem, 6vw, 4rem); background: light-dark(#f5f1fa, #1a1722); }
  main { max-width: 36rem; margin: auto; padding: clamp(1.2rem, 5vw, 2.5rem);
    background: Canvas; color: CanvasText; border: 1px solid light-dark(#ddd6e8, #54485f); border-radius: 1.25rem; }
  h1 { line-height: 1.15; letter-spacing: -.035em; margin: .35rem 0 1rem; }
  .brand { font-weight: 750; color: light-dark(#51337d, #d6baf7); }
  li { margin-bottom: .85rem; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; padding: .75rem; border-radius: .5rem;
    background: light-dark(#f5f1fa, #292334); user-select: all; }
  button { font: inherit; font-weight: 650; cursor: pointer; color: white; background: #51337d;
    border: 0; border-radius: .5rem; padding: .65rem 1rem; }
  a { color: LinkText; }
</style>
</head>
<body><main><div class="brand">YahMail</div><h1>${heading}</h1>${content}</main></body>
</html>`);
}

export function approvalSteps(name, id, action, button) {
  return `<ol>
<li>In your YahMail pairing terminal, paste this line and press Enter:
<pre>${name} ${id}</pre></li>
<li>Wait for the terminal to confirm approval. Then return here and continue within ten minutes.</li>
</ol><form method="post" action="${action}"><button>${button}</button></form>`;
}
