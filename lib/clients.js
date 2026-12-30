// Treat local and operator-configured callbacks as destinations, never as
// evidence of the app's identity. Do not display a self-reported client_name.
const builtins = new Map([
  ['https://chatgpt.com/connector_platform_oauth_redirect', 'chatgpt'],
  ['https://claude.ai/api/mcp/auth_callback', 'claude'],
]);
export const clientTitles = new Map([
  ['chatgpt', 'ChatGPT'],
  ['claude', 'Claude'],
  ['local', 'a local MCP client'],
  ['hosted', 'a hosted MCP client'],
]);

export function identifyCallback(uri, env) {
  if (builtins.has(uri)) return builtins.get(uri);
  if (typeof uri !== 'string' || uri.length > 384) return;
  // Only literal, canonical local addresses and approved callback paths.
  const local =
    /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9][0-9]{3,4})\/(?:callback|oauth\/callback|oauth2\/callback|mcp\/oauth\/callback)$/.exec(
      uri,
    );
  if (local && +local[1] >= 1024 && +local[1] <= 65535) return 'local';
  if (
    !/^https:\/\/[a-z0-9.-]+(?::[1-9][0-9]{0,4})?\/[A-Za-z0-9._~/-]*$/.test(uri)
  )
    return;
  if (
    !(env.PAIR_HTTPS_CALLBACKS || '')
      .split(',')
      .map((s) => s.trim())
      .includes(uri)
  )
    return;
  const url = new URL(uri);
  if (url.href === uri && url.origin !== env.PUBLIC_ORIGIN) return 'hosted';
}

export function clientNotice(name, uri) {
  if (name === 'local')
    return `<p>Only continue if you started this request in an app running on this computer. Check its return address <code>${uri}</code>. A local address does not identify the app.</p>`;
  if (name === 'hosted')
    return `<p>Check the return address against the client you chose <code>${uri}</code>.</p>`;
  return '';
}
