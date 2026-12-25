#!/usr/bin/python3
"""Writes the words on standard input as a voicemail transcript in Apple's archive format (tests only)."""
import plistlib
import sys

said = sys.stdin.read()
U = plistlib.UID
if sys.argv[1] == "string":
    objects = [
        "$null",
        {"$class": U(3), "transcriptionString": U(2), "confidence": 0.9},
        said,
        {"$classname": "VMVoicemailTranscript", "$classes": ["VMVoicemailTranscript", "NSObject"]},
    ]
else:
    pieces = said.split(" ")
    objects = ["$null", {"$class": U(1 + 1), "NS.objects": []}, {"$classname": "NSArray", "$classes": ["NSArray", "NSObject"]}]
    for p in pieces:
        objects.append(p)
        objects.append({"$class": U(2), "text": U(len(objects) - 1), "confidence": 0.8})
        objects[1]["NS.objects"].append(U(len(objects) - 1))
archive = {"$version": 100000, "$archiver": "NSKeyedArchiver", "$top": {"root": U(1)}, "$objects": objects}
sys.stdout.buffer.write(plistlib.dumps(archive, fmt=plistlib.FMT_BINARY))
