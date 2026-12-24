# CC14 build spec: texts and missed calls

Read first: ASSISTANT-HANDOFF.md sections 2, 3, 5. No Claude in this build.

## 1. What Josh gets

- **A Texts screen** with every work thread, newest first, unread and waiting counts, the matched EZ Binder client and
  job, and a search. A thread opens to its messages. Christine does not see it: his texts are his (the one exception to
  "Christine sees everything"; log it as a decision).
- **Waiting on you / Waiting on them**, one list, by code: the other person wrote last with a question or request and has
  no reply; or Josh asked and has none. "Ok", "thanks", reactions and similar are settled automatically and listed as
  handled. No reply needed removes that thread until a new message.
- **Urgent alert.** A client with an active job has waited 2 hours inside alert hours: a Needs you item, the touch
  screen, and one text to himself. Once per wait. Hours are editable.
- **Who is read.** Work contacts only: EZ Binder clients, leads and subs, the Contacts list, and anyone he marks as work.
  Group chats only when he picks them. People on the leave-out list never. An unknown number shows as "Unknown" with
  Work, Personal and Spam buttons; later builds read unknown numbers for leads.
- **Marked work but not in EZ Binder:** an item to add them as a lead or client, on approval. For a sub or vendor, a link
  to add them by hand.
- **Send a reply** from the thread. It goes from his number and shows on his phone. The screen says Sending, Sent, or Not
  sent with the reason. If sending fails, **Open on iPhone** gives a link that opens the reply ready to send.
- **Missed calls.** A call-back list from the Mac's call history: who, when, the job, the last text or email, and the
  phone lookup result for unknown numbers. Calling or texting back clears it. No voicemail.

## 2. The local script

A small program in scripts/messages/ using only what macOS and Python 3 already have.

- **Read:** open ~/Library/Messages/chat.db read only. Never write to it, copy it into the repo or keep a second copy.
  Follow by row id. Message text can sit in the text column or only in attributedBody; decode both. Handle edits,
  unsent messages, reactions, attachments (name and type only) and group chats.
- **Send:** one fixed AppleScript run by osascript, with the number and text passed as arguments, never built into the
  script. Address the person by number through the iMessage account, else the SMS account. For a group, use its chat id.
- **Prove it:** a zero exit does not mean sent. Success is the new outgoing row in chat.db marked sent with no error,
  within 60 seconds. Record the attempt before sending, so a crash never sends twice.
- **Limits:** only a reply Josh approved, only to a thread he already has, at most 30 an hour, one at a time.
- **Call history** is read the same way, read only, from the Mac's call history database.
- Talks to the app on this Mac only. Nothing listens on the network.
- **Permission check** in Settings: Full Disk Access, Automation for Messages, Messages signed in, SMS forwarding seen.
  Each shows Ready or the exact step to fix it.

## 3. Storage

Keep only what the screens need: thread id, contact, last message times, waiting state, and handled marks. Message text
is read live from chat.db and not stored, except the text of items on Needs you, deleted 30 days after they close.

## 4. Self-test for the Mac

scripts/messages/selftest: checks permissions, reads the newest 5 thread times (no text printed), and, only with
`--send-to-me`, sends one text to the number in Settings and proves delivery. The build never runs the send. Write
docs/guides/texts_setup.md for the Mac and iPhone steps, including Text Message Forwarding and Calls on Other Devices.

## 5. Checks

1. Against invented chat.db files with the real table names: plain text, attributedBody only, edits, reactions, groups,
   SMS and iMessage, an unknown number, a changed table (raises a Problem and stops, loses nothing).
2. The database is opened read only, proved by a write attempt that fails.
3. Sending with a fake osascript: sent, error row, no row, timeout, quotes, emoji and new lines unchanged, crash between
   record and send never sends twice, the hourly limit.
4. Waiting rules on at least 40 invented conversations with stated answers.
5. Personal, left-out and unpicked group messages never reach the screen, items or logs.
6. As Josh, reach Texts and Missed calls from the menu, reply, and see each send state. As Christine, no menu item and
   the address is refused.
7. With the switch off, neither database is opened.
