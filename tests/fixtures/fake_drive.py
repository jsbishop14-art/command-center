#!/usr/bin/env python3
"""A stand-in for the Mac's maps helper (scripts/drive/drive.swift). It asks nobody. It answers 20 minutes,
or what CC_DRIVE_FIXTURE/answers.json says for the first key found in "from > to", and writes down each call."""
import json
import os
import sys
import time

ask = json.loads(sys.stdin.readline())
trip = f"{ask['from']} > {ask['to']}"
folder = os.environ.get("CC_DRIVE_FIXTURE")
answer = {"ok": True, "minutes": 20}
if folder:
    with open(os.path.join(folder, "calls.jsonl"), "a", encoding="utf8") as f:
        f.write(json.dumps(ask) + "\n")
    path = os.path.join(folder, "answers.json")
    if os.path.exists(path):
        with open(path, encoding="utf8") as f:
            answer = next((a for key, a in json.load(f).items() if key in trip), answer)
if answer.get("sleep"):
    time.sleep(answer["sleep"])
print(answer["raw"] if "raw" in answer else json.dumps({**answer, "depart": ask["depart"]}))
