# Start with your own private YahMail

[Deploy your own copy on Vercel](https://yahmail.vercel.app/#deploy)

Connect your inboxes to ChatGPT, Claude or [another compatible MCP client](clients.md). No command line is needed. Start with a test mailbox. Review [provider restrictions](hosting.md#yahoo-developer-access) and [privacy](../PRIVACY.md) first. The provider must allow your intended use.

## 1. Create your project

- Sign in to Vercel and choose your own account and a private Git repository. Use a new project. Review any hosting or storage fees before continuing.
- Start from the [official guide](https://yahmail.vercel.app/#deploy) in a regular browser window. Click Deploy on Vercel yourself and sign in with the account you will use for this project. To skip identity linking, choose passkey-only setup before deploying. Never reuse a generated link or one sent by someone else. Your browser creates a temporary, non-exportable signing key. Its public half prefills `YAHMAIL_INSTALL_PUBLIC`. Leave it unchanged. If blank, restart from the guide.
- Under **Add Products**, choose **Add** next to Blob Store and confirm **Private** to unlock Deploy. Deploy, then open the production domain in the Vercel dashboard. If the store prompt is missing, use Storage → Create Database → Blob → Private, connect it to Production and redeploy. Keep secrets and storage restricted to trusted production code. Review access to your Vercel team and Git repository, including preview builds.

## 2. Connect your first mailbox

Check that the domain matches your own Vercel production project. For automatic setup, keep the generated project name and open the production site in the same browser profile within 24 hours. The browser briefly visits the guide to verify your installation and returns to **Which inbox do you use?** If prompted, choose **Sign in with Vercel**, confirm the domain and use the original account. Keep access to that account for later visits and approvals. For passkey-only setup, choose **Verify browser** and create your passkey. Then enter your email. Follow the link for a dedicated AT&T secure mail key or Yahoo app password. Never put any of these values in a chat, repository, URL or support ticket.

**Connect inbox** checks the dedicated credential automatically by opening the Inbox read-only over TLS. It checks access without downloading messages. Your project keeps the provider credential and mailbox address encrypted in private Blob storage. The project generates its own encryption key in the same private store. Anyone with full store access or control of production code can recover the mail credential. This setup does not create a shared mailbox service.

### Add another mailbox

On a current Vercel browser installation, open **Your mailboxes → Add another mailbox**. Enter the next address and its own dedicated mail credential on the private site. One private store holds all of these credentials. Keep separate deployments for different owners.

For an existing ChatGPT or Claude connection, select **Read only** or **Read and write** and choose privacy filters on **Share your new mailbox**. New shares start with **No access**. You can also skip this step. Open **Assistant access** beside an added address to grant, change or withdraw these extra permissions. They apply on the next server request and survive automatic renewal. Other approvals, including a second connection for the same app, remain separate.

If a connection predates this feature, ask the assistant to use YahMail once and refresh the list. If the assistant has cached the old tools, refresh its tools or start a new chat. Reconnect for a broader OAuth scope, a change to the original mailbox selections, an expired authorization or a different client. A read-only connection cannot gain write access through this screen.

Ask the assistant to list authorized mailboxes with `mail_accounts`. It can search each address separately and combine results. With multiple mailboxes, each mail action needs an explicit address.

New browser approvals include every selectable mail folder by default, including Sent, Drafts, Spam and Trash. Select **Limit to Inbox** under **Privacy filters** to restrict searches, reads and actions on existing messages to the Inbox. Sending, saving drafts and moving messages to another folder still depend on the approved write permissions. Existing connections keep their original scope. Hosts can enforce the Inbox limit with `HIDE_NON_INBOX=block`.

Search pages cover up to six folders at a time. Follow `nextCursor` until it is empty, or supply an exact folder name. Message IDs identify the folder as well as the message. Use them unchanged. Existing limits on writes to recent messages still apply.

Access tokens last up to 30 minutes. New per-connection approvals expire after 30 days without a successful token refresh. Each refresh starts another 30 days, including background refreshes. A client can therefore stay connected indefinitely. Previously approved connections keep their original expiration date. Older messages remain searchable.

### Refreshing and signing out

On Vercel, browser setup with Vercel sign-in or a passkey keeps you signed in on that browser for 24 hours. Refreshing does not extend this period. Unsaved fields clear on refresh. Returning to your private site opens **Your mailboxes**. Choose **Connect an assistant** for the server URL and instructions. Use **Sign out** on a shared device. This ends the YahMail browser session without signing you out of Vercel, erasing mailbox settings or disconnecting assistants. Each new connection still requires an explicit Allow click. A current Vercel session lets you finish on that screen. After it expires, a recognized deployment opens Vercel sign-in directly. A new browser or unknown deployment asks you to confirm the domain before signing in. Passkey-only installations still require your passkey.

## 3. Add your assistant

Choose your assistant on the final screen. ChatGPT opens with the server URL copied to your clipboard. **Add to Claude** opens a [prefilled connector form](https://claude.com/docs/connectors/building/directory-vs-custom#share-an-install-link). Check the server address and continue. If either shortcut fails, copy your URL and follow the manual steps below.

- [ChatGPT Plugins](https://chatgpt.com/plugins) → Add → Add custom MCP server. Name it YahMail, paste the URL, choose OAuth and select **Create as a plugin**. Open **YahMail → Connect → Continue to YahMail**.
- [Claude plugins](https://claude.ai/plugins/yours) → New → Add custom connector. Paste the URL and select Continue. Use OAuth and Automatic registration (DCR), then select **Add**. If sign-in doesn’t open, select **YahMail → Connect**.
- Other clients can use the copyable setup prompt or the [manual instructions](clients.md).

Choose access on your private site for each connection. **Read and write** is preselected when requested and available. It permits the listed actions, which can include sending and moving messages to Trash. **Read only** limits the connection to the requested search and reading tools. Use the two content filters to hide verification codes or financial messages. Both start unchecked. Disconnect and reconnect an assistant to change its permissions. Older installations retain their saved limits.

Leave optional client credentials empty. On your project's domain, confirm you initiated the connection, check the requested permissions and confirm with the linked Vercel account or a registered passkey. Each assistant needs its own approval. If your workspace hides custom apps, check workspace access. If access expires, reconnect from the assistant with the same sign-in method.

Each grant is limited to the permissions you approve. Review the confirmation controls in each client. Authorized actions may run immediately. The server receives messages before applying code and financial filters. Filters may miss sensitive content or hide legitimate mail. Your chosen assistant receives returned content. Inbox access at the mail provider may exceed the assistant's permissions.

## Disconnect or reset

Disconnect in the assistant. Revoke the dedicated credential at your mail provider to cut off future sign-ins. If you lose all sign-in methods or need to start over, create a new project and private store from the guide. Existing owner-key deployments still use their saved key. Old approvals no longer work on the new deployment. The old encrypted record stays in the old store. Remove obsolete deployments and the dedicated store when you no longer need them. Keep the production domain stable. Changing it also requires fresh setup.

## Direct credential links

- [Yahoo Account Security](https://login.yahoo.com/account/security) → **External connections** → **Create app password**. If Yahoo redirects to AT&T, use a private window for this link and sign in with your Yahoo address. Keep setup open in your regular browser. [Yahoo availability and help](https://help.yahoo.com/kb/account/sln15241.html).
- [AT&T Settings](https://www.att.com/acctmgmt/myprofile/overview?flow=settings) → **Email account** → **Add a secure mail key**. If sign-in takes you to the overview without **Email account**, reopen the settings link while signed in. Check the selected address before creating anything.

Enter credentials only on your own verified deployment. Keep them out of chat.
