"""Word Wise: short meanings for a book's hard words. Tale finds the rare words itself by counting; Gemini defines them."""
import re

import llm

MAX_WORDS = 105                                             # hard words asked about in one go
CHUNK = 25000                                               # words of the book covered by each go
HARD = 3.2                                                  # wordfreq Zipf below this counts as hard

PROMPT = """These hard words come from "{title}" by {author}, each with a piece of the sentence it is in.

{candidates}

Return JSON: {{"words": [...]}} with one {{"word": the word exactly as listed, "hint": its plain meaning as used in that
sentence, at most 3 words and at most 22 characters, not containing the word}} for every word except names. If a word is
French or another language, the hint is its English meaning."""

SCHEMA = {"type": "OBJECT", "required": ["words"], "properties": {"words": {"type": "ARRAY", "items": {
    "type": "OBJECT", "required": ["word", "hint"], "properties": {"word": {"type": "STRING"}, "hint": {"type": "STRING"}}}}}}


SUFFIX = re.compile(r"(ily|ly|ness|less|ful|fully|ingly|edly|ing|ed|er|est|s)$")


def _easy_root(w, zipf):
    """A rare form of a common word ('sleepily', 'murmured', 'cloudless', 'absent-minded') isn't hard."""
    if "-" in w:
        return all(zipf(p, "en") >= 3.5 for p in w.split("-") if p)
    m = SUFFIX.search(w)
    if not m:
        return False
    stem = w[:m.start()]
    roots = {stem, stem + "e", stem + "y", stem[:-1] if len(stem) > 3 and stem[-1] == stem[-2] else stem}
    if m.group(1) == "ily":
        roots.add(stem + "y")
    return any(len(r) >= 3 and zipf(r, "en") >= 3.5 for r in roots)


def hard_words(full, limit=MAX_WORDS):
    """The book's hardest everyday-lowercase words, rarest first, each with a snippet of the sentence it's in."""
    from wordfreq import zipf_frequency
    found = {}
    for m in re.finditer(r"(?<![\w’'-])([a-z][a-z’'-]{2,})(?![\w’'-])", full):
        w = m.group(1).strip("’'-")
        if w in found or len(w) < 4 or re.search(r"[’']s$", w) or "’" in w or "'" in w:
            continue
        z = zipf_frequency(w, "en")
        if z < HARD and not _easy_root(w, zipf_frequency):
            a, b = max(0, m.start() - 50), min(len(full), m.end() + 50)
            found[w] = (z, re.sub(r"\s+", " ", full[a:b]).strip())
    return sorted(found.items(), key=lambda kv: kv[1][0])[:limit]


def define(text, title, author, skip=()):
    """[{word, hint}] for one stretch of a book, leaving out words in `skip` (already defined). Raises if Gemini can't."""
    cands = [(w, ctx) for w, (_, ctx) in hard_words(text, limit=10 ** 6) if w not in skip][:MAX_WORDS]
    if not cands:
        return []
    d = llm.generate_json(PROMPT.format(title=title, author=author, candidates="\n".join(f'{w}: "...{c}..."' for w, c in cands)),
                          tier="light", temperature=0.2, max_tokens=16000, schema=SCHEMA)
    asked, out = {w for w, _ in cands}, []
    for g in (d or {}).get("words") or []:
        w, h = str(g.get("word", "")).strip(), str(g.get("hint", "")).strip().rstrip(".")
        if w in asked and h and len(h) <= 30 and w not in h.lower():
            asked.discard(w)
            out.append({"word": w, "hint": h})
    return out
