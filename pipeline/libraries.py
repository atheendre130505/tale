"""Where Tale's stories come from: free libraries of public-domain fiction, so every story can be copied in full.

  Project Gutenberg   English fiction from its catalogue (the file it publishes for programs), newest first,
                      fetched from its mirror for programs
  Standard Ebooks     its fiction list, newest first; collections of short stories are split into their stories
  Wikisource          the short stories most recently added

Each library yields {key, title, author, source, url, blocks} for stories `fresh(key)` says are new, and calls
`skip(key, reason)` on anything that turns out not to be one readable story. Author, source and url are kept for the
record in library/seen.json only; the app never shows them.
"""
import csv
import gzip
import io
import random
import re
import time

import lxml.html
import requests

from checks import MAX_WORDS, MIN_WORDS
from standard_ebooks import UA, se_sections, words

PG_CATALOG = "https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv.gz"
PG_MIRROR = "https://gutenberg.pglaf.org/cache/epub/{n}/pg{n}-images.html"
SE_LIST = "https://standardebooks.org/ebooks?tags%5B%5D=fiction&view=list&per-page=48&sort=newest&page={n}"
WS_API = "https://en.wikisource.org/w/api.php"
FICTION = re.compile(r"fiction|short stories|stories|tales|novel|romance", re.I)
NOT_FICTION = re.compile(r"poetry|poems|drama|plays|essays|history|biography|sermons|criticism|textbooks", re.I)
JUNK = re.compile(r"transcriber|produced from|project gutenberg|copyright|all rights reserved|this ebook|"
                  r"\bvol\. ?\d|\bpp?\. ?\d|^\W*(illustrat|by )", re.I)
DROP = ("//*[contains(@class,'pg-boilerplate') or contains(@class,'pagenum') or contains(@class,'transnote') or "
        "contains(@class,'ws-noexport') or contains(@class,'noprint') or contains(@class,'reference') or contains(@class,'toc') or "
        "contains(@class,'licenseContainer') or contains(@class,'wst-header') or @id='pg-header' or @id='pg-footer' or @id='headertemplate']"
        "|//script|//style|//figure|//table|//sup")


def _get(url, **params):
    r = requests.get(url, params=params, headers=UA, timeout=120)
    time.sleep(1.5)                                              # be a polite visitor
    r.raise_for_status()
    return r


def _inline(el):
    """An element's text, with *italics* kept."""
    out = [(el.text or "").replace("*", "")]
    for k in el:
        if isinstance(k.tag, str):
            t = _inline(k)
            out.append(f"*{t.strip()}*" if k.tag in ("i", "em") and t.strip() and "*" not in t else " " if k.tag == "br" else t)
        out.append((k.tail or "").replace("*", ""))
    return "".join(out)


def blocks_from(markup):
    """A page -> paragraphs and '## headings', starting at the first real paragraph (so no title page or byline)."""
    doc = lxml.html.fromstring(markup)
    for el in doc.xpath(DROP):
        if el.getparent() is not None:
            el.drop_tree()
    blocks = []
    for el in doc.xpath("//p|//h2|//h3|//h4"):
        t = re.sub(r"\s+", " ", _inline(el)).strip()
        if not t or JUNK.search(t[:200]) and words(t) < 60:
            continue
        head = el.tag != "p"
        if not blocks and (head or words(t) < 12):
            continue
        if head and words(t) > 12:
            continue
        blocks.append("## " + t.replace("*", "") if head else t)
    while blocks and (blocks[-1].startswith("## ") or re.fullmatch(r"\W*(the end|finis|end)\W*", blocks[-1], re.I)):
        blocks.pop()
    return blocks


def _fits(blocks):
    return MIN_WORDS <= sum(words(b) for b in blocks) <= MAX_WORDS


def _name(authors):
    """'Hull, Helen R. (Helen Rose), 1888-1971; ...' -> 'Helen R. Hull'"""
    parts = [x.strip() for x in re.sub(r"\([^)]*\)", "", authors.split(";")[0]).split(",")]
    return " ".join([x for x in parts[1:2] if not re.search(r"\d", x)] + parts[:1]).strip()


