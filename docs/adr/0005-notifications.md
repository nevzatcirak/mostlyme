# ADR 0005: Notifications

Status: accepted

## Context

The owner wants to know when somebody talks to the assistant, by email or Telegram, without watching the dashboard. Visitors write the text that goes into these messages, and the messages need a mail password and a bot token. Sending must never slow down or break an answer.

## Decisions

### One entry point
`Notifier.notify(event)` in `src/server/notify.ts` is the only way in. It returns at once, never throws, and only writes to the database. The chat calls it once, for the first message of a new conversation. A new kind of event (an agent-to-agent conversation, an approval request) adds one member to `NotifyEvent` and one line of wording. Nothing else needs to change. Neither is built yet.

### A queue in the database
`notify_events` records what happened, `notify_outbox` the messages to send. A timer (every 30 seconds, and right after queueing) claims due rows, sends, and records the result. A failed message is tried again after 30 seconds, 5 minutes and 30 minutes, then given up. The Notifications page lists the latest messages with their state and error. Errors are stored as short codes (`notify_smtp_auth`, `notify_token_rejected`, …) and never as the text a server returned, which could contain anything.

### Duplicates
An event is unique by kind and reference (the conversation id), each message by channel and key, and a claim is one atomic update, so a restart or a second process does not queue or send twice. A digest claims its local date in the same transaction that creates it. A message that was being sent when the process died is not sent again; after five minutes it is shown as "interrupted". This favours a possible loss over a duplicate. Duplicates can still happen when a server accepts a message but the answer is lost (timeout), because we then try again. A message shown as interrupted may also have arrived.

### Volume
Each channel sends at most five new-conversation messages an hour. Later ones are added to one waiting message that goes out when the hour has room, listing up to 20 and the number left. A digest lists at most 20 and counts the rest. Telegram's 4096-character limit also ends a list early, and the rest is counted as "more".

### Digest
Once per local date, at the first check at or after the chosen hour in the chosen time zone. The time zone database decides what the local hour is, so a skipped hour (spring) sends at the next one, and a repeated hour (autumn) sends once. A day without conversations sends nothing.

### Secrets
The SMTP password and the bot token are sealed in the secret store like model keys, and no route returns them. The password belongs to the host, port and user it was entered for: when one of them changes it is deleted, and enabling email with a user name but no password is refused. Sending reads the settings and the password in one statement. The Telegram token is part of a request address, so every failure of that request is replaced by a code, and no error text is passed on or logged.

### Visitor text is data
Email is plain text only, with a fixed subject. The from and to addresses come from the owner, are checked against a strict single-address pattern, and are also given as the envelope. Visitor-controlled strings (question, account name, invitation label) are reduced to one line without control or bidirectional characters and shortened. Telegram messages are sent without a parse mode and with link previews off. A visitor can still write a link; it is shown as text in quotes.

### TLS
Port 465 uses TLS from the start. Any other port must upgrade with STARTTLS or nothing is sent, not even the password. Only `localhost`, `127.0.0.1` and `::1` may use plain SMTP.

### Wording
The messages are in `notify.ts`, in the assistant's language, because the server has no access to the web locale files. Everything on the page is in `src/web/locales`.

## Consequences

- Copies of the first question stay in `notify_events` for at most seven days. Deleting a conversation, by hand or through retention, deletes its copy too, and a message that was not sent yet is dropped. What already went out by email or Telegram stays there.
- Two server processes would both run timers; claims keep them from sending twice, but the digest hour is checked by each.
- Not built: per-visitor muting, and urgent events that skip the hourly limit.

## Later: answering requests from Telegram

The owner replies to the message about a request and says in their own words what to answer. The model writes it out, the bot shows it, and only the owner's Send gives the answer, through the same code as the dashboard. Off until switched on.

- **Only the owner's private chat.** Chat and sender must both be the number that was set, so groups and channels are refused. Anybody else who finds the bot gets no reply.
- **The bot asks Telegram for news** instead of offering an address for it, so nothing new is open to the internet. One bot belongs to one installation, because Telegram gives each message to one listener.
- **Visitor text is data.** It is given to the model as such, and even a misled model only changes a text that the owner reads first. The answer is cut to what the schema allows: a time only for a meeting that is accepted.
- **Times.** The model writes the time on the owner's clock and the code turns it into a moment, so the model never reckons with time zones. The message shows weekday, date and zone.
- **Once.** An update is noted before it is handled, and a version is claimed when it is sent. A newer version, or an answer given in the dashboard, makes older ones unusable.
- **WhatsApp** would need a business account, its own number and approved templates for the first message, so it is not built.
