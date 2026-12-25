# Deploy YahMail on Vercel

## HTML parser compatibility

Use Node 24 and install development dependencies at build time. Keep the repository's Vercel build command enabled. It runs `npm run build` to bundle the pinned ESM-only domutils into a CommonJS entry for htmlparser2. The build writes only to the installed dependency directory. Repeat it after a clean install on hosts that disable loading ESM through require. Test with `node --no-experimental-require-module --test` before deployment. Verify that an unsigned POST to the canonical /mcp endpoint returns HTTP 401 before connecting a mailbox.

Use this guide for one owner managing assistant keys in the dashboard. The service runs on demand even when your computer is off. Try the [local synthetic demo](../README.md#try-it-without-your-email-credentials) before deploying. You need a Vercel account, an empty Upstash Redis database and a password manager. Review the plan and billing prompts before creating resources.

## 1. Choose the source

Use the [Deploy Button](https://vercel.com/docs/deploy-button) to clone YahMail into your own Git account. It prompts for the three required settings below. Keep your copy private and review changes before deploying them with your credentials. Never add mailbox credentials to Git.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Falexweingart%2Fyahmail&env=ADMIN_SECRET,UPSTASH_REDIS_REST_URL,UPSTASH_REDIS_REST_TOKEN&envLink=https%3A%2F%2Fgithub.com%2Falexweingart%2Fyahmail%2Fblob%2Fmain%2Fdocs%2Fdeploy.md)

Keep the repository root as the project root. Choose **Other** for the framework, Node.js 24, no custom build command and `public` for static output. Keep the API functions and rewrites in `vercel.json`.

## 2. Configure production

Create a **new, empty, dedicated** Redis database in the [Upstash console](https://console.upstash.com/) near the Vercel function region. Managed keys require persistent storage on Vercel. Leave `MAIL_MODE` and `CLIENTS` unset. The dashboard manages the mailbox and assistant grants. Treat access to the database as administrative access. Never share it with another deployment, including previews.

| Production variable | Value |
| --- | --- |
| `ADMIN_SECRET` | Generate a unique random string of at least 32 characters in a password manager. Save it for the dashboard. |
| `UPSTASH_REDIS_REST_URL` | HTTPS REST endpoint from the database details. A Redis connection string will not work here. |
| `UPSTASH_REDIS_REST_TOKEN` | Read-write REST token for that database. |
| `AUTH_MODE` | Defaults to `keys`. Leave it unset for dashboard-managed keys. |
| `PUBLIC_ORIGIN` | Defaults to the HTTPS origin derived from `VERCEL_PROJECT_PRODUCTION_URL`. For a custom domain set the exact HTTPS origin without a trailing slash, path or query. |

If using the [Upstash Marketplace integration](https://upstash.com/docs/redis/howto/vercelintegration), copy the value of `KV_REST_API_URL` into `UPSTASH_REDIS_REST_URL` and `KV_REST_API_TOKEN` into `UPSTASH_REDIS_REST_TOKEN`. The button uses explicit [environment prompts](https://vercel.com/docs/deploy-button/environment-variables) because the integration supplies different names.

Use **Production** scope only. Mark the admin secret and database credentials [Sensitive](https://vercel.com/docs/environment-variables/sensitive-environment-variables). If the creation form lacks scope or sensitivity controls, use disposable values for the initial deployment, then replace them under **Settings → Environment Variables** and redeploy. Restrict production deploy rights and protect old deployments and previews. Never put secrets in a Git commit, deployment URL, chat or screenshot.

## 3. Verify before connecting mail

1. Open the stable production URL at `/` and sign in with your admin secret. Review [provider restrictions](hosting.md#yahoo-developer-access), then add a test mailbox from the table below with a dedicated folder and synthetic messages. Create a separate key for each assistant. For a search-only test, choose **Read only** and set Read messages to Off. New grants otherwise include write access.
2. Connect the assistant to the same origin at `/mcp` using its own key. Follow the [assistant setup guide](setup.md#assistant-setup). Never give a client the admin secret, database token or mail password.
3. Confirm that a request without credentials is denied, a search works, and the search-only key cannot read a message body. Revoke the test key in the dashboard and verify that the same key stops working. Apply rate limits and check that logs omit secrets and mail contents.
4. Use the Read only preset to issue a separate read key for the test mailbox. Verify that searches and reads leave messages unread before granting access to personal mail. Tools limit assistant access, but a stolen mailbox credential can have broader permissions.

| Mailbox | Provider setup |
| --- | --- |
| AT&T, including `@att.net` | Use the full address and a dedicated [AT&T Secure Mail Key](https://www.att.com/support/article/email-support/KM1240308/). [AT&T specifies](https://www.att.com/support/article/email-support/KM1010523/) `imap.mail.att.net` over TLS on port 993. |
| Yahoo Mail | Use the full address and a [Yahoo app password](https://help.yahoo.com/kb/account/sln15241.html) if available for the account. [Yahoo specifies](https://help.yahoo.com/kb/imap-settings-sln4075.html) `imap.mail.yahoo.com` over TLS on port 993. |

For immediate mailbox-wide disconnection, revoke the dedicated credential at the mail provider. Remove assistant grants separately. Changes to Vercel environment variables require a new deployment.
