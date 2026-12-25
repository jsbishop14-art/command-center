#!/usr/bin/python3
"""Stands in for osascript in tests. Never talks to Messages.

It writes what it was asked to calls.jsonl beside the invented Messages database, then does what the
file "mode" there says: sent (default), error, norow, slow, hang, notallowed, refused, noaccount,
imessage-error (iMessage fails, SMS works), unsent (a row that is never marked sent), crash-late.
"""
import json, os, sqlite3, sys, time

db_path = os.environ["CC_MESSAGES_DB"]
folder = os.path.dirname(db_path)
script, args = os.path.basename(sys.argv[1]), sys.argv[2:]
mode_file = os.path.join(folder, "mode")
mode = open(mode_file).read().strip() if os.path.exists(mode_file) else "sent"
with open(os.path.join(folder, "calls.jsonl"), "a") as f:
    f.write(json.dumps({"script": script, "args": args}) + "\n")
if script == "window.applescript":
    sys.dont_write_bytecode = True
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import stub_window

    stub_window.run(folder, args)
    sys.exit(0)
if mode == "notallowed":
    sys.exit("execution error: Not authorized to send Apple events to Messages. (-1743)")
if script == "check.applescript":
    print("iMessage SMS")
    sys.exit(0)
how, target, words = args
if mode == "noaccount":
    sys.exit("execution error: no such account (9001)")
if mode == "refused":
    sys.exit("execution error: Messages got an error: Can't get participant. (-1728)")
if mode == "norow":
    sys.exit(0)
if mode == "slow":
    time.sleep(1)
if mode == "hang":
    time.sleep(20)
bad = mode == "error" or (mode == "imessage-error" and how == "iMessage")
db = sqlite3.connect(db_path, timeout=10)
if how == "chat":
    chat = db.execute("SELECT ROWID FROM chat WHERE guid = ?", (target,)).fetchone()[0]
else:
    guid = "%s;-;%s" % (how, target)
    row = db.execute("SELECT ROWID FROM chat WHERE guid = ?", (guid,)).fetchone()
    chat = row[0] if row else db.execute("INSERT INTO chat (guid, style, chat_identifier, display_name) VALUES (?, 45, ?, '')", (guid, target)).lastrowid
now = int((time.time() + float(os.environ.get("CC_TEST_OFFSET_MS") or 0) / 1000 - 978307200) * 1e9)
m = db.execute(
    "INSERT INTO message (guid, text, attributedBody, handle_id, service, date, is_from_me, is_read, is_sent, error) VALUES (?, ?, NULL, 0, ?, ?, 1, 1, ?, ?)",
    ("SENT-%d" % now, words, "iMessage" if how == "chat" else how, now, 0 if bad or mode == "unsent" else 1, 22 if bad else 0),
).lastrowid
db.execute("INSERT INTO chat_message_join (chat_id, message_id, message_date) VALUES (?, ?, ?)", (chat, m, now))
db.commit()
if mode == "crash-late":
    sys.exit("execution error: something odd (-10000)")
