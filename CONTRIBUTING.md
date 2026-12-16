# Contributing to YahMail

Start with Node.js 24, npm and OpenSSL 3 or later. Run these commands in a fresh checkout.

```sh
npm ci --ignore-scripts
npm test
npm audit
```

Tests use fictional mail, temporary local storage and loopback services. They require no provider credentials. For the interactive demo, unset mailbox and storage variables, then run `npm start`. Keep its one-hour local token private.

## Before opening a pull request

- Describe the user-visible change and how to reproduce it with synthetic messages. Use reserved domains such as `example.org`. Never attach a personal email, a real header, a mailbox export, a token, or a screenshot of a private account.
- Add a regression test. For a permission change, test both the allowed and denied paths. For mail parsing, include a synthetic fixture and check what the assistant receives. Include pagination, alternate MIME bodies and attachment metadata when relevant.
- Keep mailbox access scoped to the authorized folder. Preserve unread status during reads. Never automatically repeat a write with an uncertain outcome. Treat email and attachments as untrusted input.
- Record any changes to environment variables, grants, consent or migrations in the setup guides. Keep live accounts and production deployment credentials out of CI and preview builds.
- Review the diff and lockfile. Use the GitHub no-reply address for public commits if you want to keep your email address private.

Contributions are under the [MIT license](LICENSE). For security issues, follow [private disclosure guidance](SECURITY.md).
