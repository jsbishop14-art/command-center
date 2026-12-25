#!/usr/bin/python3
"""Reads this Mac's Messages, call history and voicemail, read only, sends an approved text through
Messages, and reports spam with Messages' and Phone's own buttons.

CC14 spec section 2, CC19 spec sections 1 and 2. Only what macOS and Python 3 already have. Started by one module of the app
(src/lib/texts/script.ts) and by scripts/messages/selftest. It listens on nothing and calls nothing
on the network: one JSON request on standard input, one JSON answer on standard output.

    messages.py scan|messages|search|calls|voicemails|transcripts|recording|check|send|confirm|report

It never writes to any of the databases and never prints message text to standard error. The only way it
removes anything is Apple's own "Delete and Report", pressed on screen.
"""
import base64
import hashlib
import json
import os
import plistlib
import re
import sqlite3
import subprocess
import sys
import tempfile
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
VOICEMAIL_NEEDS = {"ZSTOREDMESSAGE": "Z_PK ZFROM ZDATECREATED ZDATEDELETED ZDURATION ZFILETYPE ZRECORDUUID ZTRANSCRIPT"}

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


# ---- Voicemail -------------------------------------------------------------------------------------


def voicemails(db, req):
    """Voicemails since a time: who, when, how long, and whether there is a transcript. None of the words."""
    since = req.get("since_ms", 0) / 1000 - APPLE_EPOCH
    out = []
    for pk, who, date, seconds, kind, has in db.execute(
        "SELECT Z_PK, ZFROM, ZDATECREATED, ZDURATION, ZFILETYPE, ZTRANSCRIPT IS NOT NULL FROM ZSTOREDMESSAGE "
        "WHERE ZDATEDELETED IS NULL AND ZDATECREATED > ? ORDER BY Z_PK", (since,)
    ):
        out.append({"id": pk, "handle": who or "", "at": unix_ms(date), "seconds": int(round(seconds or 0)), "type": kind or "", "words": bool(has)})
    return {"voicemails": out}


def unarchive(blob):
    """An NSKeyedArchiver file as plain lists, dicts and strings."""
    p = plistlib.loads(bytes(blob))
    objects = p["$objects"]

    def value(v, depth):
        if depth > 12:
            return None
        if isinstance(v, plistlib.UID):
            v = objects[v.data]
        if isinstance(v, list):
            return [value(x, depth + 1) for x in v]
        if not isinstance(v, dict):
            return None if v == "$null" else v
        if "NS.keys" in v:
            keys = [value(k, depth + 1) for k in v["NS.keys"]]
            return {str(k): value(x, depth + 1) for k, x in zip(keys, v["NS.objects"])}
        if "NS.objects" in v:
            return [value(x, depth + 1) for x in v["NS.objects"]]
        if "NS.string" in v:
            return v["NS.string"]
        return {k: value(x, depth + 1) for k, x in v.items() if k != "$class"}

    return value(p["$top"]["root"], 0)


def transcript_text(blob):
    """What was said, or "" when it cannot be read. Never a guess."""
    try:
        root = unarchive(blob)
        if isinstance(root, dict):
            said = root.get("transcriptionString")
            if isinstance(said, dict):
                said = said.get("NSString")
            if isinstance(said, str) and said.strip():
                return said.strip()
            root = root.get("segments")
        if isinstance(root, list):
            return " ".join(s["text"].strip() for s in root if isinstance(s, dict) and isinstance(s.get("text"), str) and s["text"].strip())
    except Exception:  # not a transcript this reader knows
        pass
    return ""


def transcripts(db, req):
    ids = [int(i) for i in req["ids"]][:200]
    return {
        "words": {
            str(pk): transcript_text(blob)
            for pk, blob in db.execute("SELECT Z_PK, ZTRANSCRIPT FROM ZSTOREDMESSAGE WHERE ZDATEDELETED IS NULL AND ZTRANSCRIPT IS NOT NULL AND Z_PK IN (%s)" % marks(len(ids)), ids)
        }
    }