def gutenberg(fresh, skip, seed=None):
    """English fiction from the catalogue: newest first, or in a random order fixed by `seed` (e.g. today's date)."""
    rows = csv.DictReader(io.StringIO(gzip.decompress(_get(PG_CATALOG).content).decode("utf-8")))
    rows = [r for r in rows if r["Type"] == "Text" and r["Language"] == "en" and FICTION.search(r["Subjects"])
            and not NOT_FICTION.search(r["Subjects"])]
    if seed is None:
        rows.sort(key=lambda r: -int(r["Text#"]))
    else:
        random.Random(seed).shuffle(rows)
    for r in rows:
        key = f"gutenberg/{r['Text#']}"
        title = re.split(r"[\r\n]|\s*[:;,] (?=or\b)", r["Title"], flags=re.I)[0].strip()
        if not fresh(key, title, _name(r["Authors"])):            # checked before downloading anything
            continue
        try:
            blocks = blocks_from(_get(PG_MIRROR.format(n=r["Text#"])).content)
        except requests.RequestException as e:
            skip(key, f"couldn't fetch: {type(e).__name__}")
            continue
        if not _fits(blocks):
            skip(key, f"length ({sum(words(b) for b in blocks)} words)")
            continue
        yield {"key": key, "title": title, "author": _name(r["Authors"]),
               "source": "Project Gutenberg", "url": f"https://www.gutenberg.org/ebooks/{r['Text#']}", "blocks": blocks}


def gutenberg_book(key):
    """One Gutenberg book again, by its key ('gutenberg/123'), for a re-check."""
    n = key.split("/")[1]
    return {"key": key, "blocks": blocks_from(_get(PG_MIRROR.format(n=n)).content)}


def _se_story(path, author, title, sec):
    blocks = []
    for heading, paras in sec["chapters"]:
        if heading and heading not in sec["title"]:
            blocks.append("## " + heading)
        blocks += paras
    return {"title": title, "author": author, "source": "Standard Ebooks", "url": f"https://standardebooks.org/ebooks/{path}",
            "blocks": blocks}


def standard_ebooks(fresh, skip):
    for n in range(1, 200):
        page = _get(SE_LIST.format(n=n)).content.decode("utf-8", "replace")
        books = re.findall(r'<li typeof="schema:Book" about="/ebooks/([^"]+)">(.*?)</li>\s*(?=<li typeof|</ol>)', page, re.S)
        if not books:
            return
        for path, item in books:
            title = re.sub(r"<[^>]+>", "", (re.search(r'property="schema:name">(.*?)</span>', item) or [0, path])[1])
            author = re.sub(r"<[^>]+>", "", (re.search(r'class="author">(.*?)</p>', item, re.S) or [0, ""])[1]).strip()
            n_words = int((re.search(r"([\d,]+) words", item) or [0, "0"])[1].replace(",", "") or 0)
            shorts = "/subjects/shorts" in item
            if not shorts and not fresh(f"se/{path}"):
                continue
            if not shorts and n_words > MAX_WORDS:
                skip(f"se/{path}", f"length ({n_words} words)")
                continue
            try:
                secs = se_sections(path, "Part")
            except Exception as e:
                skip(f"se/{path}", f"couldn't read: {str(e)[:60]}")
                continue
            if not shorts:
                story = _se_story(path, author, title, {"title": [title], "chapters": [c for s in secs for c in s["chapters"]]})
                yield {"key": f"se/{path}", **story}
                continue
            for s in secs:                                       # a collection: each story on its own
                key = f"se/{path}#{s['id']}"
                if not fresh(key):
                    continue
                if "fiction" not in s["type"] or not MIN_WORDS <= s["words"] <= MAX_WORDS:
                    skip(key, "not a story, or its length")
                    continue
                yield {"key": key, **_se_story(path, author, (s["title"] or [s["id"].replace("-", " ").title()])[0], s)}


def wikisource(fresh, skip):
    more = {}
    while True:
        d = _get(WS_API, action="query", list="categorymembers", cmtitle="Category:Short stories", cmnamespace=0, cmlimit=200,
                 cmsort="timestamp", cmdir="desc", format="json", **more).json()
        for m in d["query"]["categorymembers"]:
            key = f"wikisource/{m['pageid']}"
            if not fresh(key):
                continue
            page = _get(WS_API, action="parse", pageid=m["pageid"], prop="text", format="json", formatversion=2).json()
            blocks = blocks_from(page["parse"]["text"]) if page.get("parse", {}).get("text") else []
            if not _fits(blocks):                                # an index of chapters, a list of versions, or too long
                skip(key, "not one page of story")
                continue
            yield {"key": key, "title": re.sub(r"\s*\([^)]*\)$", "", m["title"].split("/")[-1]), "author": "",
                   "source": "Wikisource", "url": f"https://en.wikisource.org/?curid={m['pageid']}", "blocks": blocks}
        more = d.get("continue")
        if not more:
            return


# The libraries in use, one story from each in turn.
LANES = [("Project Gutenberg", gutenberg)]                      # Standard Ebooks and Wikisource are ready to add here
