# YahMail privacy policy

New browser approvals include all selectable folders by default. Folder names and returned messages can reach the assistant, including content from Sent, Drafts, Spam and Trash. Choose **Limit to Inbox** to restrict the source folder. Previously approved connections keep their original scope.

**[Browser setup](docs/browser.md)** offers Vercel identity sign-in or passkey-only enrollment. Vercel sign-in uses only the openid scope. The guide exchanges the authorization code, checks the ID token and discards the access token. On the first visit, the guide uses the original browser key to sign a short-lived proof for the generated production domain, account binding and browser tab. The deployment accepts it once to start mailbox setup. Later Vercel sign-ins require a fresh identity assertion tied to the domain, request and original account. The public installer setting includes a salted hash of the Vercel account ID. This verifies identity, not team roles or project permissions. Previously registered backup passkeys remain valid. The guide never receives mailbox credentials. After enrollment or unlock, your private Vercel site sets a Secure, HttpOnly, SameSite=Strict cookie for 24 hours. This cookie restores setup. On Vercel-linked installations, an explicit Allow click during that session can approve an assistant without another sign-in. The server checks the session and a short-lived proof tied to the exact permissions, filters and request. Passkey-only installations still require a passkey. The guide can remember an exact origin, public installation key and salted account binding in this browser for 90 days to skip the domain prompt on future Vercel sign-ins. Recognition alone grants no access. Signing out clears it and writes a hashed revocation marker to your private store. The marker stays until you clear the store. The website stores a temporary installation signing key in your browser, usable for 24 hours. The deployment link contains the public key and, for Vercel sign-in, the account hash. Your production server generates a random encryption key and keeps it in the same private Blob store as the encrypted mailbox. Anyone with full store access can recover the credential. Restrict storage to trusted production code and administrators. Older installations still require their owner key. New installations bind access and privacy filters to each assistant approval. Refreshing a connection preserves those choices. Writes require explicit consent for the listed actions. The privacy filters start unchecked, so verification codes and financial messages can reach your assistant. Your private Blob store retains the addresses and dedicated credentials together in one encrypted record until you remove the record or store. Full access to that store affects every saved mailbox. Adding a mailbox alone grants no access. You can explicitly share it with an existing ChatGPT or Claude approval within its current OAuth scopes. A separate encrypted record stores the connection identifier, client, approval and expiry times, scopes, mailbox IDs and extra permissions. It contains no reusable tokens. Expired and revoked connections cannot access mail. Their metadata can remain in storage until cleanup or deletion. Assistants can list authorized addresses and actions through the mailbox discovery tool. The server decrypts them to access your inbox. The legacy terminal helper instructions below apply only to manual deployments.


Updated December 20, 2026

YahMail is open-source software you deploy yourself. This policy describes the software as published by Alex Weingart. Each operator chooses where to run it, which accounts to connect and which services may receive data. If someone else runs your server, ask them about their settings, retention and privacy practices before connecting.

## What happens when you connect

Your server uses the credentials you configure to access your mailbox. These credentials can grant broader access than you give an assistant. The server checks the assistant's permissions on each request. The software does not send your mailbox credentials to the assistant or report your messages to the project maintainer.

When an assistant searches or reads mail, your server may receive original message headers, addresses, message text, HTML and attachments before applying filters. It processes these in memory to find messages, extract text and return results. A read permission can include file contents, images and original attachment bytes. Filters are optional and can miss sensitive information.

When permitted, an assistant can change message status, move mail, save drafts or send messages. Your mail provider processes those actions. Recipients receive the messages and files you send. Permission to send can allow immediate delivery without a separate prompt.

## Who may receive data

- Your chosen assistant provider, such as OpenAI or Anthropic, receives tool results for use in your conversation. Those results may include other people's personal information. Review the provider's data use and retention settings before granting access.
- Your hosting and storage providers process requests and stored data. Deployment administrators may have access to secrets and mail.
- If you enable remote images and a client requests one, the image host can see the request, which may reveal that a message was opened.

YahMail has no built-in advertising, sale of mailbox data or audience profiling. It does not train models on your mail. Services you connect have their own policies.

## Storage and deletion

The dashboard stores encrypted settings locally or in the configured Redis database. Paired deployments use private storage for authorization records, cooldown information and optional encrypted outgoing uploads. Upload receipts expire after 30 minutes. Uploaded chunks have a one-day storage lifetime. Logs can include client labels, actions, times and outcomes. Hosting, backups and log retention depend on the operator.

You can limit folders and actions, enable filters, revoke assistant grants and revoke mailbox credentials with your provider. To remove stored configuration, logs or backups, contact the operator or delete them from your deployment and storage services. Revocation does not erase existing conversations, delivered mail or copies already held by other services. Use each service's deletion controls for those copies.

For questions about a deployment or requests concerning your data, contact its operator. For software concerns, follow the [private reporting instructions](SECURITY.md#reporting-a-concern). Never post mail content or credentials in public issues.
