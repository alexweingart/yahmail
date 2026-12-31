# Pair an MCP client with Yahoo or AT&T Mail

For Codex CLI, local apps and other hosted assistants, see [compatible MCP clients](clients.md).

**[Browser setup](browser.md)** offers Vercel identity sign-in or passkey-only enrollment. Vercel sign-in uses only the openid scope. The guide exchanges the authorization code, checks the ID token and discards the access token. On the first visit, the guide uses the original browser key to sign a short-lived proof for the generated production domain, account binding and browser tab. The deployment accepts it once to start mailbox setup. Later Vercel sign-ins require a fresh identity assertion tied to the domain, request and original account. The public installer setting includes a salted hash of the Vercel account ID. This verifies identity, not team roles or project permissions. Previously registered backup passkeys remain valid. The guide never receives mailbox credentials. The website stores a temporary installation signing key in your browser, usable for 24 hours. The deployment link contains the public key and, for Vercel sign-in, the account hash. Your production server generates a random encryption key and keeps it in the same private Blob store as the encrypted mailbox. Anyone with full store access can recover the credential. Restrict storage to trusted production code and administrators. Older installations still require their owner key. Your private Blob store retains the encrypted mailbox address and dedicated credential until you remove the record or store. The server decrypts them to access your inbox. The legacy terminal helper instructions below apply only to manual deployments.


Use one private deployment per mailbox. YahMail issues separate OAuth grants to ChatGPT and Claude. The server signs in to the mail provider with a dedicated credential. This setup needs no external OAuth service. It does not use Yahoo's OAuth sign-in page.

For **Render, Railway, Fly.io, Docker Compose or plain Node.js**, start with the [portable setup](portable.md). It replaces steps 1–3 below and uses SQLite on a persistent disk instead of Vercel Blob. The pairing and permission steps are the same.

## Connect a mailbox

For live mail, use `MAIL_MODE=auto` to recognize @att.net, @yahoo.com, @ymail.com and @rocketmail.com from `MAIL_USER`. Other domains require an explicit supported provider below. Keep `demo` for fictional mail.

| Mail service | `MAIL_MODE` | `MAIL_USER` | `MAIL_KEY` |
| --- | --- | --- | --- |
| Standalone Yahoo Mail | `yahoo` | Full Yahoo Mail address | [Yahoo app password](https://help.yahoo.com/kb/SLN15241.html) |
| AT&T Mail | `att` | Full `@att.net` address | [AT&T secure mail key](https://www.att.com/support/article/email-support/KM1240308/) |

For Yahoo, open Account Security → External connections → Create app password. Give it a distinct name such as YahMail. Some accounts cannot generate an app password. If unavailable, stay in demo mode. Never use your normal password. For an AT&T address, select AT&T even if you read mail on Yahoo's website.

Review [provider restrictions](hosting.md#yahoo-developer-access) and [data handling](../SECURITY.md) before connecting. The provider credential can access more mail than the assistant grant. Store it only in the production environment. Never paste it into a chat, Git, the pairing terminal or assistant settings.

## Deploy and test with fictional mail

1. Make a private copy of the source and import it into Vercel. Use Node.js 24, the Other framework preset and the repository root. Keep the included rewrites. Use a stable production HTTPS origin that you control. This mode uses a private Vercel Blob store instead of the dashboard database. Connect an empty private store to production only. Keep its token private.
2. On a trusted computer with Node.js 24, run `node scripts/pair.js https://YOUR-HOST` from the source directory. Replace the example origin with yours, without a trailing slash. Keep the terminal open. The helper prints a public key and keeps its private signing key in memory.
3. Set the following production variables and redeploy. Generate `PAIR_SECRET` locally with `openssl rand -hex 32` and mark it sensitive. Omit dashboard secrets and action settings.

```dotenv
PUBLIC_ORIGIN=https://YOUR-HOST
AUTH_MODE=paired
MAIL_MODE=demo
PAIR_PUBLIC_KEY=<public value printed by the pairing helper>
PAIR_SECRET=<64 lowercase hex characters>
```

4. Add your own `https://YOUR-HOST/mcp` URL in each assistant. Choose OAuth with dynamic client registration. Leave fixed client credentials empty.
   - [ChatGPT web](https://developers.openai.com/api/docs/guides/custom-mcp-server) — Open Plugins → + → Add custom MCP server. Create and install the plugin. Availability depends on account and workspace permissions.
   - [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) — Open Your plugins → New → Add custom connector. Paste the URL. Select OAuth and Automatic registration (DCR), then connect.
5. Verify the client, origin and access on the approval page. Copy only the request line starting with `chatgpt` or `claude` into your running terminal. After a 200 response, approve in that same browser within ten minutes. Never sign a request someone sent you. Ask each assistant to find the fictional library message.

## Connect real mail read-only

1. In webmail create a top-level folder named `YahMail Test` and add one harmless unread message. Set `MAIL_MODE`, `MAIL_USER` and `MAIL_KEY` from the table. Mark the user and key sensitive. Set `MAIL_FOLDER=YahMail Test`, `HIDE_CODES=block` and `HIDE_FINANCIAL=block`. Redeploy.
2. Add the connection again in each assistant. Switching from demo to a mailbox changes the OAuth registration. If the client reuses a stale registration, remove the old custom connection and recreate it. Confirm the provider and folder before signing. Ask for the unread message and verify in webmail that it stays unread.
3. To expand access, set `MAIL_FOLDER=INBOX` and `PAIR_REGISTRATION_FOLDER=YahMail Test` to preserve the original client registration. Redeploy and authorize each assistant again. The filters also accept `off` or `redact`. See [redaction limitations](dashboard.md#privacy-filters). Legacy `true` and `false` mean block and off. Changing their spelling also changes the grant.
4. Close the terminal when finished. The computer can stay off after pairing. Access tokens last up to 30 minutes. Rotating refresh grants expire after 30 days. To pair again after closing the helper, generate a fresh public key, update the deployment and reconnect both clients.

## Optional INBOX actions for either provider

Keep the original registration key and folder settings. Run the pairing helper again. Use its newly printed public value for `PAIR_ACTION_KEY` and set `PAIR_ACTIONS=native`. Redeploy and reconnect each client. Sign only the request for the actions you intend to grant. Refreshing a read-only grant cannot add writes. Close the helper when finished.

Set [confirmation preferences](consent.md) in each assistant. All authorized actions can execute immediately. The test folder always stays read-only. Private Blob or the portable SQLite database stores approval, redemption and revocation markers, cooldown state and [temporary encrypted uploads](content.md#larger-files-on-paired-deployments). Monitor usage and keep the store available.

## Revoke access

Remove `PAIR_ACTIONS` and redeploy to reject action grants. Changing the action verification key also invalidates action grants. The revocation endpoint accepts a refresh or access token and invalidates its grant family. Disconnecting in a client may only remove its local credentials. Protect old deployments and revoke the app password at Yahoo or secure mail key at AT&T to cut off provider access across deployments.
