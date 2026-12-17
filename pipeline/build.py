"""Tale: finds public-domain fiction up to 300 pages, cuts what wouldn't be a pleasure to read, and puts the rest in
the deck with a summary. Nothing is ranked or recommended: the filter only cuts.

  1. find      one story from each library in turn, newest first (libraries.py)
  2. measure   length, reading ease, rare words: plain counting, no AI (checks.py)
  3. judge     the AI gets the title, author and an excerpt, judges from what it knows of the book (or the
               excerpt), and passes it when its five scores average 6 and pleasure is 7 (judge.py):
               30 books a day, or up to 40 when fewer than 2 have passed
  4. shelf     what passes goes in, with its summary and word hints

Run:   python pipeline/build.py              judge what's left of today's reviews
       python pipeline/build.py --recheck    after the bar changes: read again the books the AI cut whose scores
                                             now pass, to write their summaries and hints
       python pipeline/build.py --dry 40     steps 1-2 only, for 40 stories: no key needed, nothing saved
Keys:  GEMINI_API_KEY (and/or GROQ_API_KEY), in the environment or in .env

Writes site/shelf.json (the deck), site/stories/<id>.json (each story's text and hints) and library/seen.json (every
story looked at, and why it was cut, so nothing is looked at twice and the filter can be checked).
"""
import argparse
import datetime as dt
import hashlib
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_env = ROOT / ".env"
if _env.exists():
    for _l in _env.read_text("utf-8-sig").splitlines():
        if "=" in _l and not _l.lstrip().startswith("#"):
            _k, _v = _l.split("=", 1)
            if _v.strip():
                os.environ.setdefault(_k.strip(), _v.strip().strip("\"'"))

import llm  # noqa: E402
from checks import measure, verdict  # noqa: E402
from judge import average, judge, shortfalls  # noqa: E402
from libraries import LANES, gutenberg_book  # noqa: E402
from standard_ebooks import to_sections  # noqa: E402

SEEN = ROOT / "library" / "seen.json"
SHELF = ROOT / "site" / "shelf.json"
STORIES = ROOT / "site" / "stories"
WPM = 240                               # silent reading speed for fiction
AUDIT_DAYS = 7                          # once a week, one story the AI cut goes in the deck, marked, so you can check it
PER_DAY = 30                            # books the AI reviews in a day, across all runs (was 10)
MIN_PASS, CEILING = 2, 40               # ...but it keeps going, up to CEILING, until MIN_PASS books have passed
LOOK_LIMIT = 400                        # stories measured in one run at most (each is a download)


def load(path, default):
    """A missing file is a fresh start; a damaged one stops the run rather than being overwritten."""
    return json.loads(path.read_text("utf-8")) if path.exists() else default


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", "utf-8", newline="\n")
    tmp.replace(path)


def story_id(key):
    return hashlib.sha1(key.encode()).hexdigest()[:12]


def tidy_title(t):
    t = re.sub(r"\s+", " ", t).strip()
    return re.sub(r"[A-Z][A-Z’']*", lambda m: m.group(0).capitalize(), t) if t.isupper() and len(t) > 4 else t


