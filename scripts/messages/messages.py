#!/usr/bin/python3
"""Reads this Mac's Messages and call history, read only, and sends an approved text through Messages.

CC14 spec section 2. Only what macOS and Python 3 already have. Started by one module of the app
(src/lib/texts/script.ts) and by scripts/messages/selftest. It listens on nothing and calls nothing
on the network: one JSON request on standard input, one JSON answer on standard output.

    messages.py scan|messages|search|calls|check|send|confirm

It never writes to either database and never prints message text to standard error.
"""
import hashlib
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
from urllib.parse import quote

HERE = os.path.dirname(os.path.abspath(__file__))
APPLE_EPOCH = 978307200  # 2001-01-01, where Apple's dates start

# What the reader relies on. If macOS changes one of these it stops and says which, rather than guess.
MESSAGES_NEEDS = {
    "message": "guid text attributedBody handle_id service date is_from_me is_read is_sent error item_type "
    "associated_message_guid associated_message_type cache_has_attachments date_edited date_retracted",
    "chat": "guid style chat_identifier display_name",
    "handle": "id",
    "chat_message_join": "chat_id message_id message_date",
    "chat_handle_join": "chat_id handle_id",
    "attachment": "transfer_name mime_type",
    "message_attachment_join": "message_id attachment_id",
}
CALLS_NEEDS = {"ZCALLRECORD": "Z_PK ZADDRESS ZDATE ZDURATION ZANSWERED ZORIGINATED"}

GROUP = 43  # chat.style of a group
REACTIONS = {0: "loved", 1: "liked", 2: "disliked", 3: "laughed at", 4: "emphasized", 5: "questioned", 6: "reacted to", 7: "reacted to"}


class Stop(Exception):
    """A plain reason the app understands: no_access, missing, changed, busy, failed."""

    def __init__(self, kind, detail=""):
        super().__init__(kind)
        self.kind, self.detail = kind, detail


# ---- Opening a database, read only -----------------------------------------------------------------


def open_read_only(path, needs):
    if not path:
        raise Stop("missing")
    try:
        with open(path, "rb"):
            pass
    except FileNotFoundError:
        raise Stop("missing")
    except OSError:
        raise Stop("no_access")
    uri = "file:" + quote(os.path.abspath(path)) + "?mode=ro"
    # With no write-ahead file beside it nothing is pending. "immutable" then keeps SQLite from
    # creating its own helper files in Apple's folder.
    if not os.path.exists(path + "-wal"):
        uri += "&immutable=1"
    try:
        db = sqlite3.connect(uri, uri=True, timeout=5)
        db.execute("PRAGMA query_only = ON")
        for table, columns in needs.items():
            have = {r[1] for r in db.execute("PRAGMA table_info(%s)" % table)}
            if not have:
                raise Stop("changed", table)
            for c in columns.split():
                if c not in have:
                    raise Stop("changed", "%s.%s" % (table, c))
    except sqlite3.Error as e:
        raise sql_stop(e)
    return db


def sql_stop(e):
    said = str(e).lower()
    if "locked" in said or "busy" in said:
        return Stop("busy")
    if "authoriz" in said or "unable to open" in said or "permission" in said:
        return Stop("no_access")
    if "no such" in said:
        return Stop("changed", "a table or column")
    return Stop("failed")


# ---- Small readers ---------------------------------------------------------------------------------


def unix_ms(value):
    """Apple's date to milliseconds since 1970. Older rows hold seconds, newer ones nanoseconds."""
    if not value:
        return None
    seconds = value / 1e9 if abs(value) > 1e11 else value
    return int(round((seconds + APPLE_EPOCH) * 1000))


def apple_ns(ms):
    return int((ms / 1000 - APPLE_EPOCH) * 1e9)


def norm(handle):
    """One key per person, however the number is written. Same rule as src/lib/texts/keys.ts."""
    h = (handle or "").strip()
    if "@" in h:
        return "e:" + h.lower()
    digits = re.sub(r"\D", "", h)
    if h.startswith("+") and not digits.startswith("1"):
        return "p:+" + digits if len(digits) >= 8 else None
    if len(digits) == 11 and digits.startswith("1"):
        digits = digits[1:]
    return "p:" + digits if len(digits) == 10 else None