def recording(db, req):
    """One voicemail's sound, for the Play button."""
    r = db.execute("SELECT ZRECORDUUID, ZFILETYPE FROM ZSTOREDMESSAGE WHERE ZDATEDELETED IS NULL AND Z_PK = ?", (int(req["id"]),)).fetchone()
    if not r or not isinstance(r[0], bytes) or len(r[0]) != 16 or r[1] not in ("amr", "m4a", "MOV"):
        raise Stop("missing")
    h = r[0].hex().upper()
    name = "-".join((h[:8], h[8:12], h[12:16], h[16:20], h[20:]))
    path = os.path.join(os.path.dirname(os.path.abspath(req["db"])), "Assets", name[:2], "%s.%s" % (name, r[1]))
    try:
        with open(path, "rb") as f:
            data = f.read(40_000_001)
    except FileNotFoundError:
        raise Stop("missing")
    except OSError:
        raise Stop("no_access")
    if len(data) > 40_000_000:
        raise Stop("missing", "too long")
    if r[1] != "m4a":
        # Browsers cannot play a phone company's recording, so macOS's own converter makes it one they can. The
        # copy lives in a private temporary folder for the moment it takes.
        with tempfile.TemporaryDirectory() as folder:
            copy = os.path.join(folder, "v.m4a")
            try:
                done = subprocess.run(["/usr/bin/afconvert", path, copy, "-f", "m4af", "-d", "aac"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
                if done.returncode == 0:
                    with open(copy, "rb") as f:
                        return {"type": "m4a", "data": base64.b64encode(f.read()).decode()}
            except (OSError, subprocess.TimeoutExpired):
                pass
    return {"type": r[1], "data": base64.b64encode(data).decode()}


# ---- Reporting spam ----------------------------------------------------------------------------------
# Messages and Phone have no command for it, so their own buttons are pressed on screen, one small step at a
# time, and every step looks before it presses. Answers:
#   reported        it was offered, pressed, and the thread or voicemail is really gone
#   known           Apple knows this sender, or Josh has written to them: only strangers are reported
#   gone            it is not in Messages or Voicemail any more
#   not_this_one    the window did not show that very sender, so nothing was pressed
#   changed         the window is not as it was when this was built: the switch goes off
#   not_allowed     macOS does not let this program press buttons
#   unproved        pressed, but it could not be shown that it worked

DELETE_MENU = "Delete Conversation\u2026"
REPORT_TEXT = ("Delete and Report Spam", "Delete and Report Junk")
REPORT_CALL_MENU = "Report Spam"
REPORT_CALL = ("Report Spam and Delete", "Delete and Report Spam")
PLAIN_BUTTONS = {"Delete", "Cancel"}


class Result(Exception):
    def __init__(self, state):
        super().__init__(state)
        self.state = state


def window(req, *args):
    said, failed = osascript(req["osascript"], "window.applescript", list(args), 20)
    if failed in ("not_allowed", "no_screen"):
        raise Result("not_allowed")
    if failed:
        raise Result("changed" if failed == "refused" else "unproved")
    return said.rstrip("\n")


def plain(s):
    """A window's words without the invisible marks macOS puts around a number."""
    return re.sub("[\u200e\u200f\u202a-\u202e\u2066-\u2069]", "", s).replace("\u00a0", " ").strip()


def who_in(title):
    t = plain(title)
    return None if "@" not in t and re.search(r"[^\d\s()+.\-]", t) else norm(t)


def look(req, app):
    """The window's title and, when it is asking something, the buttons it offers."""
    said = window(req, "state", app)
    if said == "nowindow":
        return None
    lines = [x.split("\t", 1) for x in said.split("\n")]
    if lines[0][0] != "title" or len(lines[0]) != 2:
        raise Result("changed")
    asking = any(x[0] == "asking" for x in lines)
    return {"title": lines[0][1], "asking": asking, "buttons": [plain(x[1]) for x in lines if x[0] == "button" and len(x) == 2]}


def until(seconds, seen):
    """Looks until `seen` answers something, or the time is up."""
    end = time.time() + seconds
    while True:
        got = seen()
        if got or time.time() >= end:
            return got
        time.sleep(min(0.5, max(0.05, seconds / 20)))


def step(said):
    if said == "missing":
        raise Result("changed")
    if said != "ok":
        raise Result("not_this_one")


def ask_and_report(req, app, title, menu, buttons, wait, still_there):
    """Chooses the menu item, and presses Apple's own report button, only if it is what the window offers."""
    step(window(req, "choose", app, title, menu))
    asking = until(wait, lambda: (lambda s: s if s and s["asking"] and s["buttons"] else None)(look(req, app)))
    if not asking:
        raise Result("changed")
    offered = [b for b in buttons if b in asking["buttons"]]
    others = set(asking["buttons"]) - set(buttons) - PLAIN_BUTTONS
    if len(offered) != 1 or others or asking["title"] != title:
        if "Cancel" in asking["buttons"]:
            window(req, "press", app, asking["title"], "Cancel")
        if asking["title"] != title:
            raise Result("not_this_one")
        raise Result("known" if not offered and not others and asking["buttons"] else "changed")
    step(window(req, "press", app, title, offered[0]))

    def over():
        s = look(req, app)
        return (s is None or not s["asking"]) and not still_there()

    if not until(wait, over):
        raise Result("unproved")


def text_thread(db, req):
    """The conversations with exactly this sender. Raises when they are not a stranger's."""
    ids = []
    for rowid, style, ident in db.execute("SELECT ROWID, style, chat_identifier FROM chat"):
        if norm(ident) == norm(req["handle"]) and norm(ident):
            if style == GROUP:
                raise Result("known")
            ids.append(rowid)
    ids = [i for i in ids if db.execute("SELECT 1 FROM chat_message_join WHERE chat_id = ? LIMIT 1", (i,)).fetchone()]
    if not ids:
        raise Result("gone")
    if db.execute("SELECT 1 FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id WHERE j.chat_id IN (%s) AND m.is_from_me = 1 LIMIT 1" % marks(len(ids)), ids).fetchone():
        raise Result("known")
    return ids


def report_text(req, wait):
    key = norm(req["handle"])
    if not key:
        raise Result("not_this_one")
    db = open_read_only(req["db"], MESSAGES_NEEDS)
    text_thread(db, req)
    db.close()

    def still_there():
        db = open_read_only(req["db"], MESSAGES_NEEDS)
        try:
            text_thread(db, req)
            return True
        except Result as r:
            return r.state != "gone"
        finally:
            db.close()

    address = "+1" + key[2:] if len(key) == 12 and key.startswith("p:") else key[2:]
    window(req, "open", "sms:" + address)
    seen = until(wait, lambda: (lambda s: s if s and who_in(s["title"]) == key else None)(look(req, "Messages")))
    if not seen:
        last = look(req, "Messages")
        raise Result("changed" if last is None or plain(last["title"]) in ("", "Messages") else "not_this_one")
    if seen["asking"]:
        raise Result("not_this_one")  # Messages is asking him something else
    ask_and_report(req, "Messages", seen["title"], DELETE_MENU, REPORT_TEXT, wait, still_there)


def voicemail_row(db, req):
    r = db.execute("SELECT ZFROM FROM ZSTOREDMESSAGE WHERE ZDATEDELETED IS NULL AND Z_PK = ?", (int(req["id"]),)).fetchone()
    if not r:
        raise Result("gone")
    key = norm(r[0])
    if not key:
        raise Result("not_this_one")
    same = [x for (x,) in db.execute("SELECT ZFROM FROM ZSTOREDMESSAGE WHERE ZDATEDELETED IS NULL") if norm(x) == key]
    if len(same) != 1:
        raise Result("not_this_one")  # two from the same number cannot be told apart in the window
    return key


def report_voicemail(req, wait):
    db = open_read_only(req["db"], VOICEMAIL_NEEDS)
    key = voicemail_row(db, req)
    db.close()

    def still_there():
        db = open_read_only(req["db"], VOICEMAIL_NEEDS)
        try:
            return bool(db.execute("SELECT 1 FROM ZSTOREDMESSAGE WHERE ZDATEDELETED IS NULL AND Z_PK = ?", (int(req["id"]),)).fetchone())
        finally:
            db.close()

    window(req, "open", "vmshow:")

    def rows():
        said = window(req, "rows", "Phone")
        return [] if said in ("", "nowindow") else said.split("\n")

    listed = until(wait, rows)
    if not listed:
        raise Result("changed")
    mine = [(n, r) for n, r in enumerate(listed, 1) if any(who_in(p) == key for p in r.split(" | "))]
    if len(mine) != 1:
        raise Result("not_this_one")
    step(window(req, "row", "Phone", str(mine[0][0]), mine[0][1]))
    seen = look(req, "Phone")
    if not seen or seen["asking"]:
        raise Result("not_this_one")
    ask_and_report(req, "Phone", seen["title"], REPORT_CALL_MENU, REPORT_CALL, wait, still_there)


def report(req):
    """Reports one stranger's text thread or one voicemail, and says only what it could prove."""
    wait = req.get("wait_ms", 10000) / 1000
    try:
        (report_voicemail if req.get("kind") == "voicemail" else report_text)(req, wait)
        return {"state": "reported"}
    except Result as r:
        return {"state": r.state}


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
    if "-25211" in said or "assistive access" in said:
        return None, "no_screen"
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
    for name, needs, path in (("messages", MESSAGES_NEEDS, req.get("db")), ("calls", CALLS_NEEDS, req.get("calls_db")), ("voicemail", VOICEMAIL_NEEDS, req.get("voicemail_db"))):
        if name not in req["look"]:
            continue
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
    if req.get("window"):
        said, failed = osascript(req["window"], "window.applescript", ["allowed"], 30)
        out["window"] = "ok" if (said or "").strip() == "true" else "not_allowed" if not failed or failed in ("not_allowed", "no_screen") else "failed"
    return out


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        req = json.load(sys.stdin)
        if command == "check":
            answer = check(req)
        elif command == "report":
            answer = report(req)
        elif command == "calls":
            answer = calls(open_read_only(req.get("db"), CALLS_NEEDS), req)
        elif command in ("voicemails", "transcripts", "recording"):
            run = {"voicemails": voicemails, "transcripts": transcripts, "recording": recording}[command]
            answer = run(open_read_only(req.get("db"), VOICEMAIL_NEEDS), req)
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
