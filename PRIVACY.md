# YahMail privacy policy

New browser approvals include all selectable folders by default. Folder names and returned messages can reach the assistant, including content from Sent, Drafts, Spam and Trash. Choose **Limit to Inbox** to restrict the source folder. Previously approved connections keep their original scope.

Updated December 30, 2026

After guided setup, a secure, HTTP-only cookie lets the approval page show the mailbox address in that browser for 30 minutes. The cookie contains no email address and grants no mail access.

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

New browser installations require a passkey to approve assistants. Browser setup stores the encrypted mail key, public signing key and permission choice in private Blob or SQLite until the operator deletes the record. The server can decrypt it. The private setup file grants initial enrollment for up to 24 hours. Delete it after setup. Older installs keep a non-exportable signing key in the browser profile. Clearing site data prevents new approvals but does not revoke existing access.

The dashboard stores encrypted settings locally or in the configured Redis database. Paired deployments use private storage for authorization records, cooldown information and optional encrypted outgoing uploads. Upload receipts expire after 30 minutes. Uploaded chunks have a one-day storage lifetime. Logs can include client labels, actions, times and outcomes. Hosting, backups and log retention depend on the operator.

You can limit folders and actions, enable filters, revoke assistant grants and revoke mailbox credentials with your provider. To remove stored configuration, logs or backups, contact the operator or delete them from your deployment and storage services. Revocation does not erase existing conversations, delivered mail or copies already held by other services. Use each service's deletion controls for those copies.

For questions about a deployment or requests concerning your data, contact its operator. For software concerns, follow the [private reporting instructions](SECURITY.md#reporting-a-concern). Never post mail content or credentials in public issues.
