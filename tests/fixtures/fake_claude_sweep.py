#!/usr/bin/python3
"""Stands in for the Claude command line in the sweep's tests. Never talks to Claude.

Usage: fake_claude_sweep.py FOLDER <the arguments Command Center gives>. It saves each prompt's data as
FOLDER/prompt-N.json and answers from FOLDER/answers.json:
  "conversations": {"words in a new message": {fields to change}}   the sweep's batch
  "travel": {"words in a travel email": [bookings]}                 the same batch, for Trips
  "text": "..."                                                     Draft reply and Prepare it
  "raw": anything                                                   exactly this reply instead
"""
import json, os, sys

folder, args = sys.argv[1], sys.argv[2:]
prompt = args[args.index("--print") + 1]
data = json.loads(prompt.split("\nDATA\n", 1)[1])
n = len([f for f in os.listdir(folder) if f.startswith("prompt-")]) + 1
with open(os.path.join(folder, "prompt-%d.json" % n), "w") as f:
    json.dump(data, f)
with open(os.path.join(folder, "answers.json")) as f:
    answers = json.load(f)

NOTHING = {
    "asks": "Nothing asked", "needs_reply": False, "sure": True, "spam": False, "lead": False, "payment": False,
    "extra_work": "none", "job": None, "promises": [], "times": [], "payments": [], "reply_kind": "other", "draft": "",
}
if "raw" in answers:
    reply = answers["raw"]
elif "conversations" in data:
    items = []
    for c in data["conversations"]:
        said = "\n".join(m["text"] for m in c["messages"] if m.get("new"))
        hit = next((v for k, v in answers.get("conversations", {}).items() if k in said), {})
        items.append({**NOTHING, **hit, "id": c["id"]})
    reply = {"items": items}
    if "travel" in data:
        reply["travel"] = [
            {"id": m["id"], "bookings": next((v for k, v in answers.get("travel", {}).items() if k in m["subject"] + "\n" + m["text"]), [])}
            for m in data["travel"]
        ]
else:
    reply = {"text": answers.get("text", "")}
usage = {"input_tokens": 1, "cache_creation_input_tokens": 1, "cache_read_input_tokens": 1, "output_tokens": 1}
print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "", "structured_output": reply, "usage": usage}))
