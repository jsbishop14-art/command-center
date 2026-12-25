# CC16 build spec: receipts, statement audit and money follow-up

Read first: ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md.

## 1. Receipts

- **Find them by code** in his work Gmail and in photos or PDFs dropped on the screen: supplier, date, total, tax, items,
  PO and the last four digits of the card. A receipt code cannot read goes to Claude once.
- **Business or not:** the card ending must be on the list in Settings. Anything else goes under "Not on a business card".
  Quotes, shipping notices and statements are not receipts. Refunds are shown as refunds.
- **Which job:** the PO usually holds something like the job name or address. Match it against open EZ Binder jobs (name,
  number, client, address), allowing for typing errors.
  - One clear match: that job, shown for him to confirm.
  - No PO, or no clear match: a Needs you item asks **Job, Overhead or Personal**, with the likely jobs first.
- **Which line:** show the top 3 line items of that job, each with a short reason, plus All lines. Code ranks them from
  his earlier choices (supplier, item words, job), then from words shared with the line. Claude is asked only when code
  has no clear first choice. A job with one line shows that line.
- **He always confirms**, however accurate it gets. Show how often the first suggestion was right, by month.
- **On confirm:**
  - Job: create the expense in EZ Binder with the receipt attached and the line set, read it back and check it. It stays
    in EZ Binder's own review queue. **It is never also sent to the accounting receipt address.** EZ Binder already
    passes it on, so sending both would count it twice.
  - Overhead: forward to the accounting receipt address in Settings, through the one allowed send function.
  - Personal: recorded, sent nowhere.
- **No doubles:** same supplier, date and total already in EZ Binder, or already forwarded, shows "Looks already entered"
  and needs a second yes.
- Nothing here changes how the crew enters expenses in EZ Binder.

## 2. Monthly statement audit

- **On the 1st**, a pinned item opens for last month: "Reconcile <month>". It cannot be snoozed or skipped, shows on
  Home, Needs you and touch screen 1, and clears only when every account is reconciled. An unfinished month stays pinned
  beside the next.
- **Accounts** are set in Settings. Start with one bank account and one credit card holding four cards as sub-accounts.
  Each card is shown on its own, and the card account is done when all of its cards are.
- **He adds the statement** by dropping a file. CSV first: he maps the columns once per account. PDF second, read by code;
  if it cannot be read exactly, ask for the CSV. Files stay on the Mac. Keep only the last four digits of any account.
- **Completeness:** opening balance plus activity must equal the closing balance when the file has them. Otherwise ask for
  the two balances. A gap stops that account from being marked reconciled.
- **Match by code** to EZ Binder expenses and to receipts Command Center forwarded: exact amount, date within 5 days,
  supplier close. Also try one charge against several expenses, and several against one. Refunds and transfers between
  the two accounts are recognized.
- **Leftovers** get one of: Job (enters the receipt flow above), Overhead, Personal, Transfer, or Already recorded, with a
  note. Remembered choices are suggested, never applied alone.
- **The other direction:** EZ Binder expenses with no charge, and identical expenses (same job, supplier, date, amount),
  are listed as "Possible duplicate or unpaid". Identical pairs can be a deposit and a balance, so he decides.
- **Reconciled** is his button, offered only when nothing is left. A summary is kept by month and can be downloaded.
- There is no connection to the accounting software. Say so on the screen: overhead matches come from what Command Center
  forwarded and what he marks.

## 3. Money follow-up, by code

- **Overdue invoices:** past due, by client, oldest first, with a Draft reply button. One item a week per client.
- **Estimates with no answer** after 7 days (editable): the same.
- **Payments mentioned** in the sweep become an item: client, amount, method. **Prepare it** calls prepare_payment and
  shows what EZ Binder read back. His later approval, in the app or by number, records it with his words quoted. Skip
  discards it. Never prepare and approve together. If EZ Binder refuses, show its reason.

## 4. Checks

1. At least 30 invented receipts: clear PO, misspelled PO, address PO, two similar jobs, none, split tender, refund, not a
   receipt, personal card.
2. A job receipt makes one expense and no email. An overhead receipt makes one email and no expense. Prove neither path
   can do both.
3. Line item set, with the read-back checked; the fallback when EZ Binder has no line field; a wrong read-back is flagged.
4. Suggestions improve on a replay of invented choices, and nothing is entered without a confirm.
5. The audit item appears on the 1st, has no snooze, survives a restart, and stays through the next month.
6. Reconciling: exact, one to many, many to one, two charges of the same amount, a missing charge, an extra expense, a
   duplicate pair, a balance gap, the same file twice.
7. Payments: approving needs a separate, later action. Discard works. No refund, award or send tool can be called.
8. Card and account numbers beyond four digits never reach storage, logs or the screen.
9. As Josh, all of it from the menu. As Christine, she sees it but cannot approve entries or payments.