def body_text(blob):
    """The words inside attributedBody: an archived NSAttributedString. None if it cannot be read."""
    if not blob:
        return None
    at = blob.find(b"NSString")
    if at < 0:
        return None
    start = blob.find(b"\x84\x01+", at, at + 24)
    if start < 0:
        return None
    i = start + 3
    size = {0x81: 2, 0x82: 4}.get(blob[i] if i < len(blob) else 0, 0)
    if size:
        length, i = int.from_bytes(blob[i + 1 : i + 1 + size], "little"), i + 1 + size
    else:
        length, i = (blob[i] if i < len(blob) else 0), i + 1
    raw = blob[i : i + length]
    return raw.decode("utf-8", "replace") if len(raw) == length else None


def words(text, blob):
    said = text if text else body_text(blob)
    return (said or "").replace("\ufffc", "").replace("\ufffd", "").strip()


def marks(n):
    return ",".join("?" * n)


def chat_ids(db, guids):
    out = []
    for i in range(0, len(guids), 500):
        part = guids[i : i + 500]
        out += [r[0] for r in db.execute("SELECT ROWID FROM chat WHERE guid IN (%s)" % marks(len(part)), part)]
    return out


# ---- Commands --------------------------------------------------------------------------------------


def scan(db, req):
    """Every conversation, with who and when but none of the words."""
    recent = apple_ns(req.get("recent_ms", 0))
    edited_since = apple_ns(req.get("edited_since_ms", 0))
    people = {}
    for chat, handle in db.execute("SELECT j.chat_id, h.id FROM chat_handle_join j JOIN handle h ON h.ROWID = j.handle_id"):
        people.setdefault(chat, []).append(handle)
    unread = dict(
        db.execute(
            "SELECT j.chat_id, count(*) FROM message m JOIN chat_message_join j ON j.message_id = m.ROWID "
            "WHERE m.is_read = 0 AND m.is_from_me = 0 AND m.item_type = 0 AND m.associated_message_type = 0 "
            "AND m.date > ? GROUP BY j.chat_id",
            (recent,),
        )
    )
    top = db.execute("SELECT max(ROWID) FROM message").fetchone()[0] or 0
    # An edit or an unsend changes a message in place, soon after it was sent.
    edited = {
        r[0]
        for r in db.execute(
            "SELECT DISTINCT j.chat_id FROM message m JOIN chat_message_join j ON j.message_id = m.ROWID "
            "WHERE m.ROWID > ? AND (m.date_edited > ? OR m.date_retracted > ?)",
            (top - 2000, edited_since, edited_since),
        )
    }
    chats = []
    for rowid, guid, style, ident, name in db.execute("SELECT ROWID, guid, style, chat_identifier, display_name FROM chat").fetchall():
        last = db.execute(
            "SELECT m.date, m.service FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id "
            "WHERE j.chat_id = ? AND m.item_type = 0 AND m.associated_message_type = 0 "
            "ORDER BY j.message_date DESC, m.ROWID DESC LIMIT 1",
            (rowid,),
        ).fetchone()
        if not last:
            continue
        mine = None
        if last[0] > recent:
            mine = db.execute(
                "SELECT m.date FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id "
                "WHERE j.chat_id = ? AND m.is_from_me = 1 AND m.error = 0 AND m.item_type = 0 AND m.associated_message_type = 0 "
                "ORDER BY j.message_date DESC, m.ROWID DESC LIMIT 1",
                (rowid,),
            ).fetchone()
        chats.append(
            {
                "guid": guid,
                "group": style == GROUP,
                "handle": ident or "",
                "name": name or "",
                "people": people.get(rowid, []),
                "lastAt": unix_ms(last[0]),
                "lastMineAt": unix_ms(mine[0]) if mine else None,
                "service": last[1] or "",
                "lastRow": db.execute("SELECT max(message_id) FROM chat_message_join WHERE chat_id = ?", (rowid,)).fetchone()[0],
                "unread": unread.get(rowid, 0),
                "edited": rowid in edited,
            }
        )
    return {"chats": chats}


MESSAGE_COLUMNS = (
    "m.ROWID, m.guid, m.text, m.attributedBody, m.date, m.is_from_me, m.service, m.error, m.is_sent, "
    "m.associated_message_type, m.associated_message_guid, m.date_edited, m.date_retracted, m.cache_has_attachments, h.id"
)


