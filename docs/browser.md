# Start with your own private YahMail

[Deploy your own copy on Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Falexweingart%2Fyahmail%2Ftree%2Fbrowser-setup&project-name=yahmail-private&repository-name=yahmail-private&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&env=YAHMAIL_OWNER_KEY&envDescription=Generate%20and%20save%20a%20random%2040-character%20alphanumeric%20owner%20key%20in%20your%20password%20manager.%20Use%20the%20same%20key%20on%20your%20deployment.%20Never%20use%20a%20mail%20password.&envLink=https%3A%2F%2Fgithub.com%2Falexweingart%2Fyahmail%2Fblob%2Fbrowser-setup%2Fdocs%2Fbrowser.md)

Connect one inbox to ChatGPT, Claude or [another compatible MCP client](clients.md). No command line is needed. Start with a test mailbox. Review [provider restrictions](hosting.md#yahoo-developer-access) and [privacy](../PRIVACY.md) first. The provider must allow your intended use.

## 1. Create your project

- Sign in to Vercel and choose your own account and a private Git repository. Use a new project. Review any hosting or storage fees before continuing.
- When asked for **YAHMAIL_OWNER_KEY**, use a password manager to generate and save a new random 40-character password with letters and numbers. This is your separate YahMail owner key. Never use your normal password, an email credential or a sample string.
- Accept a new **private** Blob store. Deploy, then open the production domain in the Vercel dashboard. If the store prompt is missing, use Storage → Create Database → Blob → Private, connect it to Production and redeploy. Keep secrets and storage restricted to trusted production code. Review access to your Vercel team and Git repository, including preview builds.

## 2. Connect your mailbox

Check that the domain matches your own Vercel production project. Enter the saved owner key, then your email. Follow the link for a dedicated AT&T secure mail key or Yahoo app password. Never put any of these values in a chat, repository, URL or support ticket.

Choose **Read and write** (preselected) for search, read, mark, move, archive, draft, send, reply and Trash, or **Read only** for search and reading. Both privacy filters start unchecked. Select them to hide verification codes and financial messages. Confirm your choices before saving. Write grants require an additional action approval on your own domain. Existing read-only installations remain read-only with the original filters. To change saved choices, follow the reset instructions below.

Verify and save opens INBOX read-only with TLS. It checks access without downloading messages. Your project keeps the provider credential and mailbox address encrypted in private Blob storage. Anyone who controls the project or can change its production code could access mail. This setup does not create a shared mailbox service.

## 3. Add your assistant

Copy the address on the last screen. Choose the custom MCP option in your assistant, use OAuth and leave optional client credentials empty. On your project's domain, confirm you initiated the connection, check the requested permissions and enter the owner key. Each assistant needs its own approval. If your workspace hides custom apps, check workspace access. A connection lasts up to 30 days. Reconnect from the assistant with the same key.

Each grant is limited to the permissions you approve. Review the confirmation controls in each client. Authorized actions may run immediately. The server receives messages before applying code and financial filters. Filters may miss sensitive content or hide legitimate mail. Your chosen assistant receives returned content. Inbox access at the mail provider may exceed the assistant's permissions.

## Disconnect or reset

Disconnect in the assistant. Revoke the dedicated credential at your mail provider to cut off future sign-ins. To start over, set a new random owner key in Vercel and redeploy. Old approvals no longer work on the new deployment. The old encrypted record stays in the old store. Remove obsolete deployments and the dedicated store when you no longer need them. Keep the production domain stable. Changing it also requires fresh setup.
