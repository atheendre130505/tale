"""The searchable list of books: every English text on Project Gutenberg and every book on Standard Ebooks.

Run:  python pipeline/catalogue.py       (now and then, to pick up new books; about three minutes)
Writes site/search/books.tsv, one book a line: id, title, author, words (Standard Ebooks only), best source first.
"""
import csv
import gzip
import html
import io
import re
import sys
import time
from pathlib import Path

import requests

from standard_ebooks import UA

OUT = Path(__file__).resolve().parent.parent / "site" / "search" / "books.tsv"
PG = "https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv.gz"
SE = "https://standardebooks.org/ebooks?view=list&per-page=48&sort=newest&page={n}"


def get(url):
    for i in range(4):
        try:
            r = requests.get(url, headers=UA, timeout=120)
            r.raise_for_status()
            return r
        except requests.RequestException:
            if i == 3:
                raise
            time.sleep(5 * (i + 1))


def clean(t):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", t))).strip()


def person(a):
    """'Austen, Jane, 1775-1817; ...' -> 'Jane Austen'"""
    first = re.sub(r"\([^)]*\)|\[[^\]]*\]", "", a.split(";")[0])
    parts = [x.strip() for x in first.split(",") if x.strip() and not re.search(r"\d", x)]
    parts = [p for p in parts if not re.fullmatch(r"(graf|Sir|Mrs\.?|Dr\.?|Baron|Lady|Lord|Jr\.|Sr\.|active)", p, re.I)]
    return " ".join(parts[1:2] + parts[:1])


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    rows, paths, n = [], set(), 0
    while True:
        n += 1
        page = get(SE.format(n=n)).content.decode("utf-8", "replace")
        items = [re.match(r'[^>]*about="/ebooks/([^"]+)"', x) and x for x in page.split('<li typeof="schema:Book"')[1:]]
        items = [(re.match(r'[^>]*about="/ebooks/([^"]+)"', x)[1], x) for x in items if x]
        if not [p for p, _ in items if p not in paths]:          # past the end it shows the last page again
            break
        for path, body in items:
            if path in paths:
                continue
            paths.add(path)
            title = clean((re.search(r'property="schema:name">(.*?)</span>', body, re.S) or [0, path])[1])
            author = clean((re.search(r'class="author">(.*?)</p>', body, re.S) or [0, ""])[1])
            count = re.search(r"([\d,]+) words", body)
            if count:                                            # no count: announced, but not free to read yet
                rows.append((f"se:{path}", title, author, count[1].replace(",", "")))
        time.sleep(1.5)
    print(len(rows), "on Standard Ebooks")
    cat = csv.DictReader(io.StringIO(gzip.decompress(get(PG).content).decode("utf-8")))
    for r in cat:
        if r["Type"] == "Text" and r["Language"].split(";")[0].strip() == "en":
            rows.append((f"pg:{r['Text#']}", clean(r["Title"])[:110], person(r["Authors"]), ""))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join("\t".join(r).rstrip("\t") for r in rows) + "\n", "utf-8", newline="\n")
    print(len(rows), "books,", OUT.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