def to_message(db, r):
    row, guid, text, blob, date, mine, service, error, sent, kind, target, edited, retracted, has_files, handle = r
    out = {"row": row, "guid": guid, "at": unix_ms(date), "mine": bool(mine), "from": handle or "", "service": service or ""}
    if kind and 2000 <= kind <= 3999:
        out.update(kind="reaction", text="", removed=kind >= 3000, reaction=REACTIONS.get(kind % 1000, "reacted to"))
        out["target"] = (target or "").split("/")[-1].replace("bp:", "")
        return out
    said = words(text, blob)
    files = []
    if has_files:
        for name, mime in db.execute(
            "SELECT a.transfer_name, a.mime_type FROM message_attachment_join j JOIN attachment a ON a.ROWID = j.attachment_id WHERE j.message_id = ?",
            (row,),
        ):
            files.append({"name": name or "", "type": mime or ""})
    if retracted or (edited and not said and not files):
        out.update(kind="unsent", text="")
    else:
        out.update(kind="text", text=said, files=files, edited=bool(edited))
        if mine:
            out["failed"] = bool(error)
            out["sent"] = bool(sent)
    return out


def messages(db, req):
    """The newest messages of the conversations the app names, oldest first."""
    skip = set(req.get("skip", []))
    out = {}
    for t in req["threads"]:
        ids = chat_ids(db, t["guids"])
        got = []
        if ids:
            for r in db.execute(
                "SELECT " + MESSAGE_COLUMNS + " FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id "
                "LEFT JOIN handle h ON h.ROWID = m.handle_id WHERE j.chat_id IN (%s) AND m.item_type = 0 "
                "ORDER BY j.message_date DESC, m.ROWID DESC LIMIT ?" % marks(len(ids)),
                ids + [int(req.get("limit", 40))],
            ):
                if not r[5] and norm(r[14]) in skip:
                    continue  # someone on the leave-out list, in a group he picked
                got.append(to_message(db, r))
        out[t["key"]] = got[::-1]
    return {"threads": out}


def search(db, req):
    """The newest message holding the words, per conversation."""
    want = req["q"].casefold()
    skip = set(req.get("skip", []))
    since = apple_ns(req.get("since_ms", 0))
    out = {}
    for t in req["threads"]:
        ids = chat_ids(db, t["guids"])
        if not ids:
            continue
        for text, blob, date, mine, handle, retracted in db.execute(
            "SELECT m.text, m.attributedBody, m.date, m.is_from_me, h.id, m.date_retracted FROM chat_message_join j "
            "JOIN message m ON m.ROWID = j.message_id LEFT JOIN handle h ON h.ROWID = m.handle_id "
            "WHERE j.chat_id IN (%s) AND j.message_date > ? AND m.item_type = 0 AND m.associated_message_type = 0 "
            "ORDER BY j.message_date DESC" % marks(len(ids)),
            ids + [since],
        ):
            if retracted or (not mine and norm(handle) in skip):
                continue
            said = words(text, blob)
            if want in said.casefold():
                out[t["key"]] = {"text": said, "at": unix_ms(date)}
                break
    return {"hits": out}


def calls(db, req):
    """Calls since a time: who, when, and whether each was answered or made from here."""
    since = req.get("since_ms", 0) / 1000 - APPLE_EPOCH
    out = []
    for pk, address, date, seconds, answered, made in db.execute(
        "SELECT Z_PK, ZADDRESS, ZDATE, ZDURATION, ZANSWERED, ZORIGINATED FROM ZCALLRECORD WHERE ZDATE > ? ORDER BY ZDATE", (since,)
    ):
        who = address.decode("utf-8", "replace") if isinstance(address, bytes) else (address or "")
        out.append({"id": pk, "handle": who, "at": unix_ms(date), "seconds": int(seconds or 0), "answered": bool(answered), "made": bool(made)})
    return {"calls": out}


# ---- Sending ---------------------------------------------------------------------------------------


