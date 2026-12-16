# Standalone configuration and assistant setup

For multiple mailboxes or visual grant management use the [dashboard](dashboard.md) and [managed deployment](deploy.md). Sections 1 and 2 below are the single-mailbox alternative. Keep ADMIN_SECRET, SETTINGS_FILE and Upstash variables unset in standalone mode.

The repository supplies Vercel Node functions and rewrites. No server, identity provider or mailbox is provisioned. Start with synthetic data.

## 1. Create one client grant per assistant

For a demo, use `AUTH_MODE=keys`. Run these commands locally after installing dependencies.

```sh
npm run grant -- codex search
npm run grant -- claude read
```

Each command saves a 30-day bearer token to a new private file under `.secrets/` and prints a JSON grant with its SHA-256 digest. Put the two objects in a JSON array for the `CLIENTS` environment variable. Give each assistant only its own raw token using its secure credential settings. The example gives Codex metadata only and Claude both tools. Never use a mailbox key as a client token. Keep secrets out of URLs and chat.

## 2. Configure Vercel

1. Choose a workspace whose administrators you trust. Import the reviewed repository as an Other project using Node 24. Leave the build command empty. Use the public directory for static files. The API uses the [Node runtime](https://vercel.com/docs/functions/runtimes/node-js) and a [30-second maximum](https://vercel.com/docs/functions/configuring-functions/duration).
2. Set production variables `MAIL_MODE=demo`, `AUTH_MODE=keys` and `CLIENTS`. Leave preview variables unset. No real mail credentials are needed. Deploy and use the stable HTTPS URL ending in `/mcp`. Protect previews and old deployments. If platform sign-in blocks remote clients, use a dedicated production endpoint with app authentication and keep other deployments protected.
3. Confirm a POST without credentials returns 401. Verify search, synthetic reading, denied reads and grant removal with each client. Apply rate limits at the platform edge before real mail. Check logs for accidental request or response capture.
4. For OAuth, replace the keys configuration with the settings below. Verify the whole sign-in flow, including revocation, before proceeding.

## External OAuth option

YahMail is an OAuth resource server. Use an external authorization server that supports MCP discovery, authorization code with S256 PKCE and resource indicators. Register each client and its exact callback URI there. Enforce MFA, owner-only access and short-lived tokens. Sign-in and refresh tokens are handled by that service.

| Setting | Required value |
| --- | --- |
| AUTH_MODE | oauth |
| PUBLIC_ORIGIN | Canonical HTTPS origin without a trailing slash |
| OAUTH_ISSUER | Exact HTTPS issuer from the provider |
| OAUTH_JWKS | Provider's HTTPS signing-key endpoint |
| OWNER_SUB | Immutable subject for the single allowed user |
| CLIENTS | `[{"name":"claude","id":"registered-client-id","read":true}]` |

The access token must be an RS256 or ES256 JWT with issuer, subject, audience equal to PUBLIC_ORIGIN plus /mcp, iat, exp, client_id and space-separated scope. Maximum age is one hour. Request mail.search and optionally mail.read. Managed grants can also request mail.mark, mail.archive, mail.move, mail.draft, mail.send, mail.reply and mail.trash. Each action needs both its scope and a permitted dashboard mode. Only allowlisted clients with both policy and scope can read bodies. Discovery uses `/.well-known/oauth-protected-resource/mcp`. Opaque tokens and providers without these claims require adaptation. The two authentication modes are mutually exclusive.

## Assistant setup

- [Codex](https://developers.openai.com/codex/mcp/) supports a remote HTTP server. For keys, configure a secure environment variable in the client process and add the following to its configuration. For OAuth, omit the bearer setting and use the client's login flow.

```toml
[mcp_servers.weingart-yahmail]
url = "https://YOUR-HOST/mcp"
bearer_token_env_var = "WEINGART_YAHMAIL_TOKEN"
```

- [Claude](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities) can add a custom connector on web or desktop. Enter the endpoint and use OAuth or a supported fixed Authorization header with Bearer followed by the client token. Test the same account on mobile. Claude connects from its cloud, so localhost is insufficient.
- [ChatGPT custom MCP](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) depends on workspace permissions and is web-only. [Codex Remote](https://developers.openai.com/blog/mastering-codex-remote-for-engineering) separately needs an online execution host. Hosting just this function does not provide one.

## 3. Enable a controlled test mailbox

Set `MAIL_MODE=yahoo` for Yahoo Mail. Standalone privacy defaults match the [dashboard](dashboard.md#privacy-filters). Configure exact addresses or @domains in comma-separated `BLOCKED_SENDERS`. Set `HIDE_CODES` and `HIDE_FINANCIAL` independently to `off`, `redact` or `block`. Legacy `true` means Block and `false` means Off. Upgrading standalone deployments that relied on the original implicit filters requires explicitly setting both values to true to retain that behavior.

Resolve provider permissions first. Use a test account with known messages. Store `MAIL_USER` (full address) and `MAIL_KEY` (dedicated app credential) as production-only sensitive variables. Set `MAIL_MODE=att` for @att.net, or `MAIL_MODE=imap` and `IMAP_HOST` for another provider. Set `MAIL_FOLDER` to a single approved folder, default INBOX. Test from the actual hosting region. Confirm read flags stay unchanged and only file metadata comes back until you request a specific file. For local testing use a private, ignored .env.local file with mode 0600 and run `node --env-file=.env.local local.js`. Local demo mode always generates its own temporary key.

## Disconnect

Remove the client from CLIENTS and restart or redeploy. Revoke the corresponding external OAuth grant if applicable. Protect or delete previous deployments because they can retain old environment variables. Verify the old token fails everywhere. For immediate mailbox-wide revocation, delete the dedicated key at AT&T. Rotate credentials after any suspected exposure.
