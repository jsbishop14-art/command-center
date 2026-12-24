# EZ Binder connector contract

How Command Center talks to EZ Binder. Read from the live connector on 2026-12-24. Command Center acts as an ordinary
MCP client in code: no Claude call and no tokens.

## Connection

- Endpoint: https://ezcontractorbinder.com/api/mcp (MCP over HTTP, bearer token).
- Discovery: /.well-known/oauth-protected-resource names the authorization server; that server publishes
  /.well-known/oauth-authorization-server with a registration endpoint. Grants: authorization_code and refresh_token.
  Read both at connect time; never hard-code the authorization server.
- Flow: register a client once, PKCE sign-in started from Settings, callback on the app's own public or local URL.
  Tokens and the client id go in the secret store. Refresh before expiry. A failed refresh raises a Problem and a
  Needs you item with Reconnect.
- **Not proven:** sign-in from a client other than Claude has not been tried. The go-live step tests it with
  list_projects before anything else is switched on. If sign-in is refused, say so plainly and keep the features off.
- On connect and once a day, call tools/list and compare names and required fields with this file. A difference raises
  a Problem naming the tool, and switches off only the features that use it.

## Tools used

Dates are YYYY-MM-DD, ids are UUIDs, times are 24-hour in the company's time zone.

| Tool | Input (required in bold) | Use |
| --- | --- | --- |
| list_projects | include_closed | Jobs: id, name, project_number, status, dates, link |
| get_project | **project_id** | Client, open counts, line_items [{id, name, cost_code, kind}] |
| get_project_team | **project_id** | Member ids |
| get_schedule | **from**, **to** (max 62 days), project_id | entries, dated tasks, company_holidays |
| find_missing_daily_logs | **from**, **to** (max 14 days), project_id | Days with clocked time and no log |
| list_daily_logs | **project_id**, **from**, **to** (max 62 days) | Last log for the prep brief |
| list_punch_items | **project_id**, status | Open punch items |
| add_punch_item | **project_id**, **title**, description, location, priority, trade | Approved punch items |
| search_contacts, search_subcontractors | **query** (2 to 80 characters) | Match people to phone and email |
| add_contact | **contact_type** (lead or client), names or company_name, mobile, email, source, notes | Approved new contacts. It cannot add a sub or vendor: raise a Needs you item with a link instead |
| create_appointment | **title**, **day**, **start_time**, **end_time**, type, project_id, contact_id, member_ids, location, internal_notes | Deliveries. Never pass send_invite |
| list_expenses | **from**, **to** (max 62 days), project_id, status | date, supplier, amount, category, state, status, description |
| create_expense | **project_id**, **supplier**, **amount**, **expense_date**, cost_category (material or other), description, receipt_file_name, receipt_mime_type, receipt_file_base64 (3 MB), line_item_id (see below) | Approved job receipts. Lands in EZ Binder's review queue |
| start_file_upload, attach_expense_receipt | see tools/list | Receipts over 3 MB |
| list_open_receivables | none | Overdue invoices and aging |
| list_estimates | status | Sent estimates with no answer |
| prepare_payment | **project_id**, **amount**, **method** (check, ach, cash, zelle, card_outside), payment_date, reference, memo, applications | Records nothing |
| approve_prepared_payment | **prepared_payment_id**, **person_said** | Only after Josh approves that exact payment later |
| discard_prepared_payment | **prepared_payment_id** | When he skips it |

A repeated identical request within 10 minutes returns the first result; never set confirm_repeat from code.

## line_item_id

A small EZ Binder change adds an optional line_item_id to create_expense and returns line_item_id and line_item_name
from list_expenses. Build for it, and detect it from tools/list:

- **Present:** send the confirmed line, then read the expense back and check the line matches.
- **Absent:** put "Line: <name>" at the start of the description and say on the item "Set the line in EZ Binder when you
  approve it."

## Rules

- Reads run on a timer or Refresh. **Every write needs Josh's approval of that exact item**, in the app or by reply,
  with one exception: a delivery both sides confirmed is added as an appointment, with Undo instructions on the item,
  because the connector cannot delete.
- Payments: prepare, show what the connector read back, then approve only on his later yes, quoting his words in
  person_said. Never prepare and approve in the same step. Never call a refund, award, send or delete tool.
- One wrapper holds the list of tools the app may call. Any other name is refused before it leaves the app, with a test
  that proves it.
- Build and test sessions use a stub. They never call the real endpoint.
