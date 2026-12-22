#!/usr/bin/env python3
"""Add Mixcloud's 1980s Kiss FM (WRKS 98.7, New York) shows to sets.json.

    python3 scripts/mixcloud-kiss.py            # add them
    python3 scripts/mixcloud-kiss.py --dry-run  # only show what would happen

Searches Mixcloud, reads the DJ and the date out of each title, and leaves
out anything we already have. Two uploads count as the same tape when
  - they are the same DJ on the same day, or
  - the same DJ in the same month (when that's all either title says), or
  - the same DJ and year and the same length to within 90 seconds.
Mixes made "in the style of" the station, and anything from 1990 on, are
left out. Nothing is downloaded: Mixcloud shows only play on Mixcloud's
own player.
"""
import datetime
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SETS = ROOT / "sets.json"
UA = "fm-dial-import/1.0"

SEARCHES = ["kiss fm 98.7", "wrks kiss", "wrks 98.7", "98.7 kiss fm mastermix", "red alert kiss fm",
            "chuck chillout kiss", "kiss fm mastermix dance party", "shep pettibone kiss",
            "tony humphries kiss fm", "latin rascals kiss", "jazzy jay kiss fm", "98.7 kiss new york"] + \
           [f"98.7 kiss fm {y}" for y in range(1981, 1990)] + [f"wrks {y}" for y in range(1981, 1990)]
UPLOADERS = ["robertmazegosciminski", "rockingchair", "imperial_nation_berlin", "majestik-majic",
             "deepspace5", "thebarcodes", "RANDOMRAPRADIO", "djspinelli", "andrebudweth",
             "carissa-nichole-smith", "oldschool"]

IS_KISS = re.compile(r"kiss|wrks|(?<!\d)98[.,]7", re.I)
NOT_OURS = re.compile(r"\bvs\b|power ?99|tsr music|kiss fm 100|rampling|tribute|inspired|megamix by|mega mix|throw ?back mix|london|kiss ?100|"
                      r"\buk\b|wksb|poughkeepsie|kiss 108|kiss 92|kiis|kiss fm (uk|london|berlin|dublin|australia)|"
                      r"hot 97|wbls|wktu|92 ?ktu|podcast|episode|199\d|20[012]\d", re.I)

DJS = [(r"red ?alert", "Kool DJ Red Alert", 6), (r"chill ?out", "Chuck Chillout", 5),
       (r"latin rascals", "The Latin Rascals", None), (r"humphries", "Tony Humphries", None),
       (r"pettibone", "Shep Pettibone", None), (r"jazzy jay", "Jazzy Jay", None),
       (r"bambaa", "Afrika Bambaataa", None), (r"mickey garcia", "Mickey Garcia", None),
       (r"lenny dan", "Lenny Dancer", None), (r"bobby gailes", "Bobby Gailes", None),
       (r"chris welch", "Chris Welch", None), (r"yvonne", "Yvonne Mobley", None),
       (r"chuck leonard", "Chuck Leonard", None), (r"jerh?i young|jehri young|jerry young", "Jerhi Young", None),
       (r"fred buggs", "Fred Buggs", None), (r"jeff fox", "Jeff Fox", None),
       (r"carol ford", "Carol Ford", None), (r"funk ?master flex", "Funkmaster Flex", None),
       (r"jellybean", "John \"Jellybean\" Benitez", None), (r"richie rich", "Richie Rich", None),
       (r"greg stewart", "Greg Stewart", None), (r"barry mayo", "Barry Mayo", None), (r"sergio", "Sergio Dean", None)]
MONTHS = {m: i + 1 for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}
MONTH = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|ocotber|nov(?:ember)?|dec(?:ember)?)"


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.load(r)


def who(title):
    found = [(name, day) for pattern, name, day in DJS if re.search(pattern, title, re.I)]
    if not found:
        return "", None
    return found[0][0], found[0][1]


def valid(y, m, d):
    try:
        datetime.date(y, m, d)
        return 1980 <= y <= 1989
    except ValueError:
        return False


