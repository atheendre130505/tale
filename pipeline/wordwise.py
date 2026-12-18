"""Word Wise: short meanings above anything in a book that would make a reader pause, so reading stays easy.

Tale lists the less common words itself, by counting. Gemini reads each stretch of the book and gives their meanings,
explains old or tricky phrases, and says who each character is as they come up.
"""
import re

import llm

V = 2                                                       # raise it to have every book's meanings added to
CHUNK = 4000                                                # words of the book read in each go
MAX_WORDS = 130                                             # words asked about in one go
HARD = 3.6                                                 # wordfreq Zipf below this is asked about (3.2 until 18 Dec)

PROMPT = """You help an adult read "{title}" by {author} with no effort. A short meaning is printed in small type above
each word or phrase that could make them pause. Here is one stretch of the book:

<passage>
{text}
</passage>

A good hint could stand in the sentence in place of the word: same part of speech, everyday modern English, usually ONE
or two words (never over 22 characters), and only the word's own meaning in this passage. Never pad it or bring in the word next to
it. Good: turbid = muddy; askance = with suspicion; famished = starving. Bad: turbid = muddy water; sinewy = muscular
neck; gasped = sighed sharp. A thing with no simpler name gets its kind: yawl = small sailboat.

Return JSON with three lists:
- "words": entries for the words in this list, written exactly as listed. Leave out names, words adults use every day
  (eyelids, cushion, twig, kneeling), and any word you can't give a truly simpler meaning for. The list: {words}
- "phrases": up to 25 expressions of 2 to 5 words, copied exactly, whose meaning isn't plain from their words today:
  idioms, old turns of phrase, foreign phrases, period things. Not ordinary descriptions.
- "people": each character in the passage, by the name used most here, copied exactly, with the plainest lasting fact about
  them ("her husband", "the storyteller", "company manager"). The hint is shown from the first time the name appears, so
  it must give nothing away: no event, fate, secret, illness or change, nothing a reader learns later."""

_LIST = {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["word", "hint"],
                                     "properties": {"word": {"type": "STRING"}, "hint": {"type": "STRING"}}}}
SCHEMA = {"type": "OBJECT", "required": ["words", "phrases", "people"], "propertyOrdering": ["words", "phrases", "people"],
          "properties": {"words": _LIST, "phrases": _LIST, "people": _LIST}}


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
    """[{word, hint}] for one stretch of a book; names also carry name: true. `skip`: what is already explained."""
    cands = [w for w, _ in hard_words(text, limit=10 ** 6) if w not in skip][:MAX_WORDS]
    d = llm.generate_json(PROMPT.format(title=title, author=author, text=text, words="; ".join(cands) or "(none)"),
                          tier="light", temperature=0.2, max_tokens=30000, schema=SCHEMA) or {}
    out, seen = [], set(skip)
    for kind in ("people", "phrases", "words"):
        for g in d.get(kind) or []:
            w, h = str(g.get("word", "")).strip(), str(g.get("hint", "")).strip().rstrip(".")
            if not w or not h or len(h) > 28 or len(w.split()) > 5 or w.lower() in h.lower() or w.lower() in seen:
                continue
            if kind == "people" and (len(w) < 2 or not w[0].isupper()):
                continue
            if not re.search(r"(?<!\w)" + re.escape(w) + r"(?!\w)", text):     # it must really be there
                continue
            seen.add(w.lower())
            out.append({"word": w, "hint": h, **({"name": True} if kind == "people" else {})})
    return out
