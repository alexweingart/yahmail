# Single-owner OAuth pairing

This experimental mode gives ChatGPT and Claude separate read-only grants by default. Optional actions require new consent. The assistant handles confirmation. Each client registers a callback and uses S256 PKCE. The server accepts the exact [ChatGPT stable callback](https://developers.openai.com/plugins/build/auth) and [Claude callback](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). The Mac signs the specific browser request during setup. Running the Mac is unnecessary after pairing.

1. Connect an empty private Vercel Blob store to production only. Keep its token private. It stores one-time markers for approval, redemption and revocation. Rotating tokens use one write per refresh. Grants that can compose mail also support [encrypted temporary uploads](content.md#larger-files-on-paired-deployments) in this store. Monitor usage and keep the store available.
2. Set a production-only sensitive PAIR_SECRET containing 32 cryptographically random bytes in lowercase hex. Run `node scripts/pair.js https://YOUR-HOST` and set PAIR_PUBLIC_KEY to the public value printed. Keep the terminal open. Set PUBLIC_ORIGIN to that exact origin, AUTH_MODE to paired and MAIL_MODE to demo. Deploy without dashboard secrets.
3. Register the HTTPS /mcp URL with OAuth and automatic client registration. Verify the account, exact host, folder and client. Copy only the request line from the approval page you opened into the terminal. A 200 response lets you complete approval in that browser within ten minutes. Never approve a request someone sent you.
4. For AT&T, use MAIL_MODE=att with production-only sensitive MAIL_USER and MAIL_KEY, MAIL_FOLDER set to YahMail Test or INBOX, and explicit `off`, `redact` or `block` values for HIDE_CODES and HIDE_FINANCIAL. Existing `true` (Block) and `false` (Off) values remain valid. Changing even the spelling of a paired value changes the OAuth binding. Start with the test folder and both filters set to Block. See [Redact limitations](dashboard.md#privacy-filters). The underlying provider credential has wider access. Mail returned to an assistant is subject to its data policies.
5. A policy or public key change invalidates grants on that deployment. When switching folders, set PAIR_REGISTRATION_FOLDER to the original folder to keep the client registration only. New approval is still required. Reconnect each client. Exit the pairing terminal to discard the ephemeral private key. Access tokens last up to 30 minutes and rotating refresh grants expire after 30 days. To pair again with a new signing key, redeploy and reconnect both clients. Protect old deployments, restrict deployment rights and apply edge rate limits.

The revocation endpoint accepts a refresh or access token and invalidates the grant family. Disconnecting in a client may only remove its local credentials. To cut off mail access across deployments, revoke the dedicated key at AT&T.

## Optional INBOX actions for an AT&T owner

Keep the original registration key and folder. Run the pairing helper again, set `PAIR_ACTION_KEY` to its new public key and set `PAIR_ACTIONS=native`. Deploy and reconnect each client. Check the actions before signing. Refreshing a read-only grant cannot add writes. Close the pairing helper when finished.

Set [confirmation preferences](consent.md) in each assistant. All authorized actions can execute immediately. Retire the old paired approval key when upgrading. Managed deployments still need their settings key.

Disable PAIR_ACTIONS and redeploy to reject action grants. Changing the action verification key also invalidates action grants. Paired deployments support one owner mailbox. Use managed deployments for multiple accounts.
