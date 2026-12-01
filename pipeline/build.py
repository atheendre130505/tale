"""Builds today's issue of Tale: one or two stories a day.

  slot 1  a short story in today's genre, rotating through all eight (sci-fi, fantasy, mystery, horror, romance,
          adventure, humor, literary): a classic from Standard Ebooks on about 40% of days, otherwise one written fresh
  slot 2  the next instalment of the current serial (a public-domain novel or novella, ~1,800 words a day);
          each finished book is followed by one from the next genre

Each story gets word hints (a few plain words above the harder words) and the five metrics the app ranks by:
originality, clarity (simple to understand), depth (makes you think), hook, and the Goodreads average for classics.

Run:  python pipeline/build.py [--site site] [--force] [--only short|serial] [--date YYYY-MM-DD]
Keys: GEMINI_API_KEY and/or GROQ_API_KEY, in the environment or in .env
"""
import argparse
import datetime as dt
import html
import json
import math
import os
import random
import re
import sys
import time
from html.parser import HTMLParser
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

ROOT = Path(__file__).resolve().parent.parent
_env = ROOT / ".env"
if _env.exists():
    for _l in _env.read_text("utf-8").splitlines():
        if "=" in _l and not _l.lstrip().startswith("#"):
            _k, _v = _l.split("=", 1)
            if _v.strip():
                os.environ.setdefault(_k.strip(), _v.strip())

sys.path.insert(0, str(Path(__file__).parent))
import llm  # noqa: E402
from catalog import GENRES, ORIGINALS, SERIAL_MAX_WORDS, SERIALS, SHORT_WORDS, SHORTS  # noqa: E402

TZ = ZoneInfo(os.environ.get("TALE_TZ", "Asia/Kolkata"))
UA = {"User-Agent": "Mozilla/5.0 (compatible; tale-reader/0.1; personal reading app)"}
WPM = 240                       # silent reading speed for fiction
SECTION_WORDS = 300             # a section is what one tap of Continue reveals
PART_WORDS = 1800               # a serial instalment
CACHE = ROOT / ".cache"
STATE_FILE = ROOT / "library" / "state.json"
PREFS_FILE = ROOT / "library" / "preferences.json"


# ───────────────────────── Standard Ebooks ─────────────────────────