def collect(seen):
    """Every library in turn, one story each, for as long as the caller keeps asking."""
    def fresh(key):
        return story_id(key) not in seen["stories"]

    def skip(key, why):
        seen["stories"][story_id(key)] = {"key": key, "cut": "find", "why": why}
    running = {name: make(fresh, skip) for name, make in dict(LANES).items()}   # a library listed twice is one list
    names = [n for n, _ in LANES]
    k = seen["turn"] % len(names)                                # carry on round the circle from the last run
    names = names[k:] + names[:k]
    while running:
        for name in names:
            if name not in running:
                continue
            try:
                s = next(running[name])
            except StopIteration:
                del running[name]
                continue
            except Exception as e:                               # one library being down never stops the others
                print(f"  {name}: {str(e)[:140]}", flush=True)
                del running[name]
                continue
            seen["turn"] += 1
            yield s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry", type=int, metavar="N", help="find and measure N stories, no AI, nothing saved")
    ap.add_argument("--recheck", action="store_true", help="read again cut books whose scores pass the current bar")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    seen = load(SEEN, {"turn": 0, "stories": {}})
    shelf = load(SHELF, {"stories": []})
    if not a.dry:
        llm.pool()                                               # stop now if no key works
    plain = lambda t: re.sub(r"\W", "", t.lower())
    titles = {plain(s["title"]) for s in shelf["stories"]}
    today = dt.date.today().isoformat()
    audit_due = shelf.get("audited", "") <= (dt.date.today() - dt.timedelta(days=AUDIT_DAYS)).isoformat()
    looked = judged = passed = misses = 0
    todays = [r for r in seen["stories"].values() if r.get("date") == today and r.get("cut") in ("", "judge")]
    reviewed, passed_today = len(todays), sum(1 for r in todays if r["cut"] == "")

    def more():
        return reviewed + judged < PER_DAY or (passed_today + passed < MIN_PASS and reviewed + judged < CEILING)
    if not a.dry and not a.recheck and not more():
        print(f"today's reviews are done ({reviewed} reviewed, {passed_today} passed)")
        return
    if a.recheck:                                                # books whose stored scores now clear the bar
        again = [(sid, r) for sid, r in seen["stories"].items() if r.get("cut") == "judge" and r.get("scores")
                 and not shortfalls(r["scores"]) and r["key"].startswith("gutenberg/")]
        print(f"{len(again)} cut books now clear the bar on their old scores; reading them again")
        stories = ({**r, **gutenberg_book(r["key"])} for _, r in again)
    else:
        stories = collect(seen)
    for s in stories:
        sid, title = story_id(s["key"]), tidy_title(s["title"])
        text = "\n\n".join(b.lstrip("> ") for b in s["blocks"] if not b.startswith("## ")).replace("*", "")
        m = measure(text)
        rec = {"key": s["key"], "title": title, "author": s["author"], "source": s["source"], "url": s["url"], "date": today, **m}
        looked += 1
        why = "the same title came from another library" if plain(title) in titles and not a.recheck else verdict(m)
        if a.dry:
            print(f"  {'cut: ' + why if why else 'to the judge'}  | {m['words']:6} words, ease {m['ease']:5.1f}, "
                  f"rare {m['rare']:.1%} | {s['source']}: {title}")
            if looked >= a.dry:
                return
            continue
        if why:
            seen["stories"][sid] = {**rec, "cut": "checks", "why": why}
        else:
            try:
                v = judge(text, title, s["author"])
            except (RuntimeError, ValueError) as e:
                if all(x in llm._dead for x in llm.pool()["light"]):
                    print("stopping: the key has no quota left today, or was rejected", llm.problems)
                    break
                print(f"  not judged: {title}: {str(e)[:140]}")
                misses += 1
                if misses >= 5:
                    print("stopping: five stories in a row couldn't be judged")
                    break
                continue                                          # not recorded: it's tried again next run
            misses = 0
            judged += 1
            seen["stories"][sid] = {**rec, "cut": "" if v["pass"] else "judge", "why": v["why"], "scores": v.get("scores"),
                                    "known": v.get("known"), "genre": v.get("genre", ""), "notes": v["notes"], "summary": v.get("summary", "")}
            print(f"  {'PASS' if v['pass'] else 'cut '}  {v['why']:40.40} | {s['source']}: {title}", flush=True)
            audit = not v["pass"] and audit_due and v.get("summary")
            if v["pass"] or audit:
                titles.add(plain(title))
                write(STORIES / f"{sid}.json", {"sections": to_sections(s["blocks"]), "glossary": v["hints"]})
                card = {"id": sid, "title": title, "summary": v["summary"], "minutes": max(1, round(m["words"] / WPM)),
                        "pages": max(1, round(m["words"] / 300)), "genre": v.get("genre", ""), "added": today}
                if v["pass"]:
                    card["score"] = average(v["scores"])          # the deck shows the highest rated first
                if audit:                                         # shown once, marked as cut, so you can check the filter
                    card["cut"] = v["why"]
                    shelf["audited"], audit_due = today, False
                shelf["stories"] = [c for c in shelf["stories"] if c["id"] != sid]
                shelf["stories"].insert(0, card)
                passed += bool(v["pass"])
            write(SHELF, shelf)
        write(SEEN, seen)                                         # saved as we go: a stopped run loses nothing
        if not a.recheck and (not more() or looked >= LOOK_LIMIT):
            break
    write(SEEN, seen)
    print(f"looked at {looked}, judged {judged}, {passed} passed; {len(shelf['stories'])} in the deck")


if __name__ == "__main__":
    main()
