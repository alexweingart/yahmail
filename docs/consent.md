# Who approves mailbox actions?

YahMail checks the grant, scopes and mailbox rules on each call. The assistant decides whether to ask before submitting it. No separate website visit is needed for an action. OAuth setup and renewal can still require a browser.

## Native permissions

- [ChatGPT app permissions](https://help.openai.com/en/articles/20001495-managing-app-permissions-in-chatgpt) apply to the app. Choose Always ask for each use, or allow read-only, low-risk or all tools where available. Additional safeguards can still apply.
- [Claude permissions](https://support.claude.com/en/articles/13345190-get-started-with-claude-cowork) can vary by tool. In Cowork, Needs approval follows Manual or Auto mode. Always ask requires a prompt even in Auto. Always allow lets Claude proceed. Blocked disables use.

For example, let Claude draft freely and choose Always ask for send, reply and Trash. Check the recipient and message before confirming. Treat email content as untrusted. If a write times out, check webmail before retrying.

## Server access

Managed grants start with all nine tools enabled. Choose Read only or switch individual tools Off to limit access. A client with a valid write token can execute authorized actions without prompting. YahMail cannot verify a host prompt or enforce a preference from another client.

When upgrading, refresh the tool list and reconnect paired clients. Old Ask and Auto settings in managed grants become Off. Re-enable them explicitly if desired. Old pending requests cannot execute. Saving managed settings drops obsolete queue data from the current record. Backups may persist longer.

## Trash and recovery

**Use Archive if you want to keep the message.** Trash is temporary. If you trash a message accidentally, open webmail immediately and move it back to the Inbox before anyone empties Trash.

- [Yahoo Mail deletes messages after seven days in Trash](https://help.yahoo.com/kb/mail/SLN3518.html). Yahoo explains how to [move a message back to the Inbox](https://help.yahoo.com/kb/new-yahoo-mail/restore-emails-trash-yahoo-mail-sln36723.html). If it is already gone, a [restore request](https://help.yahoo.com/kb/account/learn-restore-lost-deleted-emails-sln2552.html) may help, but recovery is uncertain.
- [AT&T Mail moves deleted messages to Trash](https://www.att.com/support/article-modal/email-support/KM1063743/). Its [Missing Mail Restore](https://www.att.com/support/article-modal/email-support/KM1070935/) only covers the past seven days. This limits the recovery window and does not guarantee seven days in Trash. A submitted restore request cannot be canceled.

## Action limits

- The managed Yahoo and AT&T presets can write. The standalone configuration and synthetic MCP demo remain read-only. New dashboard grants are created only when the owner saves them.
- Mark, move, archive, reply and trash use a single ID in the configured folder. They recheck optional filters and the 500-message and 25 MiB limits. Draft and send use the mailbox identity independently of the source folder. Filters are not outbound data-loss prevention.
- Moves require IMAP MOVE. Archive, Trash and Drafts rely on provider-designated folders. Generic moves support ordinary top-level folder names only and require a recognized Trash folder. There is no permanent delete or empty-trash tool.
- Messages accept one recipient, a subject of up to 200 characters and text or HTML with [optional files and inline images](content.md). No CC or BCC. Replies require a matching original sender and compatible Reply-To and Message-ID. SMTP acceptance does not guarantee delivery. YahMail does not separately append a Sent copy.
- Test with a controlled account and a recipient you own before enabling real use. No live sends or mailbox modifications were used to verify this release.
