# Hosting and mailbox access

For a single-owner server without Vercel, [deploy with persistent SQLite](portable.md) on Render, Railway, Fly.io, Docker Compose or a Linux host.

## Start on Vercel for personal use

The dashboard uses a dedicated Upstash Redis store for encrypted settings on Vercel. Include its costs in addition to the compute estimates below. Private organization Git imports need an eligible Vercel team. See the [deployment guide](deploy.md).

An on-demand HTTPS service can answer requests with the Mac off. Managed mode connects for each mailbox call. Paired read requests can reuse a warm encrypted connection for up to 15 minutes. No scheduled job, persistent inbox copy or continuously running process is needed. Cold starts, outages and quotas still apply. A phone app must independently support remote connectors or control an online agent.

| Option | Monthly baseline and constraints |
|---|---|
| [Vercel Hobby](https://vercel.com/docs/plans/hobby) | Personal, noncommercial use only. [Included usage](https://vercel.com/pricing) covers 4 active CPU hours, 360 GB-hours of provisioned memory and 1 million invocations. Exceeding quotas can interrupt access. Use the [Node.js runtime](https://vercel.com/docs/functions/limitations) for TCP/TLS, with short timeouts and bounded responses. |
| [Cloud Run](https://cloud.google.com/run/pricing) | Request-based billing with zero minimum instances. At US Tier 1 rates the free allowance includes 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests per month. [Secret Manager](https://cloud.google.com/secret-manager/pricing) includes six active secret versions and 10,000 access operations. Requires a billing account. Suitable for a container or greater deployment control. |

For example, 3,000 calls/month at 3 seconds each, 2 GB and 0.1 active CPU seconds per call would use about 5 GB-hours and 0.083 active CPU hours on Vercel. The same calls on Cloud Run at 1 vCPU and 2 GiB would use about 9,000 vCPU-seconds and 18,000 GiB-seconds before startup overhead. Both could cost $0 at that volume. This is an estimate excluding other workloads, builds, storage, egress, identity services and any domain.

## Before live access

- Restrict deployment rights. Store a dedicated [AT&T Secure Mail Key](https://www.att.com/support/article/email-support/KM1240308/) in the encrypted dashboard settings or, for standalone mode, in the production secret store, e.g. a [sensitive Vercel variable](https://vercel.com/docs/environment-variables/sensitive-environment-variables). Never expose it to previews, pull requests, browser code or request logs. Treat it as a broad, long-lived mail credential. Action restrictions come from the application. Revoke the key at AT&T to cut off mailbox access.
- Confirm DNS, outbound TCP 993 and certificate validation from the chosen region against [AT&T's official server](https://www.att.com/support/article/email-support/KM1010523/) at `imap.mail.att.net`. Then use a test mailbox to check authentication, folder selection, search and unchanged read flags. Documentation alone does not establish end-to-end compatibility.
- Authorize each assistant separately. Keep any durable OAuth grants and revocations outside transient function memory. Test denied access and revocation before connecting real mail. A selected message sent to an assistant is processed under that assistant's data policies.

## Yahoo developer access

[Yahoo's developer policy and application form](https://senders.yahooinc.com/developer/developer-access/) describe commercial access to OAuth IMAP by review. Yahoo requires identity, data-flow disclosures, per-use consent and evidence of security controls. Its restricted-scope policy prohibits sharing data with third parties even for user-facing functionality. Sending message content to AI providers appears incompatible unless Yahoo clarifies otherwise. Open source alone does not establish eligibility. The policy concerns Yahoo API access and does not settle the separate terms for a personal AT&T mail client. Changing credentials alone does not resolve data-use restrictions.

### Questions before distribution

The [AT&T secure mail key guide](https://www.att.com/support/article/email-support/KM1240308/) describes how a mail app authenticates. It does not establish permission to pass mail to another service. Review the [AT&T terms](https://www.att.com/legal/terms.attNetTermsOfUse.html) and [Yahoo terms](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) for the applicable account.

Ask Yahoo at mail-api@yahooinc.com and [AT&T support](https://www.att.com/support/email-support/) for a written answer covering each case separately.

- May an independent developer distribute the source and setup instructions without operating a service for others?
- May an owner run a private deployment using the provider’s supported mail credentials and send selected mail or attachments to OpenAI or Anthropic on request? Which restrictions apply to personal accounts and AT&T-managed mail?
- Would a directory listing or a shared hosted service require a separate agreement, OAuth review or different architecture?

Disclose that the server can receive the original message before applying filters. Include enabled write operations and temporary attachment storage in the description. Assistant OAuth grants govern access to YahMail only. Review [directory eligibility](directories.md) independently.
