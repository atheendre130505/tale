"""Tale: builds a hand-picked list of books (lists/<name>.json) into the site. Nothing is filtered or rated.

Run:   python pipeline/build.py tolstoy      builds what's missing; run it again if Gemini stopped part-way
Keys:  GEMINI_API_KEY (and/or GROQ_API_KEY), in the environment or in .env, for the Word Wise meanings only

Writes site/shelf.json (the list, in reading order) and site/stories/<id>.json (each book's text and meanings).
"""
import hashlib
import json
import os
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

from sources import gutenberg, standard_ebooks  # noqa: E402
from standard_ebooks import to_sections, words  # noqa: E402
from wordwise import CHUNK, define  # noqa: E402

SHELF = ROOT / "site" / "shelf.json"
STORIES = ROOT / "site" / "stories"
WPM = 240                               # silent reading speed for fiction


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", "utf-8", newline="\n")
    tmp.replace(path)


def chunks(sections):
    """The book's text in stretches of about CHUNK words."""
    cur, n = [], 0
    for s in sections:
        cur.append("\n".join(p for p in s.split("\n\n") if not p.startswith("## ")).replace("*", ""))
        n += words(s)
        if n >= CHUNK:
            yield "\n".join(cur)
            cur, n = [], 0
    if cur:
        yield "\n".join(cur)


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    name = sys.argv[1] if len(sys.argv) > 1 else "tolstoy"
    lst = json.loads((ROOT / "lists" / f"{name}.json").read_text("utf-8"))
    cards, todo = [], []
    for b in lst["books"]:                                       # every text first, so the list is readable at once
        key = f"se/{b['se']}" if "se" in b else f"gutenberg/{b['gutenberg']}"
        sid = hashlib.sha1(key.encode()).hexdigest()[:12]
        path = STORIES / f"{sid}.json"
        if path.exists():
            d = json.loads(path.read_text("utf-8"))
        else:
            blocks = standard_ebooks(b["se"]) if "se" in b else gutenberg(b["gutenberg"], b.get("drop", 0), b.get("first", ""))
            d = {"sections": to_sections(blocks), "glossary": [], "defined": 0}
            write(path, d)
        n = sum(words(s) for s in d["sections"])
        cards.append({"id": sid, "title": b["title"], "year": b["year"], "minutes": max(1, round(n / WPM)), "pages": max(1, round(n / 300))})
        todo.append((b["title"], path, d))
        print(f"{n:7} words  {b['title']}", flush=True)
    write(SHELF, {"name": lst["name"], "stories": cards})
    keep = {c["id"] for c in cards}
    for f in STORIES.glob("*.json"):
        if f.stem not in keep:
            f.unlink()
    for title, path, d in todo:
        parts = list(chunks(d["sections"]))
        while d["defined"] < len(parts):                         # saved after each stretch: a stopped run loses nothing
            try:
                new = define(parts[d["defined"]], title, lst["name"], {g["word"] for g in d["glossary"]})
            except (RuntimeError, ValueError) as e:
                sys.exit(f"stopped at {title}, part {d['defined'] + 1} of {len(parts)}: {str(e)[:160]}")
            d["glossary"] += new
            d["defined"] += 1
            write(path, d)
        print(f"{len(d['glossary']):5} meanings  {title}", flush=True)


if __name__ == "__main__":
    main()