def osascript(program, script, args, timeout):
    """Runs one fixed AppleScript file. The number and the words are arguments, never script text."""
    try:
        r = subprocess.run([program, os.path.join(HERE, script)] + args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    except subprocess.TimeoutExpired:
        return None, "timeout"
    except OSError:
        return None, "not_started"
    if r.returncode == 0:
        return r.stdout.decode("utf-8", "replace"), None
    said = r.stderr.decode("utf-8", "replace")
    if "-1743" in said:
        return None, "not_allowed"
    if "(9001)" in said:
        return None, "no_account"
    return None, "refused"


def digest(text):
    return hashlib.sha256(re.sub(r"\s+", " ", text).strip().encode()).hexdigest()


def find_outgoing(db, req, since_row, since_ms):
    """Our own text in the Messages database: the same words, in that conversation, sent after we asked."""
    handle, guids = req.get("handle"), set(req.get("guids", []))
    want = req.get("digest") or digest(req["text"])
    best = None
    for row, text, blob, sent, error in db.execute(
        "SELECT ROWID, text, attributedBody, is_sent, error FROM message WHERE ROWID > ? AND date >= ? AND is_from_me = 1 "
        "AND item_type = 0 AND associated_message_type = 0 ORDER BY ROWID",
        (since_row, apple_ns(since_ms)),
    ):
        if digest(words(text, blob)) != want:
            continue
        where = db.execute(
            "SELECT c.guid, c.chat_identifier FROM chat_message_join j JOIN chat c ON c.ROWID = j.chat_id WHERE j.message_id = ?", (row,)
        ).fetchall()
        if any(g in guids or (handle and norm(i) == norm(handle)) for g, i in where):
            best = {"row": row, "sent": bool(sent) and not error, "error": int(error or 0)}
            if best["sent"]:
                return best
    return best


def send(db, req):
    """One text. It counts as sent only when Messages' own record of it says sent with no error."""
    wait = req.get("wait_ms", 60000) / 1000
    top = db.execute("SELECT max(ROWID) FROM message").fetchone()[0] or 0
    ways = [("chat", req["guids"][0])] if req.get("group") else [(s, req["handle"]) for s in req["services"]]
    why = "refused"
    for how, target in ways:
        asked = time.time()
        _, failed = osascript(req["osascript"], "send.applescript", [how, target, req["text"]], min(30, max(wait, 1)))
        if failed == "no_account":
            why = failed
            continue  # nothing was handed over, so the next account may be tried
        if failed in ("not_allowed", "not_started"):
            return {"state": "failed", "reason": failed}
        # Even when osascript complains or times out, Messages may have taken the text. Only its own
        # record settles it, so look before saying anything.
        look_until = asked + wait
        found = None
        while True:
            db = open_read_only(req["db"], MESSAGES_NEEDS)
            found = find_outgoing(db, req, top, 0)
            db.close()
            if found and (found["sent"] or found["error"]):
                break
            if failed == "refused" and not found and time.time() > asked + min(5, wait):
                break
            if time.time() >= look_until:
                break
            time.sleep(min(1, max(0.05, wait / 20)))
        if found and found["sent"]:
            return {"state": "sent", "row": found["row"], "service": how}
        if found and found["error"]:
            top, why = found["row"], "error"  # Messages itself says it was not delivered
            continue
        if found:
            return {"state": "unsure", "reason": "still_sending"}
        if failed == "refused":
            return {"state": "failed", "reason": "refused"}
        return {"state": "unsure", "reason": "no_record"}
    return {"state": "failed", "reason": why}


def confirm(db, req):
    """After a crash, or when it was never confirmed: did that text go out?"""
    found = find_outgoing(db, req, 0, req["since_ms"])
    if not found:
        return {"state": "none"}
    return {"state": "sent" if found["sent"] else "failed" if found["error"] else "unsure", "row": found["row"]}


# ---- Permissions -----------------------------------------------------------------------------------


def check(req):
    out = {}
    for name, needs in (("messages", MESSAGES_NEEDS), ("calls", CALLS_NEEDS)):
        if name not in req["look"]:
            continue
        path = req["db"] if name == "messages" else req["calls_db"]
        try:
            db = open_read_only(path, needs)
            out[name] = "ok"
            if name == "messages":
                out["sms_seen"] = bool(
                    db.execute("SELECT 1 FROM message WHERE service IN ('SMS', 'RCS') AND date > ? LIMIT 1", (apple_ns((time.time() - 60 * 86400) * 1000),)).fetchone()
                )
            db.close()
        except Stop as s:
            out[name] = s.kind
        except sqlite3.Error as e:
            out[name] = sql_stop(e).kind
    if req.get("osascript"):
        said, failed = osascript(req["osascript"], "check.applescript", [], 30)
        out["automation"] = failed or "ok"
        out["accounts"] = said.split() if said else []
    return out


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        req = json.load(sys.stdin)
        if command == "check":
            answer = check(req)
        elif command == "calls":
            answer = calls(open_read_only(req.get("db"), CALLS_NEEDS), req)
        else:
            run = {"scan": scan, "messages": messages, "search": search, "send": send, "confirm": confirm}[command]
            answer = run(open_read_only(req.get("db"), MESSAGES_NEEDS), req)
        answer["ok"] = True
    except Stop as s:
        answer = {"ok": False, "error": s.kind, "detail": s.detail}
    except sqlite3.Error as e:
        s = sql_stop(e)
        answer = {"ok": False, "error": s.kind, "detail": s.detail}
    except Exception as e:  # the type only: an error's own words could quote a message
        answer = {"ok": False, "error": "failed", "detail": type(e).__name__}
    json.dump(answer, sys.stdout)
    return 0 if answer["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
