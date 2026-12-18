"""Tale: 30 random public-domain novels and stories a day, up to 300 pages, each with a summary. Nothing is rated.

  1. find      English fiction from Project Gutenberg's catalogue, in a random order that changes every day
  2. measure   length, reading ease, rare words: plain counting, no AI (checks.py); strict limits to start
  3. describe  a summary from Open Library, or written by Gemini when there is none; genre and word hints from
               Gemini; any summary that gives things away is rewritten, or the book left out (describe.py)
  4. shelf     the day's 30 replace yesterday's in Discover

Run:   python pipeline/build.py              today's 30 (does nothing if they're already there)
       python pipeline/build.py --dry 40     steps 1-2 only, for 40 books: no key needed, nothing saved
Keys:  GEMINI_API_KEY (and/or GROQ_API_KEY), in the environment or in .env

Writes site/shelf.json (Discover), site/stories/<id>.json (each book's text and hints) and library/seen.json (every
book looked at). A book shown before can come back after AGAIN_DAYS; one left out never does, nor another edition of
a book already looked at (same title and author under another number). Books you read or discard are recorded in your
browser, which never shows or downloads them again; that's why 40 are prepared for a Discover of 30. A book's text stays KEEP_DAYS after it leaves Discover; books you added
to your library are also kept in your browser, so they stay readable after that.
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
from describe import describe  # noqa: E402
from libraries import gutenberg  # noqa: E402
from standard_ebooks import to_sections  # noqa: E402

SEEN = ROOT / "library" / "seen.json"
SHELF = ROOT / "site" / "shelf.json"
STORIES = ROOT / "site" / "stories"
WPM = 240                               # silent reading speed for fiction
PER_DAY = 40                            # books prepared a day: Discover shows the first 30 you haven't read or discarded
AGAIN_DAYS = 30                         # a book shown before may come back after this long
LOOK_LIMIT = 300                        # books downloaded in one run at most
KEEP_DAYS = 14
NOT_FICTION = re.compile(r"histor|biograph|memoir|essay|poe|non-?fiction|travel|sermon|reference|textbook|drama|play", re.I)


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


def prune(shelf, seen, today):
    """Drop the text of books that left Discover more than KEEP_DAYS ago."""
    keep = {c["id"] for c in shelf["stories"]}
    cutoff = (dt.date.fromisoformat(today) - dt.timedelta(days=KEEP_DAYS)).isoformat()
    for f in STORIES.glob("*.json"):
        r = seen["stories"].get(f.stem, {})
        if f.stem not in keep and r.get("shown", r.get("date", "")) < cutoff:
            f.unlink()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry", type=int, metavar="N", help="find and measure N books, no AI, nothing saved")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    seen = load(SEEN, {"stories": {}})
    shelf = load(SHELF, {"stories": []})
    today = dt.date.today().isoformat()
    if not a.dry:
        llm.pool()                                               # stop now if no key works
    todays = [c for c in shelf["stories"] if shelf.get("date") == today]   # a stopped run carries on
    if not a.dry:                                                # limits changed since: today's books are checked again
        for c in list(todays):
            r = seen["stories"].get(c["id"], {})
            why = verdict(r) if "ease" in r else None
            if why:
                todays.remove(c)
                r.update(cut="checks", why=why)
                (STORIES / f"{c['id']}.json").unlink(missing_ok=True)
                print(f"  out now: {why}: {c['title']}")
            else:
                c.update(ease=r.get("ease"), rare=r.get("rare"))
        if len(todays) >= PER_DAY:
            write(SHELF, {"date": today, "stories": todays})
            write(SEEN, seen)
            print("today's books are already in Discover")
            return
    looked = misses = 0
    plain = lambda t: re.sub(r"\W", "", (t or "").lower())
    known = {(plain(r.get("title")), plain(r.get("author"))) for r in seen["stories"].values() if r.get("title")}

    again = (dt.date.fromisoformat(today) - dt.timedelta(days=AGAIN_DAYS)).isoformat()
    in_shelf = {c["id"] for c in todays}

    def fresh(key, title="", author=""):
        """New, or shown over a month ago. Read and discarded books are known only to your browser, which skips them
        (and never downloads them); left-out books (too long, dense, no clean summary) never come back."""
        r = seen["stories"].get(story_id(key))
        if r:
            return r.get("cut") == "" and r.get("shown", r.get("date", "")) < again and story_id(key) not in in_shelf
        return (plain(tidy_title(title)), plain(author)) not in known

    def skip(key, why):
        seen["stories"][story_id(key)] = {"key": key, "cut": "find", "why": why, "date": today}
    for s in gutenberg(fresh, skip, seed=today):
        if len(todays) >= PER_DAY or looked >= LOOK_LIMIT:
            break
        sid, title = story_id(s["key"]), tidy_title(s["title"])
        text = "\n\n".join(b.lstrip("> ") for b in s["blocks"] if not b.startswith("## ")).replace("*", "")
        m = measure(text)
        rec = {"key": s["key"], "title": title, "author": s["author"], "source": s["source"], "url": s["url"], "date": today, **m}
        looked += 1
        why = verdict(m)
        if a.dry:
            print(f"  {'cut: ' + why if why else 'in'}  | {m['words']:6} words, ease {m['ease']:5.1f}, rare {m['rare']:.1%} | {title}")
            if looked >= a.dry:
                return
            continue
        if why:
            seen["stories"][sid] = {**rec, "cut": "checks", "why": why}
            write(SEEN, seen)
            continue
        try:
            d = describe(text, title, s["author"], s["key"].split("/")[1])
        except RuntimeError as e:                                 # no model answering
            print("stopping:", str(e)[:140], llm.problems)
            break
        if NOT_FICTION.search(d["genre"]) and not re.search(r"fiction|novel|stor", d["genre"], re.I):
            print(f"  left out (not fiction: {d['genre']}): {title}")
            seen["stories"][sid] = {**rec, "cut": "checks", "why": f"not fiction ({d['genre']})"}
            write(SEEN, seen)
            continue
        if not d["summary"]:
            misses += 1
            print(f"  left out (no summary without spoilers): {title}")
            seen["stories"][sid] = {**rec, "cut": "summary", "why": "no summary without spoilers"}
            if misses >= 8 and not todays:
                print("stopping: eight books in a row got no summary; is Gemini answering?")
                break
            write(SEEN, seen)
            continue
        misses = 0
        known.add((plain(title), plain(s["author"])))
        seen["stories"][sid] = {**rec, "cut": "", "shown": today, "summary": d["summary"], "summary_from": d["source"], "genre": d["genre"]}
        write(STORIES / f"{sid}.json", {"sections": to_sections(s["blocks"]), "glossary": d["hints"]})
        todays.append({"id": sid, "title": title, "summary": d["summary"], "genre": d["genre"],
                       "minutes": max(1, round(m["words"] / WPM)), "pages": max(1, round(m["words"] / 300)),
                       "ease": m["ease"], "rare": m["rare"], "added": today})
        print(f"  {len(todays):2}. {d['genre'] or '?':18.18} | {d['source']:12} | {title}", flush=True)
        if len(todays) == PER_DAY or len(todays) % 5 == 0:       # saved as we go: a stopped run loses little
            write(SHELF, {"date": today, "stories": todays})
            write(SEEN, seen)
    if not a.dry and todays:
        shelf = {"date": today, "stories": todays}
        write(SHELF, shelf)
        prune(shelf, seen, today)
    write(SEEN, seen)
    print(f"looked at {looked}; {len(todays)} books in Discover")


if __name__ == "__main__":
    main()