class SEParser(HTMLParser):
    """Standard Ebooks 'single page' XHTML -> sections, each with a title and its paragraphs."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack, self.secs = [], []
        self.buf = None            # paragraph being read
        self.title_buf = None      # heading text
        self.header = 0
        self.skip = 0              # footnote markers
        self.bq = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("section", "article"):
            sec = {"id": a.get("id", ""), "type": a.get("epub:type", ""), "title": [], "paras": [], "kids": []}
            if self.stack:
                self.stack[-1]["kids"].append(sec)
            self.stack.append(sec)
            self.secs.append(sec)
        elif tag in ("header", "hgroup"):
            self.header += 1
        elif tag in ("h1", "h2", "h3", "h4", "h5", "h6") and self.stack:
            self.title_buf = []
        elif tag == "p" and self.stack:
            self.buf = []
        elif tag == "blockquote":
            self.bq += 1
        elif tag == "a" and "noteref" in a.get("epub:type", ""):
            self.skip += 1
        elif tag in ("i", "em") and self.buf is not None:
            self.buf.append("*")
        elif tag in ("b", "strong") and self.buf is not None:
            self.buf.append("**")
        elif tag == "br" and self.buf is not None:
            self.buf.append(" ")

    def handle_endtag(self, tag):
        if tag in ("section", "article") and self.stack:
            self.stack.pop()
        elif tag in ("header", "hgroup"):
            self.header = max(0, self.header - 1)
        elif tag in ("h1", "h2", "h3", "h4", "h5", "h6") and self.title_buf is not None:
            t = _tidy("".join(self.title_buf))
            if t and self.stack:
                self.stack[-1]["title"].append(t)
            self.title_buf = None
        elif tag == "p" and self.buf is not None:
            t = _tidy("".join(self.buf))
            t = re.sub(r"\*\*\s*\*\*|\*\s+\*", " ", t)
            if t and self.stack:
                if self.header:
                    self.stack[-1]["title"].append(t)
                else:
                    self.stack[-1]["paras"].append(("> " if self.bq else "") + t)
            self.buf = None
        elif tag == "blockquote":
            self.bq = max(0, self.bq - 1)
        elif tag == "a" and self.skip:
            self.skip -= 1
        elif tag in ("i", "em") and self.buf is not None:
            self.buf.append("*")
        elif tag in ("b", "strong") and self.buf is not None:
            self.buf.append("**")

    def handle_data(self, data):
        if self.skip:
            return
        if self.title_buf is not None:
            self.title_buf.append(data)
        elif self.buf is not None:
            self.buf.append(data)


def _tidy(s):
    return re.sub(r"\s+", " ", s.replace("\xa0", " ")).strip()


def fetch(url, name):
    """Download with a local cache and a patient retry."""
    CACHE.mkdir(exist_ok=True)
    f = CACHE / name
    if f.exists() and f.stat().st_size > 1000:
        return f.read_text("utf-8")
    last = None
    for i in range(3):
        try:
            r = requests.get(url, headers=UA, timeout=90)
            if r.status_code == 200 and len(r.text) > 1000:
                f.write_text(r.text, "utf-8")
                return r.text
            last = f"{r.status_code}"
        except requests.RequestException as e:
            last = str(e)
        time.sleep(5 * (i + 1))
    raise RuntimeError(f"couldn't fetch {url}: {last}")


ROMAN = re.compile(r"^(?:[IVXLC]+|\d+)\.?$")


def _label(title_parts, word):
    """'I' -> 'Chapter I'; 'I' + 'The Machine' -> 'Chapter I · The Machine'; real titles stay as they are."""
    parts = [x for x in title_parts if x]
    if parts and ROMAN.match(parts[0]):
        return " · ".join([f"{word} {parts[0].rstrip('.')}"] + parts[1:])
    return " · ".join(parts)


def _leaves(node, word):
    own = [(_label(node["title"], word), node["paras"])] if node["paras"] and not node["kids"] else []
    if node["kids"]:
        own = [("", node["paras"])] if node["paras"] else []
        for k in node["kids"]:
            own += _leaves(k, word)
    return own


def se_sections(path, word="Chapter"):
    """Top-level body sections of a Standard Ebooks book: each with id, type, title and its chapters."""
    html_text = fetch(f"https://standardebooks.org/ebooks/{path}/text/single-page", path.replace("/", "_") + ".xhtml")
    p = SEParser()
    p.feed(html_text)
    out = []
    for s in p.secs:
        if "bodymatter" not in s["type"]:
            continue
        chapters = _leaves(s, word)
        if chapters:
            title = [x for x in s["title"] if x]
            out.append({"id": s["id"], "type": s["type"], "title": title, "chapters": chapters,
                        "words": sum(words(q) for _, ps in chapters for q in ps)})
    return out


def words(text):
    return len(re.findall(r"\S+", text))


def work_from(entry):
    """A work is a list of (chapter title, [paragraphs]). Serial entries may point at one story in a collection (path#id)."""
    path, _, only = entry["se"].partition("#")
    secs = se_sections(path)
    if only:
        secs = [s for s in secs if s["id"] == only]
        if not secs:
            raise RuntimeError(f"{only} not found in {path}")
    return [c for s in secs for c in s["chapters"]]


# ───────────────────────── cutting into instalments and sections ─────────────────────────

def take_part(work, ch, pi, target=PART_WORDS):
    """Blocks for one instalment starting at chapter ch, paragraph pi. Returns (blocks, next_ch, next_pi, finished)."""
    blocks, n = [], 0
    while ch < len(work):
        title, paras = work[ch]
        if pi == 0 and title:
            blocks.append("## " + title)
        while pi < len(paras):
            blocks.append(paras[pi])
            n += words(paras[pi])
            pi += 1
            if n >= target * 1.45 and pi < len(paras):            # long chapter: stop at a paragraph boundary
                return blocks, ch, pi, False
        ch, pi = ch + 1, 0
        remaining = sum(words(p) for _, ps in work[ch:] for p in ps)
        if n >= target * 0.65 and remaining > target * 0.35:      # chapter done and enough read: stop here
            return blocks, ch, pi, ch >= len(work)
    return blocks, ch, pi, True


def to_sections(blocks, size=SECTION_WORDS):
    """Group paragraphs into sections of roughly `size` words; a chapter heading always starts a new section."""
    secs, cur, n = [], [], 0
    for b in blocks:
        if b.startswith("## ") and cur:
            secs.append("\n\n".join(cur)); cur, n = [], 0
        cur.append(b)
        n += words(b)
        if n >= size and not b.startswith("## "):
            secs.append("\n\n".join(cur)); cur, n = [], 0
    if cur:
        if secs and n < size * 0.35 and not cur[0].startswith("## "):
            secs[-1] += "\n\n" + "\n\n".join(cur)
        else:
            secs.append("\n\n".join(cur))
    return secs


# ───────────────────────── reading ease, word hints and the five metrics ─────────────────────────

def _syll(w):
    w = w.lower()
    n = len(re.findall(r"[aeiouy]+", w))
    if w.endswith("e") and not w.endswith("le") and n > 1:
        n -= 1
    return max(1, n)


def ease_score(text, hint_count):
    """0-10 from the text itself: Flesch reading ease (80+ is 10, 20 is 0), less a little per hinted hard word."""
    ws = re.findall(r"[A-Za-z’']+", text)
    if len(ws) < 50:
        return 7.0
    sents = max(1, len(re.findall(r"[.!?]+[\"”’)]*(?:\s|$)", text)))
    fre = 206.835 - 1.015 * len(ws) / sents - 84.6 * sum(_syll(w) for w in ws) / len(ws)
    base = max(0.0, min(10.0, (fre - 20) / 6))
    density = hint_count / max(1, len(ws)) * 100                 # hinted words per 100 words
    return round(max(0.0, min(10.0, base - min(2.5, density * 0.8))), 1)


ANNOTATE_SYSTEM = """You are a sharp, honest fiction editor helping one reader choose what to read. You score strictly:
5 is ordinary, 7 is good, 9 is rare. You never inflate a score because a work is famous or because you wrote it."""

ANNOTATE_PROMPT = """Here is {what}:

<text>
{text}
</text>

Return JSON with these keys:
- "originality": 0-10. How different and inventive the idea and its telling are. A familiar, by-the-numbers story
  (stock characters, predictable turns) scores low (2-4), even if well written. {whole}
- "clarity": 0-10. Quality of the writing as something simple to understand: clean, vivid, easy to follow (high)
  versus dense, muddled or old-fashioned enough to slow a modern reader down (low).
- "depth": 0-10. How much it makes you think or feel afterwards: ideas, moral weight, human truth. Pure fluff is low.
- "hook": 0-10. How gripping it is: how much you want to keep reading.
- "words": the HARDER words or short phrases a general reader (about 14 years old) may not know: about one for every
  80 words of text, {n_words} in all (more if the text is old-fashioned), each
  {{"word": exactly as it appears in the text, same spelling and case, "hint": a plain meaning of at most 3 words and
  at most 22 characters}}. Pick uncommon, old-fashioned or technical words; skip names and easy words. The hint must
  not contain the word itself.
- "dek": {dek_rule}
- "ask": two short questions a curious reader might want to talk over after reading, with no spoilers beyond this text."""


def annotate(text, what, dek_rule, whole=""):
    n_words = f"{max(15, min(35, words(text) // 80))} to {max(20, min(45, words(text) // 55))}"
    data = llm.generate_json(ANNOTATE_PROMPT.format(what=what, text=text[:14000], dek_rule=dek_rule, whole=whole,
                                                    n_words=n_words),
                             tier="light", system=ANNOTATE_SYSTEM, temperature=0.3, max_tokens=4000)
    low = text.lower()
    out, seen = [], set()
    for g in data.get("words", []):
        w, h = str(g.get("word", "")).strip(), str(g.get("hint", "")).strip().rstrip(".")
        if not w or not h or w.lower() in seen or len(h) > 30 or w.lower() in h.lower():
            continue
        m = None
        for cand in (w, w.replace("'", "’"), w.replace("’", "'")):          # the book may use curly apostrophes
            m = re.search(r"(?<![\w])" + re.escape(cand.lower()) + r"(?![\w])", low)
            if m:
                w = text[m.start():m.end()]                       # spelt exactly as in the text
                break
        if not m:
            continue                                              # a hint must sit on a word that is really there
        seen.add(w.lower())
        out.append({"word": w, "hint": h})

    def num(k):
        try:
            return round(max(0.0, min(10.0, float(data.get(k)))), 1)
        except (TypeError, ValueError):
            return 5.0
    ease = ease_score(text, len(out))
    return {"words": out[:45], "dek": str(data.get("dek", "")).strip(), "ask": [str(q) for q in data.get("ask", [])][:2],
            "metrics": {"originality": num("originality"),
                        "clarity": round(0.6 * num("clarity") + 0.4 * ease, 1),   # the model's view, checked by the text
                        "depth": num("depth"), "hook": num("hook")}}


# ───────────────────────── Reddit (best effort) ─────────────────────────

def reddit_buzz(title, author):
    """0-1: how much r/books and r/printSF talk about a book. Reddit often refuses automated requests; then 0."""
    hits = 0
    for sub in ("books", "printSF"):
        try:
            r = requests.get(f"https://www.reddit.com/r/{sub}/search.rss",
                             params={"q": f'"{title}" {author.split()[-1]}', "restrict_sr": 1, "sort": "top", "t": "all"},
                             headers=UA, timeout=20)
            if r.status_code == 200:
                hits += len(re.findall(r"<entry>", r.text))
        except requests.RequestException:
            pass
    return min(1.0, hits / 20)


# ───────────────────────── story makers ─────────────────────────

WRITER_SYSTEM = """You write short fiction for a reader who wants to enjoy it, not work at it. Plain, vivid, modern
English. Short and medium sentences. Concrete things, specific people, real dialogue. You avoid cliché: never the
names Elara, Kael, Lyra, Thorne, Aria or Zephyr, no 'a testament to', no 'tapestry', no 'little did they know'.
Nothing grim or cruel for its own sake."""

WRITER_PROMPT = """Write a complete {genre} short story of 1,800 to 2,400 words.

The idea to start from: {idea}. Take it somewhere the reader won't predict.
Easy to read: a reader should never have to reread a sentence. Open on something happening. One clear problem, a turn
in the middle, and an ending that lands. Give characters ordinary, specific names from anywhere in the world. Use a few
harder words naturally, where they fit.
{avoid}
Format exactly:
TITLE: <title>
DEK: <one enticing sentence, no spoilers>
---
<the story: paragraphs separated by a blank line, no headings, no markdown other than *italics* sparingly>"""


def slugify(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:48]


def story_obj(*, sid, title, dek, kind, origin, genre, blocks, ann, credit, gr=None, series=None):
    text = "\n\n".join(blocks)
    n = words(text)
    return {
        "id": sid, "title": title, "dek": dek or ann["dek"], "kind": kind, "origin": origin, "genre": genre,
        "minutes": max(2, round(n / WPM)), "words": n,
        "sections": [{"body": s} for s in to_sections(blocks)],
        "glossary": ann["words"], "ask": ann["ask"], "credit": credit, "series": series,
        # the five metrics: four judged per story, plus Goodreads (0-5) for classics; null when there is none
        "rating": {**ann["metrics"], "goodreads": gr},
    }


def pick_genre(day, state, prefs):
    """Rotate through every genre; preferences.json can weight a genre up, down, or off (0)."""
    w = {g: float(prefs.get("genres", {}).get(g, 1.0)) for g in GENRES}
    recent = state.get("recent_genres", [])[-3:]
    pool = [g for g in GENRES if w[g] > 0 and g not in recent] or [g for g in GENRES if w[g] > 0] or GENRES
    return random.choices(pool, weights=[w.get(g, 1.0) or 1.0 for g in pool], k=1)[0]


def make_original(day, genre, state):
    used = set(state.get("ideas_used", []))
    ideas = [i for i in ORIGINALS[genre] if i not in used] or ORIGINALS[genre]
    idea = random.choice(ideas)
    print(f"original {genre}: {idea}", flush=True)
    recent = state.get("recent_titles", [])[-8:]
    avoid = ("Do not reuse these recent titles or their ideas: " + "; ".join(recent)) if recent else ""
    text = llm.generate(WRITER_PROMPT.format(genre=genre.lower(), idea=idea, avoid=avoid), tier="best",
                        system=WRITER_SYSTEM, temperature=0.95, max_tokens=7000)
    m = re.search(r"TITLE:\s*(.+?)\s*\n+DEK:\s*(.+?)\s*\n+-{3,}\s*\n(.+)", text, re.S)
    if not m:
        raise RuntimeError("the writer broke the format")
    title, dek, body = m.group(1).strip().strip("*#\" "), m.group(2).strip(), m.group(3).strip()
    paras = [p.strip() for p in re.split(r"\n\s*\n", body) if p.strip()]
    if words(body) < 900:
        raise RuntimeError("story too short")
    ann = annotate("\n\n".join(paras), f"a {genre.lower()} short story", "the given one-sentence teaser, kept as is")
    s = story_obj(sid=f"{day}-{slugify(title)}", title=title, dek=dek, kind="short story", origin="original", genre=genre,
                  blocks=paras, ann=ann, credit={"author": "Written for Tale by AI", "year": int(day[:4]), "license": "Original"})
    state.setdefault("ideas_used", []).append(idea)
    state.setdefault("recent_titles", []).append(title)
    return s


def make_classic_short(day, genre, state):
    used = set(state.get("shorts_used", []))
    cands = []
    for coll in SHORTS:
        mine = {k: v for k, v in coll["items"].items() if v[0] == genre and f"{coll['se']}#{k}" not in used}
        if mine:
            cands.append((coll, mine))
    random.shuffle(cands)
    for coll, mine in cands:
        try:
            secs = {s["id"]: s for s in se_sections(coll["se"], "Part")}
        except RuntimeError as e:
            print("  ", e, flush=True)
            continue
        ok = [(k, v) for k, v in mine.items() if k in secs and SHORT_WORDS[0] <= secs[k]["words"] <= SHORT_WORDS[1]]
        if not ok:
            continue
        k, (_, gr) = max(ok, key=lambda kv: kv[1][1] + random.random() * 0.3)   # better-loved first, with some chance
        s = secs[k]
        title = (s["title"] or [k.replace("-", " ").title()])[0]
        if title.isupper():
            title = title.title()
        blocks = []
        for ct, ps in s["chapters"]:
            if ct:
                blocks.append("## " + ct)
            blocks += ps
        print(f"classic {genre}: {title} ({coll['author']})", flush=True)
        ann = annotate("\n\n".join(blocks), f"the short story “{title}” by {coll['author']}",
                       "one enticing sentence that sets it up without spoilers",
                       whole="If you know this story, judge it as a whole, in the context of its time and since.")
        obj = story_obj(sid=f"{day}-{slugify(title)}", title=title, dek="", kind="short story", origin="classic", genre=genre,
                        blocks=blocks, ann=ann, gr=gr,
                        credit={"author": coll["author"], "license": "Public domain · Standard Ebooks",
                                "url": f"https://standardebooks.org/ebooks/{coll['se']}"})
        state.setdefault("shorts_used", []).append(f"{coll['se']}#{k}")
        return obj
    return None


def next_serial(state):
    """The next book: from the genre after the last book's, the best-loved unread book of that genre."""
    done = set(state.get("finished", []))
    left = [e for e in SERIALS if e["se"] not in done]
    if not left:
        return None
    last = state.get("last_serial_genre")
    order = GENRES[GENRES.index(last) + 1:] + GENRES[:GENRES.index(last) + 1] if last in GENRES else GENRES
    for g in order:
        mine = [e for e in left if e["genre"] == g]
        if mine:
            return max(mine, key=lambda e: e["gr"])
    return left[0]


def _words_from(work, ch, pi):
    return sum(words(p) for i, (_, ps) in enumerate(work[ch:]) for p in (ps[pi:] if i == 0 else ps))


def make_serial(day, state):
    cur = state.get("serial")
    while not cur:
        nxt = next_serial(state)
        if not nxt:
            return None
        if _words_from(work_from(nxt), 0, 0) > SERIAL_MAX_WORDS:
            state.setdefault("finished", []).append(nxt["se"])        # too long to serialise: skip it
            continue
        cur = state["serial"] = {"se": nxt["se"], "ch": 0, "p": 0, "part": 0,
                                 "buzz": reddit_buzz(nxt["title"], nxt["author"])}
    entry = next(e for e in SERIALS if e["se"] == cur["se"])
    work = work_from(entry)
    total = _words_from(work, 0, 0)
    blocks, ch, pi, fin = take_part(work, cur["ch"], cur["p"])
    part = cur["part"] + 1
    parts = part if fin else part + max(1, round(_words_from(work, ch, pi) / (PART_WORDS * 1.25)))
    print(f"serial: {entry['title']} part {part}/{parts}", flush=True)
    what = f"part {part} of about {parts} of “{entry['title']}” by {entry['author']} ({entry['year']}), a {entry['genre'].lower()} classic"
    rule = ("a short 'so far' line (at most 25 words) recalling what happened before this part, with no new spoilers"
            if part > 1 else "one enticing sentence that sets the book up without spoilers")
    ann = annotate("\n\n".join(blocks), what, rule,
                   whole="Judge originality and depth for the book as a whole if you know it; hook and clarity for this part.")
    gr = round(min(5.0, entry["gr"] + cur.get("buzz", 0) * 0.1), 2)   # a small lift for books Reddit keeps discussing
    kind = "novel" if total > 40000 else "novella" if total > 7500 else "story"
    obj = story_obj(sid=f"{day}-{slugify(entry['title'])}-p{part}", title=entry["title"], dek="", kind=kind,
                    origin="classic", genre=entry["genre"], blocks=blocks, ann=ann, gr=gr,
                    credit={"author": entry["author"], "year": entry["year"], "license": "Public domain · Standard Ebooks",
                            "url": f"https://standardebooks.org/ebooks/{entry['se'].split('#')[0]}"},
                    series={"title": entry["title"], "part": part, "of": parts, "last": fin})
    if fin:
        state.setdefault("finished", []).append(entry["se"])
        state["last_serial_genre"] = entry["genre"]
        state["serial"] = None
    else:
        state["serial"] = {**cur, "ch": ch, "p": pi, "part": part}
    return obj


# ───────────────────────── the issue ─────────────────────────

def load(path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def build_day(day, a, site):
    """Write one day's issue. Returns False if it was already there."""
    out = site / "issues" / f"{day}.json"
    if out.exists() and not a.force:
        print(f"{day} already written")
        return False
    random.seed(day)
    state, prefs = load(STATE_FILE, {}), load(PREFS_FILE, {})
    genre = a.genre or pick_genre(day, state, prefs)
    classic_share = float(prefs.get("classic_share", 0.4))           # "classics sometimes"

    def short():
        s = make_classic_short(day, genre, state) if a.classic or random.random() < classic_share else None
        return s or make_original(day, genre, state)

    stories, errors = [], []
    for name, job in (("short", short), ("serial", lambda: make_serial(day, state))):
        if a.only and a.only != name:
            continue
        for attempt in range(2):
            try:
                s = job()
                if s:
                    stories.append(s)
                break
            except Exception as e:                                     # one story failing never loses the other
                errors.append(f"{name}: {e}")
                print("  failed:", str(e).encode("ascii", "replace").decode()[:300], flush=True)
    if not stories:
        raise SystemExit("nothing written: " + "; ".join(errors))
    state.setdefault("recent_genres", []).append(genre)
    for k in ("recent_genres", "recent_titles", "ideas_used"):
        state[k] = state.get(k, [])[-40:]
    issue = {"date": day, "day": day, "generated": dt.datetime.now(TZ).isoformat(timespec="minutes"),
             "model": (llm.models() or [""])[0], "stories": stories}
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(issue, ensure_ascii=False, indent=1), "utf-8")
    idx_f = out.parent / "index.json"
    idx = [e for e in load(idx_f, []) if e["date"] != day]
    idx.insert(0, {"date": day, "day": day, "stories": len(stories), "minutes": sum(s["minutes"] for s in stories),
                   "headline": stories[0]["title"]})
    idx.sort(key=lambda e: e["date"], reverse=True)
    idx_f.write_text(json.dumps(idx[:60], ensure_ascii=False, indent=1), "utf-8")
    STATE_FILE.parent.mkdir(exist_ok=True)
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=1), "utf-8")
    print(f"wrote {out} ({len(stories)} stories)", flush=True)
    if llm.problems:
        print("key problems:", llm.problems)
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", default=str(ROOT / "site"))
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--only", choices=["short", "serial"])
    ap.add_argument("--genre", choices=GENRES)
    ap.add_argument("--classic", action="store_true", help="make the short a classic (when one is left in that genre)")
    ap.add_argument("--date")
    ap.add_argument("--ahead", action="store_true",
                    help="also write tomorrow's issue (the daily run does this the evening before; the app shows it from midnight)")
    a = ap.parse_args()
    now = dt.datetime.now(TZ)
    days = [a.date] if a.date else [now.strftime("%Y-%m-%d")] + ([(now + dt.timedelta(days=1)).strftime("%Y-%m-%d")] if a.ahead else [])
    for day in days:                                                   # today first: a missed day is caught up
        build_day(day, a, Path(a.site))


if __name__ == "__main__":
    main()
