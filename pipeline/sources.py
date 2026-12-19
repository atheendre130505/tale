"""Fetches one book's text from Standard Ebooks or Project Gutenberg, as paragraphs and '## headings'."""
import re
import time

import lxml.html
import requests

from standard_ebooks import UA, se_sections, words

PG_MIRROR = "https://gutenberg.pglaf.org/cache/epub/{n}/pg{n}-images.html"
JUNK = re.compile(r"transcriber.s? note|produced from|project gutenberg|all rights reserved|this ebook", re.I)
FRONT = re.compile(r"copyright|\bvol\. ?\d|\bpp?\. ?\d|^\W*(illustrat|by )", re.I)      # only ahead of the first real paragraph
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
        if not t or words(t) < 60 and (JUNK.search(t[:200]) or not blocks and FRONT.search(t[:200]) or re.match(r"\W*illustrat", t, re.I)):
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


def gutenberg(n, drop=0, first=""):
    """`drop`: leading paragraphs to leave out (a contents list); `first`: the first chapter's heading, when it's lost."""
    blocks = blocks_from(_get(PG_MIRROR.format(n=n)).content)[drop:]
    return (["## " + first] if first else []) + blocks


def standard_ebooks(path):
    """A whole book ('author/title/translator') or one story of a collection ('...#story-id')."""
    path, _, story = path.partition("#")
    secs = [s for s in se_sections(path) if not story or s["id"] == story]
    if not secs:
        raise ValueError(f"{story or path}: not found")
    blocks = []
    for s in secs:
        for heading, paras in s["chapters"]:
            part = "" if story or len(s["chapters"]) == 1 else " ".join(s["title"])
            if heading and heading not in s["title"] or not story and heading:
                blocks.append("## " + " · ".join(x for x in (part, heading) if x))
            blocks += paras
    return blocks