def when(title, show_day):
    """(year, month, day) from a Mixcloud title; parts may be None."""
    t = title.lower().replace("ocotber", "october")
    m = re.search(r"(?<!\d)(198\d)[-./](\d{1,2})[-./](\d{1,2})(?!\d)", t)
    if m and valid(int(m[1]), int(m[2]), int(m[3])):
        return int(m[1]), int(m[2]), int(m[3])
    m = re.search(r"(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[. ]+" + MONTH + r"[a-z]*[., ]+(198\d)", t)
    if m:
        return int(m[3]), MONTHS[m[2][:3]], int(m[1])
    m = re.search(MONTH + r"[a-z]*[. ]+(\d{1,2})(?:st|nd|rd|th)?[, ]+(198\d)", t)
    if m:
        return int(m[3]), MONTHS[m[1][:3]], int(m[2])
    # 9-25-86, 27:9 85, [15,6,1985], 6.9.1989 — which number is the day?
    m = re.search(r"(?<!\d)(\d{1,2})[-./:, ]+(\d{1,2})[-./:, ]+((?:19)?8\d)(?!\d)", t)
    if m:
        a, b, y = int(m[1]), int(m[2]), int(m[3]) % 100 + 1900
        options = [(y, a, b), (y, b, a)]  # month first, then day first
        options = [o for o in options if valid(*o)]
        if show_day is not None:  # a Saturday show went out on a Saturday
            fits = [o for o in options if datetime.date(*o).isoweekday() % 7 == show_day]
            if fits:
                return fits[0]
        if options:
            return options[0]
    m = re.search(MONTH + r"[a-z]*[., ]+(198\d)", t)
    if m:
        return int(m[2]), MONTHS[m[1][:3]], None
    m = re.search(r"(?<!\d)(198\d)(?!\d)", t)
    if m:
        return int(m[1]), None, None
    m = re.match(r"\s*(8\d)\s*-", t)  # "84 - latin rascals - ..."
    if m:
        return 1900 + int(m[1]), None, None
    return None, None, None


def main():
    dry = "--dry-run" in sys.argv
    data = json.loads(SETS.read_text())
    found = {}
    for q in SEARCHES:
        try:
            page = get("https://api.mixcloud.com/search/?" +
                       urllib.parse.urlencode({"q": q, "type": "cloudcast", "limit": 100}))
            for c in page.get("data", []):
                found[c["key"]] = c
        except Exception as e:
            print("! search", q, e)
        time.sleep(0.6)
    for user in UPLOADERS:
        url = f"https://api.mixcloud.com/{user}/cloudcasts/?limit=100"
        pages = 0
        while url and pages < 8:
            try:
                page = get(url)
            except Exception as e:
                print("! uploader", user, e)
                break
            for c in page.get("data", []):
                found[c["key"]] = c
            url = page.get("paging", {}).get("next")
            pages += 1
            time.sleep(0.6)

    # What we already hold, as (dj, year, month, day, minutes).
    held = []
    lengths = {}
    for s in data["sets"]:
        if s["frequency"] != 98.7:
            continue
        key = (s["source"], s["embedId"])
        lengths[key] = lengths.get(key, 0) + (s.get("length") or 0)
    seen = set()
    for s in data["sets"]:
        key = (s["source"], s["embedId"])
        if s["frequency"] == 98.7 and key not in seen:
            seen.add(key)
            held.append((s["dj"], s["year"], s["month"], s["day"], lengths[key]))
    have_keys = {s["embedId"] for s in data["sets"] if s["source"] == "mixcloud"}

    def already(dj, y, m, d, length):
        for hdj, hy, hm, hd, hlen in held:
            if hy != y:
                continue
            same_dj = bool(dj) and bool(hdj) and (dj in hdj or hdj in dj)
            if d and hd and (m, d) == (hm, hd) and (same_dj or not dj or not hdj):
                return True
            if same_dj and m and hm == m and not (d and hd):
                return True
            if (same_dj or not dj) and length and hlen and abs(length - hlen) <= 90:
                return True
        return False

    added = dupes = dropped = 0
    ids = {s["id"] for s in data["sets"]}
    # Dated, longer uploads first, so they are the ones kept.
    for c in sorted(found.values(), key=lambda c: -(c.get("audio_length") or 0)):
        name = c["name"]
        if c["key"] in have_keys or not IS_KISS.search(name) or NOT_OURS.search(name):
            dropped += 1
            continue
        dj, show_day = who(name)
        y, m, d = when(name, show_day)
        length = c.get("audio_length") or 0
        if not dj and not re.search(r"(?<!\d)98[.,]7|wrks", name, re.I):
            dropped += 1          # "Kiss FM" alone could be any of a dozen stations
            continue
        if not y or length < 600:
            dropped += 1
            continue
        if already(dj, y, m, d, length):
            dupes += 1
            continue
        held.append((dj, y, m, d, length))
        base = sid = re.sub(r"[^a-z0-9]+", "-", f"wrks-mc-{y}-{m or 0:02d}-{d or 0:02d}").strip("-")
        n = 2
        while sid in ids:
            sid, n = f"{base}-{n}", n + 1
        ids.add(sid)
        data["sets"].append({
            "id": sid, "title": name.strip(), "station": "WRKS Kiss FM", "frequency": 98.7,
            "year": y, "month": m, "day": d, "dj": dj, "source": "mixcloud",
            "url": c["url"], "embedId": c["key"], "length": length,
        })
        added += 1

    data["sets"].sort(key=lambda s: (s["year"], s["month"] or 0, s["day"] or 0, s["frequency"], s["title"]))
    if not dry and added:
        SETS.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    print(f"{len(found)} uploads looked at: {added} added, {dupes} already held, {dropped} not ours"
          f"{' (dry run)' if dry else ''}")


if __name__ == "__main__":
    main()
