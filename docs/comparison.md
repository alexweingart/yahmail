# Build or adopt

## Classic Mail MCP

**Use as a design reference.** The current OAuth redirect policy excludes Claude, and even read-only configuration requires an SMTP host. A fork makes sense if a persistent Docker deployment becomes a priority.

- [Snapshot 23149db](https://github.com/kapitelh/classic-mail-mcp/commits/23149db411e05c0b93a704486fe2c8a172409b88/) has eight commits spanning October 17 to November 3, 2026. Three commits follow tag v2.1.1. The [MIT license](https://github.com/kapitelh/classic-mail-mcp/blob/23149db/LICENSE) requires preserving its notice when copying substantial code.
- [Runtime dependencies](https://github.com/kapitelh/classic-mail-mcp/blob/23149db/package.json) include FastMCP, Firestore, ImapFlow, JOSE, MailParser, html-to-text, Nodemailer and Zod on Node 24. [CI](https://github.com/kapitelh/classic-mail-mcp/blob/23149db/.github/workflows/ci.yml) defines tests on macOS and Linux and an npm production dependency audit. The project targets Docker and Cloud Run with SQLite or Firestore for persistent state.
- [Authentication](https://github.com/kapitelh/classic-mail-mcp/blob/23149db/src/auth.ts#L12-L52) uses Google owner verification and PKCE. The callback list permits one ChatGPT URL and native loopback callbacks. There is no Yahoo mailbox OAuth. [The security model](https://github.com/kapitelh/classic-mail-mcp/blob/23149db/docs/security.md) treats all configured mailboxes as one permission boundary.
- [Read-only defaults](https://github.com/kapitelh/classic-mail-mcp/blob/23149db/src/config.ts#L138) suppress [write tool registration](https://github.com/kapitelh/classic-mail-mcp/blob/23149db/src/tools.ts#L39). [IMAP locks](https://github.com/kapitelh/classic-mail-mcp/blob/23149db/src/mail.ts#L213-L218) check read-only selection. SMTP code remains in the distribution.
- [AT&T settings](https://www.att.com/support/article/email-support/KM1010523/) specify imap.mail.att.net with TLS on port 993. A [Secure Mail Key](https://www.att.com/support/article/email-support/KM1240308/) fits this password-based design but confers broader access than the read tools. No AT&T-specific tests found. This was a static review, without a live mailbox, client sign-in, dependency scan or independent audit.

## Other open-source candidates

Source review, December 14, 2026. These are snapshots, not independent security audits or live mailbox tests.

### imap-mcp — read-only search across accounts

[LeeFlannery/imap-mcp at 0e31ffa](https://github.com/LeeFlannery/imap-mcp/tree/0e31ffaee663de299cc59b81e4dbbcbb37d36ba4) documents read-only folder selection and message retrieval with EXAMINE and BODY.PEEK. It supports searches across multiple accounts. These safeguards are shared with YahMail. Choose it for broader mailbox coverage. This comparison uses the project README.

### GPTmail — closest existing fit for Vercel

[GPTmail at f34186e](https://github.com/ozandikici/GPTmail/tree/f34186e45b7e8dbf47720e3e8b79f43ad45d3c94) is MIT-licensed. All five commits visible in the checked history date to October 10, 2026. Its [dependencies](https://github.com/ozandikici/GPTmail/blob/f34186e/requirements.txt) use ranges for FastAPI, cryptography, Uvicorn and python-dotenv without a lockfile. It targets Vercel plus persistent Upstash Redis. For eligible personal use, check [Vercel Hobby](https://vercel.com/docs/plans/hobby) and [Upstash's free database quota](https://upstash.com/pricing/redis) before provisioning.

[IMAP reads](https://github.com/ozandikici/GPTmail/blob/f34186e/gptmail/mail.py) use verified TLS, read-only selection by default and BODY.PEEK. SMTP is optional. [MCP permissions](https://github.com/ozandikici/GPTmail/blob/f34186e/gptmail/config.py) default to reading. [OAuth](https://github.com/ozandikici/GPTmail/blob/f34186e/gptmail/oauth.py) includes dynamic registration and S256 PKCE. Its admin dashboard can manage mail independently of those MCP permissions. Choose it if a dashboard and future writing tools are useful. YahMail now supports managed writes with per-action permissions and retains a standalone read-only mode.

### MCPEmails — broader self-hosted stack

[MCPEmails at a1694d8](https://github.com/Albretsen/MCPEmails/tree/a1694d8d4f3097e4c7172df40edc39efa49c8350) is AGPL-3.0 with four commits on December 14, including IMAP reliability changes. The [self-hosted stack](https://github.com/Albretsen/MCPEmails/blob/a1694d8/self-host/docker-compose.yml) uses Docker Compose, Deno, Postgres, PostgREST and nginx. It needs persistent infrastructure beyond a single Vercel function. The [self-host guide](https://github.com/Albretsen/MCPEmails/blob/a1694d8/self-host/README.md) provisions bearer keys. Explicitly restrict each key to read:email and one inbox with an expiry, since an omitted scope list grants all scopes. Hosted OAuth is a separate offering. Keep this as a reference if publishing independent MIT code.

Both support generic IMAP. For [AT&T](https://www.att.com/support/article/email-support/KM1010523/), use imap.mail.att.net over TLS on 993 with the full address and a dedicated [Secure Mail Key](https://www.att.com/support/article/email-support/KM1240308/). Neither snapshot establishes working att.net sign-in or Claude mobile interoperability. Test those separately with a controlled account.

## Naming and release

[MailCP](https://github.com/Napreth/MailCP), [another MailCP](https://github.com/WilliamFriconneau/mailcp) and [badlogic/mailcp](https://github.com/badlogic/mailcp) already use the suggested name. Yahoo MCP could imply provider affiliation and excludes other IMAP hosts. The project is called YahMail MCP by Weingart Labs. Check trademarks and package availability before release.

Contribute an AT&T example upstream once verified if maintaining a separate project stops being worthwhile. A fork of GPTmail would be preferable if a dashboard, integrated sign-in and write actions become central. For this narrower scope, the prototype uses original code with a locked npm dependency tree.

### Publisher and search results

Weingart Labs maintains YahMail MCP. [YMail MCP](https://github.com/saikiransalama/ymail-mcp-cloud) already targets Yahoo Mail and Claude. [Another YMail MCP](https://github.com/sln-dns/ymail-mcp) targets Yandex. [YaMail MCP for Yandex](https://glama.ai/mcp/servers/dreamcatchered/yamail-mcp) has a similar name and serves a different provider. Include the publisher in search results and package identifiers to reduce confusion.

Use provider names descriptively in documentation and identify tested providers separately. [Yahoo's brand guidelines](https://legal.yahoo.com/us/en/yahoo/permissions/requests/index.html) address variants as well as the Yahoo name. This project is independent of Yahoo and AT&T.
