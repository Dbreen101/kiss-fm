#!/usr/bin/env python3
"""Add newly uploaded 1980s Kiss FM (WRKS 98.7, New York) tapes from the
Internet Archive to sets.json.

    python3 scripts/archive-kiss.py            # add them
    python3 scripts/archive-kiss.py --dry-run  # only show what would happen

Searches the Archive, reads the DJ and the date out of each title with the
same rules as mixcloud-kiss.py, and leaves out anything we already have (the
same item, the same DJ on the same day, or the same DJ and year at the same
length to within 90 seconds). It is deliberately strict: a tape is only
taken when its title says WRKS or 98.7, gives a year from 1980 to 1989, and
the item holds one sound file of ten minutes or more. Nothing is downloaded.
Uses only the Python standard library.
"""
import importlib.util
import json
import re
import sys
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SETS = ROOT / "sets.json"

spec = importlib.util.spec_from_file_location("mixcloud_kiss", ROOT / "scripts" / "mixcloud-kiss.py")
rules = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rules)

QUERY = '(title:(wrks) OR title:("98.7 kiss") OR title:("kiss fm" AND "98.7") OR title:("kiss fm" AND mastermix)) ' \
        'AND mediatype:(audio OR movies)'


def seconds(text):
    if not text:
        return 0
    if ":" in str(text):
        total = 0
        for part in str(text).split(":"):
            total = total * 60 + float(part)
        return int(total)
    try:
        return int(float(text))
    except ValueError:
        return 0


def main():
    dry = "--dry-run" in sys.argv
    data = json.loads(SETS.read_text())
    held_items = {s["embedId"] for s in data["sets"] if s["source"] == "archive"}
    held = {}
    for s in data["sets"]:
        if s["frequency"] != 98.7:
            continue
        key = (s["source"], s["embedId"])
        h = held.setdefault(key, [s["dj"], s["year"], s["month"], s["day"], 0])
        h[4] += s.get("length") or 0
    held = list(held.values())

    def already(dj, y, m, d, length):
        for hdj, hy, hm, hd, hlen in held:
            if hy != y:
                continue
            same_dj = bool(dj) and bool(hdj) and (dj in hdj or hdj in dj)
            if d and hd and (m, d) == (hm, hd) and (same_dj or not dj or not hdj):
                return True
            if (same_dj or not dj) and length and hlen and abs(length - hlen) <= 90:
                return True
        return False

    found = rules.get("https://archive.org/advancedsearch.php?" + urllib.parse.urlencode(
        {"q": QUERY, "fl[]": ["identifier", "title"], "rows": 1000, "output": "json"}, doseq=True))
    docs = found["response"]["docs"]
    ids = {s["id"] for s in data["sets"]}
    added = dupes = dropped = 0
    for doc in docs:
        item, name = doc["identifier"], str(doc.get("title", ""))
        if item in held_items:
            continue
        if not re.search(r"(?<!\d)98[.,]7|wrks", name, re.I) or rules.NOT_OURS.search(name):
            dropped += 1
            continue
        dj, show_day = rules.who(name)
        y, m, d = rules.when(name, show_day)
        if not y:
            dropped += 1
            continue
        try:
            files = rules.get(f"https://archive.org/metadata/{item}/files")["result"]
        except Exception as e:
            print("! item", item, e)
            continue
        time.sleep(0.5)
        sound = [f for f in files if re.search(r"\.mp3$", f["name"], re.I) and seconds(f.get("length")) >= 600]
        if not sound:
            sound = [f for f in files if re.search(r"\.mp4$", f["name"], re.I) and seconds(f.get("length")) >= 600]
        if len(sound) != 1:           # none, or a many-sided tape that needs a person to put in order
            dropped += 1
            if len(sound) > 1:
                print(f"  needs a look (several files): https://archive.org/details/{item}  {name}")
            continue
        length = seconds(sound[0].get("length"))
        if already(dj, y, m, d, length):
            dupes += 1
            continue
        held.append([dj, y, m, d, length])
        base = sid = f"wrks-{y}-{m or 0:02d}-{d or 0:02d}"
        n = 2
        while sid in ids:
            sid, n = f"{base}-{n}", n + 1
        ids.add(sid)
        data["sets"].append({
            "id": sid, "title": name.strip(), "station": "WRKS Kiss FM", "frequency": 98.7,
            "year": y, "month": m, "day": d, "dj": dj, "source": "archive",
            "url": f"https://archive.org/details/{item}", "embedId": item,
            "file": sound[0]["name"], "length": length,
        })
        added += 1
        print(f"  + {y} {dj or name}  https://archive.org/details/{item}")

    data["sets"].sort(key=lambda s: (s["year"], s["month"] or 0, s["day"] or 0, s["frequency"], s["title"]))
    if not dry and added:
        SETS.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    print(f"{len(docs)} Archive items looked at: {added} added, {dupes} already held, {dropped} not ours"
          f"{' (dry run)' if dry else ''}")


if __name__ == "__main__":
    main()
