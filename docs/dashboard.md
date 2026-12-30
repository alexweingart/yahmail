# Mailbox dashboard

Run `npm ci --ignore-scripts` on Node 24, then `npm run dashboard`. Open [the local dashboard](http://127.0.0.1:8787/). For an always-available endpoint see [Vercel deployment](deploy.md).

**Explore with sample data** opens a temporary example in your tab. No account is contacted and no changes persist. The separate `npm start` demo serves a fictional MCP message.

## One-time AT&T check on macOS

Create an empty top-level folder named `YahMail Test`. Add one harmless sample message if you want to verify reading. With Apple Command Line Tools installed, run `npm run check-private -- you@att.net`. Your address is visible in shell history. Enter a dedicated [AT&T secure mail key](https://www.att.com/support/article/email-support/KM1240308/) only in the masked Mac prompt. Never put the key in chat or a command.

The local MCP client searches only that folder with code and financial filters enabled. It reads at most one result and prints status only. Filters can miss sensitive content. The check opens no listener, contacts no AI service and saves no mail credentials. It revokes its in-memory grant on exit, with a maximum grant lifetime of one day. **Delete the separate test key at AT&T after the check**, even if it fails. The provider key can access mail beyond this folder.

## Owner setup

1. On macOS, authenticate to start the local server, then unlock with the “Weingart Labs • YahMail MCP” item in Keychain Access. The local helper requires Apple Command Line Tools. On other systems use `.secrets/admin.key` locally, or your production `ADMIN_SECRET` on Vercel. Never send this key to an assistant. The browser keeps the dashboard session in memory and reloads after ten minutes without keyboard or pointer activity.
2. Select **Add mailbox**, enter your email address, and follow the provider link for a dedicated app password or secure mail key. Review [provider restrictions](hosting.md#yahoo-developer-access) first. YahMail recognizes @att.net, @yahoo.com, @ymail.com and @rocketmail.com locally. Confirm other Yahoo domains before continuing. Use a recognizable label and the exact folder name. For testing, use a folder containing only synthetic messages.
3. Step 3 offers optional filters, all off by default. Choose any you want and save. Saving does not contact the provider or validate credentials. The first search tests sign-in and folder access.
4. Select **Grant access** and use a unique name like `Claude-travel`. New grants enable all nine actions. Configure confirmation in each assistant before use. Select **Read only** and set Read messages to Off for search alone. See [consent settings](consent.md). Choose an expiry and save the one-time assistant key in the client’s secure credential settings. Use the [MCP endpoint](setup.md#assistant-setup) with that key. If you lose it, revoke the grant and create a replacement.
5. Under **Assistant access**, edit or revoke a grant. Revocation blocks subsequent authorized requests once the store reflects the update. It cannot cancel work already underway or remove content retained by an assistant. Revoke the provider credential for mailbox-wide disconnection.

The dashboard supports up to 20 mailbox entries and 100 grants per installation, subject to a 64 KiB request limit. Each entry selects one folder. Each grant selects one entry. Connect a second mailbox with a separate grant and client connection, where supported. Moves and drafts can target other folders in the same account. There is no cross-account search or automatic expansion of permissions. Changing the account or folder requires replacing the entry and issuing fresh grants. OAuth deployments need an independent registered client ID per grant and an [external authorization server](setup.md#external-oauth-option). Choose the authentication mode before the first save.

## Privacy filters

Rules apply to all grants on a mailbox entry. They leave the original mailbox unchanged. Choose one mode independently for sign-in and financial mail.

- **Off** leaves the category unfiltered.
- **Redact** (experimental) masks likely codes or financial values in search results, headers, bodies and extracted file text before paging. Both categories mask long runs of digits, so ordinary dates, IDs or addresses can also change. Sign-in redaction also masks mixed letter and number tokens. Financial redaction also targets currency amounts. A response includes `privacyMode: "redact"` so the assistant knows information may be missing.
- **Block** withholds matching messages. A blocked sender or a matching Block rule takes precedence over Redact.

When either category uses Redact, YahMail omits thread identifiers, attachment content IDs, HTTP links, remote and embedded images, rendered PDF pages and original file bytes for the entire mailbox. This also overrides trusted image hosts. Text extraction remains available for supported files. Redaction applies to information returned from mail. It does not edit outgoing mail, change recipients or sanitize files supplied by the user.

Redact can miss unusual formats, non-English text and secrets without recognizable cues. It has been tested with synthetic messages. The live audit measured which rules matched and did not establish redaction accuracy. Keep sensitive material outside the connected folder when disclosure would be unacceptable.

| Rule | Example | Default |
| --- | --- | --- |
| Sign-in messages | A subject mentioning a verification code, password reset or magic link | Off |
| Financial messages | A bank statement, payment notification, refund or invoice | Off |
| Sender list | `billing@example.com` blocks one address. `@example.com` blocks that exact domain, excluding subdomains. | Empty |

Search inspects sender fields and subjects only. A neutral subject like “Update” may appear even when the body contains a code. When a client requests the body, the server checks the headers again and checks the decoded text before truncation. A Block match returns a filtered status on read, even for an ID saved before a filter changed. Filtering happens after selecting the newest matches, so pages can be short or empty.

The server may receive sensitive text before filtering. It checks decoded body alternatives and extracted attachment text. It cannot screen pixels or arbitrary binary data. With Redact off, a read grant permits attachment retrieval. English phrase rules can miss codes, non-English text and unusual formats. They can also hide legitimate mail. For receipt workflows, consider a separate receipts folder with the financial filter disabled there. Consider enabling sign-in filtering. Use folder boundaries for material that must never reach the assistant.

## Storage and recovery

Dashboard settings include provider credentials, account details, filters and grant metadata. The server hashes assistant keys and encrypts the settings with AES-256-GCM using a key derived from the admin secret. Local settings live at `.secrets/settings.enc`. On Vercel the encrypted record lives in a dedicated Upstash store. The dashboard does not return mailbox passwords or stored key hashes.

Protect and back up the original admin key separately. **Replacing it without migrating the settings makes existing settings unreadable.** The macOS launcher migrates the local admin key into Keychain, verifies it before removing its plaintext copy and requires Mac authentication on launch. Keep the Keychain item and .secrets/keychain-id together when migrating computers. Other systems store the local key beside the encrypted settings. Encryption does not protect against someone with access to both, the running host or production deployment rights. A compromised credential can exceed the tool permissions. Keep secrets out of source control, deployment previews and chat.

Do not share the dashboard key with agents or apps.
