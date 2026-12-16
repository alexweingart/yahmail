# Listing YahMail in assistant directories

Publishing source and listing a connector are separate decisions. A public listing must never point to an owner's personal mail server. A user who can sign into another person's deployment could receive that person's mail.

A **connector** gives an assistant access to a service through MCP. A **plugin** packages capabilities for distribution. It can include a connector, instructions, skills or other resources. Claude has distinct [connector](https://claude.com/docs/connectors/building/submission) and [plugin](https://claude.com/docs/plugins/submit) submission paths. Choose a connector for the existing remote server. ChatGPT supports a [plugin package](https://developers.openai.com/plugins/build/plugins) that points to an MCP server.

Both private connections already use the same MCP server. The packaging choice only concerns distribution. [Claude’s plugin instructions](https://claude.com/docs/plugins/submit) require a separate connector submission for a plugin that references the developer’s own MCP server. We have no extra skills to bundle. The [OpenAI submission format](https://developers.openai.com/plugins/deploy/submission) can package the remote server and branding alone.

## Eligibility decision

**Hold both directory submissions.** A source archive can be reviewed independently. Keep reviewer access synthetic and separate from personal deployments.

| Decision | What needs to be resolved |
| --- | --- |
| Provider permission | Ask each [mail provider](hosting.md#yahoo-developer-access) about user-hosted access, onward disclosure to each assistant and distribution. Record the approved account types, authentication methods and purposes. |
| ChatGPT listing | [OpenAI guidelines §3.5](https://developers.openai.com/plugins/plugin-guidelines) exclude plugins primarily acting as unofficial third-party connectors. YahMail currently fits that description. Ask what would qualify as official before investing in submission. |
| ChatGPT data handling | Section 4.2 separately restricts processing credentials, verification codes, government identifiers, protected health information and certain payment data. The server authenticates to mail and can parse sensitive content before filtering. Obtain a determination on both issues before proceeding. |
| Claude listing | Confirm how [Anthropic’s directory policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy) applies to user-operated endpoints, upstream mail services and explicit chat file transfers (§1G and §3F). Confirm a supported URL model before submitting. |

If a provider declines a use, exclude that use from the release plan. If a directory declines a listing, keep it out of that directory. Neither result settles the other decisions. Changing the icon, choosing read-only access or repackaging the server does not resolve these questions.

## Name and icon

Use **YahMail** as the listing name and **Weingart Labs** as the intended publisher, subject to identity verification. Use [the square 512 px PNG](../public/yahmail.png) for the listing and composer. The [SVG](../public/yahmail.svg) is the source artwork. YahMail already advertises the PNG in MCP server metadata when configured with an exact HTTPS `PUBLIC_ORIGIN`. Clients control icon display. A new listing may require a new connection. It does not guarantee a change to existing custom connectors.

## Draft listing

**Short description** — Search and organize mail

Search a connected Yahoo or AT&T Mail folder by sender, subject, date or read status. Read messages and supported attachments. Depending on the access granted, you can save drafts, organize mail, reply or send. Each connection is limited to one source folder. Availability depends on your provider, account and deployment. This independent project is unaffiliated with Yahoo and AT&T.

Use synthetic examples during review. A reviewer should be able to find an unread library notice, read it without changing its status and see the expected response to a blocked message. A read-only grant must not offer sending or deletion. For optional writes, use a test-only delivery sink with no external recipients. Check every tool, including file staging, before claiming it has passed. Keep credentials out of the package.

## Before submission

1. Record provider and directory decisions for the proposed deployment. Verify that the implementation meets any conditions.
2. Use a separate review environment with fictional data. Do not expose the single-owner pairing flow as a public service. A shared service would need isolated user accounts, provider authorization per user, separate keys, user-level revocation, deletion and retention controls, abuse prevention and security review.
3. Establish an owned domain, public setup guide, privacy policy, support channel and terms. Describe the data passed to the assistant and provider, storage, retention, deletion, third parties and incident handling. The repository security notes are not a hosted service privacy policy.
4. For Claude, choose MCP connector at [Manage directory](https://claude.ai/directory/manage). Provide a supported OAuth endpoint, icon, listing details, documentation, privacy policy and support contact. Claude requires Verified status for [multiple URLs or a customer-specific URL pattern](https://claude.com/docs/connectors/building/authentication). Never accept arbitrary third-party origins in a shared URL pattern.
5. For ChatGPT, follow the [submission guide](https://developers.openai.com/plugins/deploy/submission). Use a verified publisher, an authorized HTTPS server, domain verification, a complete review account, test cases and a walkthrough. Supply the logo and composer icon through the package or portal. Avoid copying credentials or real messages into review materials.
6. Verify the test deployment and permissions after approval. Obtain an explicit release decision before publishing or migrating existing connections.
