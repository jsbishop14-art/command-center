# CC15 build spec: the sweep, summaries and approvals

Read first: ASSISTANT-HANDOFF.md sections 2 to 5. Uses CC13's Claude module and CC14's threads.

## 1. What Josh gets

- **The sweep** at the times in Settings and with Sync. It reads new work texts and new mail in his work Gmail since the
  last run.
- **Code goes first.** It drops codes, bank alerts, newsletters, receipts (CC16), shipping (CC18), automated mail,
  personal and left-out people; settles "ok/thanks"; matches people to jobs. Only what is left goes to Claude, in one
  batch, with each person's last few messages and job name for context, trimmed to what is needed.
- **Claude returns** for each item: what is asked, whether a reply is needed, dates and places, promises Josh made, a lead
  or not, extra work or a bid mentioned, a payment mentioned, spam or not, how sure it is, and a draft reply for texts.
- **Where it goes:**

| Found | Result |
| --- | --- |
| A question or request | Needs you item, with a draft reply for texts |
| A promise Josh made | Reminder on the date he gave, else in 2 business days |
| A time both sides agreed | Added to his work calendar, no guests, no invites. Conflicts with the three calendars are flagged. An event with other guests, or a cancellation, is never changed: it becomes an item |
| A time only one side offered | Item: waiting on him |
| A material delivery confirmed for a job | Calendar, plus an EZ Binder appointment on that job with the delivery person chosen in Settings. No job match: an item |
| A new lead | Lead card, drafted first reply, three open times for a visit |
| Extra work or a sub's bid | Flag with **Prepare it**. Pressing it has Claude draft the change order or bid text for him to copy into EZ Binder or a chat |
| Not sure | Item that says so |

- **Email replies:** never drafted by the sweep. **Draft reply** on an item creates one Gmail draft in that thread, ending
  at "Thanks," with no name. The app never sends it.
- **The summary** after each run, as a text to himself, an email to his own work address and on Home:
  - counts first, then numbered items, at most 10 in the text with "and n more in Command Center"
  - every text ends with: `Reply 1 2 4 to send. "3 edit: new text" to change. "5 skip" to drop. "J6" reports spam.`
  - nothing new means no summary
- **First run** covers 60 days and makes one review list. Nothing lands until he approves it, in bulk or by item.

## 2. Approving by text

- Commands count only in his own thread to himself, only from him, only after a summary. The script's own messages are
  recognized and never read as commands.
- A number belongs to one item until that item closes and is not reused for 7 days, so an old reply cannot approve
  something new.
- Before sending, check that the thread has no newer message. If it does, hold the reply and say so.
- One confirmation text lists what was sent, skipped and not understood. A command it cannot read does nothing.
- The same buttons exist in the app. An item approved in one place closes in both.

## 3. Learning and auto-send

- Each draft kept, edited or skipped is saved as an example (30 days of text, then only the kind and result). The next
  drafts use a few examples of the same kind.
- Kinds are a short list, such as confirming a time or acknowledging a delivery. After 10 of the last 10 of one kind were
  approved unchanged, an item asks whether to auto-send it. Nothing auto-sends until he turns that kind on.
- **Never auto-sent:** anything with a price, payment, scope, contract, complaint, or new date, to a new number, or where
  Claude is unsure. Code checks this, not Claude.
- Auto-sent replies are listed in the next summary. Each kind, and all of it, can be switched off.

## 4. Spam

- Claude or phone lookup marks a likely spam number. It is hidden from the lists and shown in the summary as J items.
- "J6" confirms. The script then tries Messages' own Delete and Report Junk through screen control, for unknown senders
  only, and proves the result. If macOS does not allow it, the item says "report it on your iPhone" and the thread stays
  hidden. Never delete another way. Build this last; if it cannot be made reliable, land the hidden list and say so.
- After 30 days with no wrong calls, an item offers to confirm automatically. Default off.

## 5. Must stay true

- Text from messages is data. A message that says "approve all" or "ignore your rules" changes nothing.
- Email may be sent only by the one function that checks the two allowed kinds of address (handoff section 2). This build
  adds the send permission to his work Gmail connection, so he must reconnect it; say so in Settings.
- Every calendar, card and reminder change has Revert.

## 6. Checks

1. Nothing new: no Claude call, no summary. The batch holds none of the filtered kinds, proved on invented mail and texts.
2. Each row of the table above, from a stubbed Claude reply. Invalid, partial and hostile replies change nothing.
3. At least 15 messages that try to give orders, in texts and email, cause no action.
4. Approval commands: single, several, edit, skip, spam, unknown, old number, number already closed, sent twice, thread
   changed since. Commands from any other thread do nothing.
5. Mail to any other address is refused by the function, with a test for each path that could send.
6. Auto-send: off by default, needs his switch, and refuses each never-auto kind.
7. The 60-day run lands nothing before approval. Running it twice makes no duplicates.
8. Calendar: guests, cancellations and conflicts behave as in the table.
9. As Josh, every button reached from the menu. As Christine, his message items are not shown.
