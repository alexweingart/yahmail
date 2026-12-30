# Connect another MCP client

Use the HTTPS address on your own deployment ending in `/mcp`. The public YahMail site is a guide. Each client must support Streamable HTTP, OAuth authorization code flow, dynamic client registration with a single return address, state and S256 PKCE. Leave fixed client credentials blank. Clients that require a client ID metadata document, a custom URI scheme, a token pasted into chat or a local stdio process cannot use this connection directly.

## Local apps

Start the connection on the same computer as your approval browser. For example, in Codex CLI configure your own URL, then sign in if prompted.

```sh
codex mcp add yahmail --url https://YOUR-HOST/mcp
codex mcp login yahmail --oauth-client-registration dcr
```

Check the domain, return address, permissions and filters on the approval page. A local address does not prove which application made the request. Approve only a request you just initiated. For browser setup use the browser profile that holds your signing key, or enter your installation owner key on your private domain if you used Vercel one-click. Advanced terminal pairing uses the request line labeled `local` or `hosted` instead of a product name.

Accepted HTTP loopback hosts are `127.0.0.1`, `[::1]` and `localhost`, with an explicit port from 1024 to 65535 and a path of `/callback`, `/oauth/callback`, `/oauth2/callback` or `/mcp/oauth/callback`. The complete registered URL must match at approval and token exchange. If a client changes ports, register it again. The [MCP Inspector callback formats](https://github.com/modelcontextprotocol/inspector/blob/main/clients/cli/README.md) and [Gemini CLI callback format](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md) use supported paths. Support for a callback alone does not guarantee a particular client version will work.

## Hosted assistants

ChatGPT and Claude have built-in callbacks. For another service, verify the exact callback in that provider’s official documentation. Only add a service you trust to receive mailbox data. Set `PAIR_HTTPS_CALLBACKS` in your private production environment and redeploy. For example, replace these placeholders with actual callbacks.

```dotenv
PAIR_HTTPS_CALLBACKS=https://assistant.example.org/oauth/callback,https://tools.example.org/return
```

Use canonical HTTPS addresses with a path. Wildcards, credentials, query strings and fragments are rejected. The server verifies the full URL against both the owner list and client registration. Removing a hosted address and redeploying disables its grants on the new deployment. Retire old deployments and disconnect the client as well.

## Check access

Start by listing tools. A read-only grant provides search and read. A write grant adds only the authorized actions. Check the client's confirmation controls before granting access to send, reply or Trash. If the client offers no prompts, writes can run immediately. Keep all keys and approval requests out of chat.
