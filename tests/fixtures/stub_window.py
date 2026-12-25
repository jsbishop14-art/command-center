"""Stands in for the Messages and Phone windows in tests (CC19). No real app is ever opened.

It keeps what the window shows in window.json beside the invented databases. A test writes that file to act
out a macOS change or a failure:

    known      numbers the window offers no report for
    buttons    what the question offers instead of Apple's own words
    menu       the names in the menus instead of Apple's own
    title      what the window is called instead of the number
    say        an error to answer with ("assistive" or "automation")
    stuck      the question stays on screen after the press
    kept       the thread or voicemail stays in the database
    rows       the voicemail list instead of the real one
"""
import json
import os
import re
import sqlite3
import sys

MENU = {"Messages": "Delete Conversation\u2026", "Phone": "Report Spam"}
REPORT = {"Messages": "Delete and Report Spam", "Phone": "Report Spam and Delete"}


def shown(number):
    d = re.sub(r"\D", "", number)[-10:]
    return "\u202a+1 (%s) %s-%s\u202c" % (d[:3], d[3:6], d[6:])


def run(folder, args):
    path = os.path.join(folder, "window.json")
    w = json.load(open(path)) if os.path.exists(path) else {}
    said = act(folder, w, args)
    with open(path, "w") as f:
        json.dump(w, f)
    print(said)


def act(folder, w, args):
    what, rest = args[0], args[1:]
    if w.get("say") == "assistive":
        sys.exit("execution error: System Events got an error: osascript is not allowed assistive access. (-25211)")
    if w.get("say") == "automation":
        sys.exit("execution error: Not authorized to send Apple events to System Events. (-1743)")
    if what == "allowed":
        return "false" if w.get("noaccess") else "true"
    if what == "open":
        w["open"], w["asking"] = rest[0], False
        w["app"] = "Phone" if rest[0] == "vmshow:" else "Messages"
        w.pop("chosen", None)
        return "ok"
    app = rest[0]
    if app != w.get("app"):
        return "nowindow"
    title = w.get("title") or ("Voicemail" if app == "Phone" else shown(w["open"]))
    voicemail = sqlite3.connect(os.environ["CC_VOICEMAIL_DB"], timeout=10) if app == "Phone" else None
    listed = [(pk, "%s | mobile | yesterday | " % shown(who)) for pk, who in voicemail.execute("SELECT Z_PK, ZFROM FROM ZSTOREDMESSAGE WHERE ZDATEDELETED IS NULL ORDER BY Z_PK DESC")] if voicemail else []
    if what == "state":
        out = ["title\t" + title]
        if w.get("asking"):
            known = [re.sub(r"\D", "", k)[-10:] for k in w.get("known", [])]
            who = w["open"] if app == "Messages" else voicemail.execute("SELECT ZFROM FROM ZSTOREDMESSAGE WHERE Z_PK = ?", (w["chosen"],)).fetchone()[0]
            plain = re.sub(r"\D", "", who)[-10:] in known
            out += ["asking"] + ["button\t" + b for b in w.get("buttons", ["Delete", "Cancel"] if plain else [REPORT[app], "Delete", "Cancel"])]
        return "\n".join(out)
    if what == "rows":
        return "\n".join(w.get("rows", [r for _, r in listed]))
    if what == "row":
        n = int(rest[1])
        if n > len(listed) or listed[n - 1][1] != rest[2]:
            return "moved"
        w["chosen"] = listed[n - 1][0]
        return "ok"
    if rest[1] != title:
        return "moved"
    if what == "choose":
        if rest[2] not in w.get("menu", [MENU[app]]):
            return "missing"
        w["asking"] = True
        return "ok"
    if what == "press":
        if not w.get("asking"):
            return "missing"
        w.setdefault("pressed", []).append([w["open"], rest[2]])
        if rest[2] == "Cancel":
            w["asking"] = False
            return "ok"
        if not w.get("stuck"):
            w["asking"] = False
        if not w.get("kept"):
            if app == "Phone":
                voicemail.execute("UPDATE ZSTOREDMESSAGE SET ZDATEDELETED = 1 WHERE Z_PK = ?", (w["chosen"],))
                voicemail.commit()
            else:
                ten = re.sub(r"\D", "", w["open"])[-10:]
                db = sqlite3.connect(os.environ["CC_MESSAGES_DB"], timeout=10)
                db.execute("DELETE FROM chat_message_join WHERE chat_id IN (SELECT ROWID FROM chat WHERE style = 45 AND chat_identifier LIKE ?)", ("%" + ten,))
                db.commit()
        return "ok"
    sys.exit("execution error: not a thing it does (9002)")
