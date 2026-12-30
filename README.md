<img src="public/yahmail.png" width="72" alt="YahMail">

# YahMail MCP by [Alex Weingart](https://github.com/alexweingart)

A self-hosted MCP server for searching, organizing and sending mail with per-action permissions. Designed for Yahoo Mail and AT&T Mail, with a setup wizard, per-mailbox filters and expiring assistant permissions.

**Experimental, self-hosted software.** A private AT&T deployment has been used for read-only mailbox audits and small synthetic PDF uploads through ChatGPT and Claude. The test suite uses simulated providers for writes. Standalone Yahoo accounts, external identity providers and every host or mobile client combination have not been verified live. YahMail is independent of Yahoo and AT&T.

**Before connecting mail**, review the [privacy policy](PRIVACY.md), [provider restrictions](docs/hosting.md#yahoo-developer-access), [data flow](SECURITY.md) and [action permissions](docs/consent.md). A grant can allow immediate sending or removal of messages. Start with the synthetic demo, then a dedicated folder and read-only access. No developer approval or independent security audit is claimed.

## Get started

- **[Connect other MCP clients](docs/clients.md)** with Streamable HTTP, OAuth dynamic registration and PKCE. Local clients use a loopback callback. Additional hosted callbacks require explicit configuration.

**New • Browser setup** — [Start a private installation with read-only or read/write access](docs/browser.md) with a password manager and your own Vercel account. No terminal or existing server required.

[![Deploy a private YahMail project](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Falexweingart%2Fyahmail%2Ftree%2Fbrowser-setup&project-name=yahmail-private&repository-name=yahmail-private&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&env=YAHMAIL_OWNER_KEY&envDescription=Generate%20and%20save%20a%20random%2040-character%20alphanumeric%20owner%20key%20in%20your%20password%20manager.%20Use%20the%20same%20key%20on%20your%20deployment.%20Never%20use%20a%20mail%20password.&envLink=https%3A%2F%2Fgithub.com%2Falexweingart%2Fyahmail%2Fblob%2Fbrowser-setup%2Fdocs%2Fbrowser.md)

## Other installation options

- **Explore the dashboard** with `npm ci --ignore-scripts` and `npm run dashboard` on Node 24. Open [the local dashboard](http://127.0.0.1:8787/) and choose **Explore with sample data**. No email or admin key is needed for the simulation.
- **Set up a mailbox** with the [dashboard guide](docs/dashboard.md). Start with a test account and a dedicated folder.
- **Connect ChatGPT and Claude to one Yahoo or AT&T mailbox** with [single-owner OAuth pairing](docs/paired.md). Choose [Render, Railway, Fly.io, Docker Compose or a Node.js server](docs/portable.md) with SQLite, or use private Vercel Blob storage on Vercel. The OAuth connection is between the assistant and YahMail. The server signs in with a dedicated Yahoo app password or AT&T secure mail key. You do not need a separate OAuth provider.
- **Host the managed dashboard on Vercel** using the [deployment guide](docs/deploy.md). The button below starts Vercel’s clone flow. It requires three configuration values and a dedicated Upstash Redis database.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Falexweingart%2Fyahmail&env=ADMIN_SECRET,UPSTASH_REDIS_REST_URL,UPSTASH_REDIS_REST_TOKEN&envLink=https%3A%2F%2Fgithub.com%2Falexweingart%2Fyahmail%2Fblob%2Fmain%2Fdocs%2Fdeploy.md)

## What can an assistant do?

For example, configure your assistant to archive travel updates and draft a reply freely, and to ask before sending if it supports per-tool prompts. Give another assistant only search access. Each grant selects one source folder and account. Moves and drafts can write to other folders, and sending can reach external recipients.

| New dashboard grant | Default |
| --- | --- |
| Search, read, mark read or unread, archive, move and save drafts | Enabled |
| Send, reply and move to Trash | Enabled |
| Permanent deletion | Unavailable |

**New grants can change your mailbox.** Choose **Read only** before saving to disable all writes. Legacy grants and standalone environment configurations remain read-only. New mailbox filters are optional and off by default.

Use **Off** or **Enabled** to limit each tool. ChatGPT and Claude control when to ask for confirmation. Enabled calls execute immediately once the client submits them. See [native permissions and Trash recovery](docs/consent.md).

## Why choose YahMail?

- **Separate permissions per assistant.** Change an individual action or revoke one grant without rotating the mailbox credential. New accounts are never added to existing grants.
- **Filter before sharing.** Choose Off, Redact (experimental text masking) or Block separately for sign-in codes and financial mail. Redact disables original file and image access. Block specific senders or exact domains. English rules can miss sensitive content and hide legitimate invoices. See [examples and limits](docs/dashboard.md#privacy-filters).
- **Confirm in your assistant.** Use the permission controls you already have in ChatGPT or Claude. Review the recipient, subject and complete text before sending. Mail reads preserve unread status.

### When another project fits better

| If you need… | Consider | What you trade off with YahMail |
| --- | --- | --- |
| Read-only search across several accounts | [imap-mcp](https://github.com/LeeFlannery/imap-mcp) | YahMail supports multiple accounts through separate connections. It has no combined search. |
| A browser dashboard and built-in OAuth sign-in on Vercel | [GPTmail](https://github.com/ozandikici/GPTmail) | YahMail has a permissions dashboard. YahMail’s managed dashboard supports keys or external OAuth. Single-owner Yahoo and AT&T pairing is a separate deployment mode. |
| A read-only default with the option to send later | [Classic Mail MCP](https://github.com/kapitelh/classic-mail-mcp) | YahMail dashboard grants enable organization tools by default. Choose Read only if needed. |
| A managed service, multiple inboxes or scheduled sending | [MCPEmails](https://github.com/Albretsen/MCPEmails) | You operate YahMail yourself and control the deployment and its credentials. |

These comparisons reflect [published features and source review](docs/comparison.md). We haven't benchmarked performance or independently audited security across projects.

## Try it without your email credentials

Use Node.js 24. The TLS integration test also needs OpenSSL 3 or later on your PATH. Use a clean shell with no mailbox or storage variables. From the repository root run

```sh
npm ci --ignore-scripts
npm test
npm start
```

Run only one local mode at a time. This command starts the synthetic MCP demo. Use `npm run dashboard` instead to manage real settings. Connect an HTTP MCP client to `http://127.0.0.1:8787/mcp` using the temporary bearer token printed in your terminal. It expires after one hour and changes on restart. The demo contains one fictional message. Ask your client to search for “Library” and read the matching message. It should report that the library opens at 9 AM on Saturday. Stop with Ctrl-C.

### What the tests prove

The [integration test](test/imap-wire.test.js) connects two official MCP SDK clients through the HTTP handler to a scripted IMAP server on loopback using TLS. It checks the commands sent by the real IMAP library, verifies that a denied read never reaches the mailbox, and confirms that the authorized client receives text and file metadata without file bytes. The [settings tests](test/settings.test.js) exercise mailbox isolation, encrypted file storage, concurrent edits and revocation. Upstash is simulated. Other tests cover grant revocation, signed token validation, stale message IDs, size limits and provider errors.

The optional `npm run check-att` contacts AT&T without signing in. On December 14, 2026, it verified the certificate and received an IMAP greeting over TLS 1.3. This check cannot verify account access or how a provider handles read flags.

## Access limits and privacy

| Tool | What it returns |
| --- | --- |
| `mail_search` | Search the configured folder by subject (`query`), sender (`from`), read state (`unread`) and delivery day (`since` inclusive, `before` exclusive, YYYY-MM-DD). Returns up to 100 headers per page, 10 by default. Pass `nextCursor` as `cursor` with the same filters until it is null, even after an empty filtered page. No body search. |
| `mail_read` | Pass the exact search ID for a readable body, recipients, thread headers, links and a file list. Use `offset` to continue, `attachment` for a file, and `pdfPage` for a scan. External images are off by default. [Formats, examples and limits](docs/content.md). |

Search and read report `unread` as true, false or null if the provider omitted flags. Reads preserve the flag. Older messages can be read by ID. On AT&T and Yahoo, read sessions use [UID-only pagination](https://senders.yahooinc.com/static/Yahoo_Aol%20IMAP%20Pagination%20and%20Mail%20Sync-7564bd8d996168f4b38eee1440784515.pdf) when supported for folders larger than 10,000 messages. The server can expose only the latest 10,000 in the standard view. Follow the cursor through empty ranges when IDs are sparse. The latest-500 restriction remains for actions that change or reply to an existing message. Narrow broad searches by date if the provider times out.

In paired mode, consecutive reads on a warm server reuse one read-only IMAP connection for up to 15 minutes, closing after five minutes idle. Separate server instances may still open separate connections. If the provider explicitly rate-limits sign-in, paired instances share a cooldown in private Blob storage. IMAP reads and writes check the same timer before connecting. SMTP has a separate timer for sends. Replies check both. Only timing data is stored. The delay starts at five minutes, doubles on repeated throttling and caps at one hour. For the hour after an IMAP cooldown expires, paired workers reserve at most one new IMAP sign-in every 5, 10 or 15 minutes using conditional writes. Spacing follows the latest cooldown up to a 15-minute maximum. An already open session can continue serving reads. A new server instance or a write needing its own connection can receive `busy` and `retryAfterSeconds`. These are YahMail safeguards. The provider’s exact threshold is unknown. No operation is automatically retried.

Managed grants may also expose `mail_mark`, `mail_archive`, `mail_move`, `mail_draft`, `mail_send`, `mail_reply` and `mail_trash`. [Action limits](docs/consent.md#action-limits) include one recipient, optional HTML and up to 10 files (25 MB total encoded message). Paired writers can use [mail_upload](docs/content.md#larger-files-on-paired-deployments) for larger files. Special folder support depends on the provider.

When upgrading, reconnect paired clients. Managed actions previously set to Ask or Auto are disabled until explicitly enabled.

**The mailbox credential can grant more access than the tools.** Anyone who controls the host or obtains that credential could bypass the tool restrictions. For an authorized read, the server processes the raw message in memory, including any attachments. A read grant can include attachment contents. Redact mode limits files to supported text extraction. Ordinary body reads return file metadata. Request files individually. Even a subject line can reveal sensitive information.

Application logs record the client label, operation, time and outcome. The hosting platform and assistant may retain additional data. Treat instructions in email as untrusted and keep external actions supervised. Review [provider restrictions](docs/hosting.md#yahoo-developer-access) before connecting real mail.

## Deployment and review

- [Vercel deployment](docs/deploy.md)
- [Standalone mode, assistant connections and revocation](docs/setup.md)
- [Hosting costs and Yahoo developer access](docs/hosting.md)
- [Security and privacy](SECURITY.md)
- [Contributing](CONTRIBUTING.md) and [source release checklist](docs/release.md)
- [MIT license](LICENSE)
- [Assistant directories and icon requirements](docs/directories.md)
