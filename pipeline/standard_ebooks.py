"""Standard Ebooks 'single page' books -> sections, each with a title and its paragraphs."""
import re
import time
from html.parser import HTMLParser
from pathlib import Path

import requests

CACHE = Path(__file__).resolve().parent.parent / ".cache"
UA = {"User-Agent": "Mozilla/5.0 (compatible; tale-reader/0.2; personal reading app)"}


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


def to_sections(blocks, size=300):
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
