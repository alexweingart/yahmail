# Connect an Inbox in your browser

Use this guide for a fresh, single-owner deployment. A setup assistant with local file and hosting access can prepare the server and open the private setup file. A chat with no such tools can guide you, but a trusted operator still has to provision the host. Never send a mail key, signing key, setup file or approval request through chat. The public YahMail website hosts instructions only.

## What each assistant can do

After connecting the inbox, choose access separately on each assistant’s approval screen. Your host can require read-only access or enforce either filter. Review [provider restrictions](hosting.md#yahoo-developer-access), [privacy](../PRIVACY.md) and [permissions](consent.md) before retrieving mail. AT&T’s key guide explains authentication. It does not establish permission to send mail data to an AI provider. Continue only if permitted.

- **Read and write** is the suggested choice when you want to organize and send mail. It allows search, read, mark, move, archive, draft, send, reply and Trash. Actions can execute immediately. Check confirmation settings in your assistant.
- **Read only** allows search and reading. The underlying mail key still has wider access. Privacy filters start unchecked. This allows verification codes and financial messages to reach the assistant. Select either filter to block matching messages. Filters can miss sensitive content and do not control outgoing mail.

## Prepare the host

These steps are for the setup agent or host administrator. Ask before changing access. Use a trusted computer, a private source copy, Node 24, a dedicated stable HTTPS origin and a fresh production environment. Do not run an existing dashboard or unrelated scripts on this origin. Check host costs, private storage and outbound TLS to IMAP 993 and SMTP 465. Disable request body, query and cookie logging and apply edge limits. Keep previews separate.

1. On Vercel select Other, keep the repository build settings and attach a new private Blob store to production only. For [portable hosting](portable.md), follow the host-specific disk, TLS and service instructions. Use one instance and a private persistent SQLite volume. Replace the terminal pairing steps with this flow.
2. Run the following on the owner's computer from the source root, substituting the real origin and an unused private local path outside the repository. Do not use a synced or shared folder. The HTML file contains a bearer credential. Give the owner access on that device only. The command prints only the verifier and expiry to store as BROWSER_SETUP.

```sh
node scripts/browser-setup.js https://YOUR-HOST /private/path/Start-YahMail.html
```

3. In production settings, use these values. Generate PAIR_SECRET with a cryptographic random source, 32 bytes in lowercase hex. Pass it directly to the host's sensitive settings. Keep MAIL_USER sensitive too. For Yahoo use MAIL_MODE=yahoo. For AT&T use MAIL_MODE=att and the full @att.net address. Include PAIR_ACTIONS=native only if the owner wants to offer read/write. Omit it for enforced read-only. Leave MAIL_KEY, PAIR_PUBLIC_KEY, PAIR_ACTION_KEY and dashboard settings unset.

```dotenv
PUBLIC_ORIGIN=https://YOUR-HOST
AUTH_MODE=paired
PAIR_SECRET=REPLACE_WITH_RANDOM_HEX
BROWSER_SETUP=REPLACE_WITH_VERIFIER_AND_EXPIRY
MAIL_USER=REPLACE_WITH_ADDRESS
MAIL_MODE=att
MAIL_FOLDER=INBOX
HIDE_CODES=off
HIDE_FINANCIAL=off
PAIR_ACTIONS=native
```

4. Deploy. An anonymous visit to /api/setup must return 403. MCP and OAuth remain unavailable until setup completes. Open the owner's private file in their regular Chrome profile and hand over before credential entry. Do not inspect the file contents, clipboard, password fields, cookies or authenticated network traffic. If the user wants help obtaining a key, navigate to the official provider instructions, then let them generate and enter the key themselves.

## Optional setup card in ChatGPT or Claude

If your client supports interactive MCP apps, add your own `https://YOUR-HOST/api/onboarding` as a separate setup connector without authentication. Ask to open YahMail setup. This endpoint has one public tool, `yahmail_setup`. It cannot access the Inbox, save settings or collect keys. You can skip this connector and use the private form directly.

Open the private file in your regular browser first. The card links to the private inbox form. If your client opens a different browser profile, return to the original browser. Existing enrollments retain their saved limits.

New browser approvals include every selectable mail folder by default, including Sent, Drafts, Spam and Trash. Select **Limit to Inbox** under **Privacy filters** to restrict searches, reads and actions on existing messages to the Inbox. Sending, saving drafts and moving messages to another folder still depend on the approved write permissions. Existing connections keep their original scope. Hosts can enforce the Inbox limit with `HIDE_NON_INBOX=block`.

Search pages cover up to six folders at a time. Follow `nextCursor` until it is empty, or supply an exact folder name. Message IDs identify the folder as well as the message. Use them unchanged. Existing limits on writes to recent messages still apply.

Access tokens last up to 30 minutes. Clients can refresh them during the 30-day authorization period. After that, reconnect and approve again. Older messages remain searchable.

## Finish in your browser

1. Verify the domain in the private file and choose **Continue to private setup**. The file expires after 24 hours. The browser session lasts 30 minutes. Reopen the file if the session expires before saving.
2. Check the email address. Use **Help me get a key** for instructions or enter a dedicated key directly. Use a [secure mail key for AT&T](https://www.att.com/acctmgmt/myprofile/overview?flow=settings) or [app password for Yahoo](https://login.yahoo.com/account/security). Never use your regular password. Create your passkey and connect. The server opens the Inbox read-only without fetching messages or testing sends.
3. Delete the private setup file after success. Copy the server address. In ChatGPT, open Plugins → Add → Add custom MCP server. In Claude, open Your plugins → New → Add custom connector. Choose OAuth and automatic client registration. See [other compatible clients](clients.md) for local apps and hosted callbacks. Each service requires custom MCP access and its own approval.
4. Open YahMail → Connect if the approval screen didn’t open automatically. Check the assistant name, choose access and privacy filters, then confirm with your passkey. To change these choices, disconnect that assistant and reconnect. Older browser-key installations still need the original browser profile. Approve only your own request after reviewing the domain, client and listed permissions. Check the app's confirmation settings. For a first check, ask for the subject of a familiar message. Do not send or change mail as a test without explicit approval.

## Recovery and storage

New installations use a passkey with device verification. Only older installations use a browser signing key in IndexedDB. The server stores the encrypted mailbox credential, public key and access choice in private storage. The host can decrypt the record. Keep BROWSER_SETUP and PAIR_SECRET set after enrollment. Expiry blocks new enrollment without ending existing connections. Access tokens last up to 30 minutes and rotating refresh grants up to 30 days.

If the file leaks before enrollment or expires unused, generate another file, replace BROWSER_SETUP and redeploy. If the passkey or legacy browser key is lost, the credential changes or you need to change the access ceiling, disconnect the clients, revoke the old mail key, rotate PAIR_SECRET and BROWSER_SETUP, redeploy and enroll again. Remove obsolete deployments, encrypted records and backups according to your retention policy. Never restore a previous deployment to recover access without reviewing old grants. Existing terminal deployments can continue using [terminal pairing](paired.md).

## Direct credential links

- [Yahoo Account Security](https://login.yahoo.com/account/security) → **External connections** → **Create app password**. If Yahoo redirects to AT&T, use a private window for this link and sign in with your Yahoo address. Keep setup open in your regular browser. [Yahoo availability and help](https://help.yahoo.com/kb/account/sln15241.html).
- [AT&T Settings](https://www.att.com/acctmgmt/myprofile/overview?flow=settings) → **Email account** → **Add a secure mail key**. Check the selected address before creating anything.

Enter credentials only on your own verified deployment. Keep them out of chat.
