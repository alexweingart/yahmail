# Run YahMail without Vercel

For a fresh deployment, use [browser setup](browser.md) to connect directly to the Inbox and approve requests without a pairing terminal. The instructions below cover the advanced terminal workflow.

Use this for a single owner connecting one mailbox to Claude or ChatGPT. The same paired OAuth endpoints run on Node.js 24 with a local SQLite database. No Vercel, Redis, separate OAuth service or public dashboard is required. For a local preview without a host, [try the sample dashboard](dashboard.md).

## 1. Choose a host

Keep one production instance with a persistent, private local disk and a stable HTTPS domain. Never share the volume or secrets with previews, other deployments or replicas. Review provider pricing, data handling and outbound mail restrictions before deploying. Use your own private copy of this repository. Keep automatic updates off until you have reviewed changes.

| Host | Setup | Storage |
| --- | --- | --- |
| [Render](https://render.com/docs/blueprint-spec) | Native Node, no Docker needed. Create a Blueprint from your private repo and review the paid Starter service in [render.yaml](../render.yaml). Use the resulting onrender.com domain. | [Persistent disk](https://render.com/docs/disks) at /var/data |
| [Railway](https://docs.railway.com/volumes) | Create a service from your private GitHub repo. Keep the included Dockerfile and [railway.json](../railway.json). Attach a volume, generate an HTTPS domain for the service port and redeploy. [SMTP requires Pro or higher](https://docs.railway.com/reference/outbound-networking). | Mount at /data |
| [Fly.io](https://fly.io/docs/volumes/overview/) | Use [fly.toml](../fly.toml) and the commands below. This is a single machine without failover. | One local volume at /data |
| Docker Compose | Run on a VPS, NAS or home server behind an HTTPS reverse proxy. Keep the host online. | Named volume at /data |
| Plain Node.js | Use a dedicated unprivileged Linux user, Node 24 and a service manager. Run the commands below and configure HTTPS. | Private absolute path set by YAHMAIL_DATA |

A static site, short-lived function filesystem or network share is unsuitable for this SQLite backend. Only the Vercel functions use Blob. The managed multi-mailbox dashboard has [separate hosting instructions](deploy.md).

### Docker Compose

From the repository root, create a private file named `.env.host` with the settings in step 2, then run:

```sh
chmod 600 .env.host
docker compose up -d --build
curl -fsS http://127.0.0.1:8080/healthz
```

The container initializes /data/yahmail and runs the server as UID 1000. Compose publishes only to the host loopback interface. Configure a reverse proxy on that host as described below. Run the same Compose command after changing secrets. Keep the volume when replacing containers.

### Plain Node.js

Install from the repository root with `npm ci --include=dev --ignore-scripts` and `npm run build`. In addition to step 2 set `YAHMAIL_DATA` to a private writable absolute directory outside the repository, such as /var/lib/yahmail. Use `node --env-file=.env.host hosting/server.js` with a private file or `npm run host` with service-managed environment variables. The listener defaults to 127.0.0.1:8080. Managed platforms that supply TLS can set YAHMAIL_BIND=0.0.0.0 and PORT.

### HTTPS for Compose and plain Node

Set DNS for your own domain. Expose HTTPS through a trusted proxy that preserves the original Host, paths, cookies and Authorization. Keep port 8080 private. For example, run [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) on the same machine with this Caddyfile, substituting your domain:

```text
mail.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

### Fly.io

Choose a unique app name and region. From the repository root, run the following with the Fly CLI. Use your real values in place of APP and REGION. Prepare .env.host as in step 2 with the origin https://APP.fly.dev.

```sh
fly apps create APP
fly volumes create yahmail_data --app APP --region REGION --size 1
fly secrets import --app APP --stage < .env.host
fly deploy --app APP --regions REGION --ha=false
```

Keep a single machine and a single volume. Review [Fly deployment flags](https://fly.io/docs/flyctl/deploy/) before scaling or rebuilding.

## 2. Configure pairing

If your host assigns a domain on first deployment, the supplied cloud templates can start in setup mode. Leave PUBLIC_ORIGIN and PAIR_PUBLIC_KEY unset together and MAIL_MODE=demo. Only GET /healthz responds successfully with `setup required` until you configure pairing.

On a trusted computer with Node 24, generate a unique secret using `openssl rand -hex 32`. In your source directory run `node scripts/pair.js https://YOUR-HOST` with your actual HTTPS origin, no path or trailing slash. Keep the helper open. Set these values in your host's private production environment or a local owner-only .env.host file. Replace all placeholders. Never paste secret values into chat or commit them.

```dotenv
AUTH_MODE=paired
PUBLIC_ORIGIN=https://YOUR-HOST
MAIL_MODE=demo
PAIR_SECRET=REPLACE_WITH_RANDOM_HEX
PAIR_PUBLIC_KEY=REPLACE_WITH_HELPER_PUBLIC_KEY
```

The templates set the data directory and listener. Leave BLOB_READ_WRITE_TOKEN, dashboard settings and action keys unset. Redeploy. Confirm GET /healthz returns `ok`, GET /.well-known/oauth-authorization-server reports your exact HTTPS issuer, and an unsigned POST to /mcp returns 401. If headers or domains differ, fix the proxy before connecting.

## 3. Connect and test

Follow [steps 4 and 5 of the pairing guide](paired.md#deploy-and-test-with-fictional-mail) with your own https://YOUR-HOST/mcp URL. Pair each assistant separately. Only approve your own requests. Ask about Saturday library hours and expect 9 AM.

Before enabling real mail, review [provider restrictions](hosting.md#yahoo-developer-access) and [privacy](../PRIVACY.md). Confirm your host allows outbound IMAP over TLS on port 993 and, for sending, SMTP over TLS on 465. Apply edge request limits and disable logging of request bodies, query strings, cookies and credentials. Follow the [read-only test folder steps](paired.md#connect-real-mail-read-only), changing production secrets on your chosen host. Reauthorize after changes. Only enable [optional writes](paired.md#optional-inbox-actions-for-either-provider) after reviewing confirmation preferences.

## Operations

SQLite stores one-time approval, redemption and revocation markers, sign-in cooldowns and encrypted upload chunks under YAHMAIL_DATA/yahmail. Receipts expire in 30 minutes. Chunks expire in one day. Expired records are inaccessible and swept at startup and every minute while running. Protect disk snapshots and keep the disk writable. The server runs no backup service. A single volume has downtime during restarts and no failover.

Keep the same private volume across restarts. Replacing it invalidates existing grants and requires fresh pairing. **Before restoring an older snapshot, rotate PAIR_SECRET** to prevent old authorization state from reviving revoked access. Pair again after moving hosts. If a host or key is compromised, revoke the mail credential at the provider.
