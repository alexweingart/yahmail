# Security and release checklist

**[Browser setup](docs/browser.md)** offers Vercel identity sign-in or passkey-only enrollment. Vercel sign-in uses only the openid scope. The guide exchanges the authorization code, checks the ID token and discards the access token. On the first visit, the guide uses the original browser key to sign a short-lived proof for the generated production domain, account binding and browser tab. The deployment accepts it once to start mailbox setup. Later Vercel sign-ins require a fresh identity assertion tied to the domain, request and original account. The public installer setting includes a salted hash of the Vercel account ID. This verifies identity, not team roles or project permissions. Previously registered backup passkeys remain valid. The guide never receives mailbox credentials. After enrollment or unlock, your private Vercel site sets a Secure, HttpOnly, SameSite=Strict cookie for 24 hours. This cookie restores setup. On Vercel-linked installations, an explicit Allow click during that session can approve an assistant without another sign-in. The server checks the session and a short-lived proof tied to the exact permissions, filters and request. Passkey-only installations still require a passkey. The guide can remember an exact origin, public installation key and salted account binding in this browser for 90 days to skip the domain prompt on future Vercel sign-ins. Recognition alone grants no access. Signing out clears it and writes a hashed revocation marker to your private store. The marker stays until you clear the store. The website stores a temporary installation signing key in your browser, usable for 24 hours. The deployment link contains the public key and, for Vercel sign-in, the account hash. Your production server generates a random encryption key and keeps it in the same private Blob store as the encrypted mailbox. Anyone with full store access can recover the credential. Restrict storage to trusted production code and administrators. Older installations still require their owner key. New installations bind access and privacy filters to each assistant approval. Refreshing a connection preserves those choices. Writes require explicit consent for the listed actions. The privacy filters start unchecked, so verification codes and financial messages can reach your assistant. Your private Blob store retains the encrypted mailbox address and dedicated credential until you remove the record or store. The server decrypts them to access your inbox. The legacy terminal helper instructions below apply only to manual deployments.


This project is experimental. It has not received an independent security audit.

## Reporting a concern

Use **Security → Report a vulnerability** in the GitHub repository when available. If it is unavailable, ask the maintainer for a private channel without describing the problem publicly. Use only synthetic examples. Never include real email, secrets, screenshots of mail or identifying logs. If credentials may have leaked, revoke provider credentials and assistant grants and rotate the affected deployment secrets.

## What leaves your mailbox

- The deployment authenticates to the provider with a broad credential. A host administrator could read that credential. The server processes selected mail in memory and may receive matching headers, both message bodies and attachments before applying filters.
- A connected assistant can receive search metadata, decoded text and requested files according to the grant. The assistant and hosting provider have their own retention policies. No language model is embedded in YahMail. Email, attachments and tool results are untrusted input.
- The managed dashboard stores encrypted settings locally or in a dedicated Redis database. Single-owner pairing uses private Vercel Blob storage or a [private SQLite volume](docs/portable.md) for OAuth markers, provider cooldown timing and encrypted temporary file uploads. See [upload retention](docs/content.md#larger-files-on-paired-deployments).
- External images require an explicit trusted host and image request. A fetch may identify the recipient to a sender. Redact mode restricts these requests and original file access. Filters can miss sensitive content. Do not rely on masking as a security boundary.
- Client labels, actions, timestamps and outcomes can appear in application logs. Keep labels non-identifying. Check platform logging and storage separately. Never enable mail protocol debug logging against live mail.

## Before releasing or connecting private mail

- Confirm provider terms and approval for the intended data flow. Document which assistant receives which fields.
- Review dependencies, run npm ci --ignore-scripts, npm test and npm audit. Inspect tracked files and history for secrets. Verify the chosen license and name.
- Keep production deployments separate from untrusted pull requests. Restrict deployment administrators, enforce MFA and rate limits, review provider logging and test revocation on old URLs.
- Exercise real identity-provider registration, redirect, consent, token expiry and denial flows. External OAuth mode validates access tokens. Paired mode also issues and rotates refresh tokens. Keep all tokens and passwords out of conversations.
- Check real IMAP folder boundaries with a disposable mailbox. A compromised host could use the broad mailbox credential directly. Read-only controls apply to calls through this implementation.
- Keep agent actions supervised. A malicious message may contain persuasive instructions or a tracking link. Treat all results as data and require independent approval for external actions.

## Dashboard

Use a random admin secret of at least 32 bytes. Anyone holding it can change grants and decrypt stored settings. Keep the production store private and dedicated to one installation. Never deploy the local .secrets directory. See [storage and recovery](docs/dashboard.md#storage-and-recovery). Enforce rate limits upstream. The privacy filters are best-effort and do not replace a dedicated folder.

## Action permissions

New dashboard grants enable all nine mailbox actions. Paired writers may also have an upload tool. Use read-only grants where possible. Set consequential actions to Always ask in the assistant. Anyone with a valid write token can call authorized tools directly without a prompt. Keep tokens and the settings key out of chat. See [native permissions](docs/consent.md).
