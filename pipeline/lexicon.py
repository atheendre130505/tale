"""The ready-made Word Wise dictionary, used on any book until the book's own meanings are written.

Counts the words of about 80 classics, keeps the less common ones, and has Gemini give each its usual meaning there.

Run:  python pipeline/lexicon.py         (once; run it again if Gemini stopped part-way)
Writes site/search/hints.json {word: meaning} and site/search/common.txt, the words that never need one.
"""
import json
import re
import sys
from collections import Counter

import build  # loads .env
import llm
from sources import gutenberg
from wordfreq import iter_wordlist, zipf_frequency
from wordwise import HARD, _easy_root

OUT = build.ROOT / "site" / "search"
TEXTS = build.ROOT / ".cache" / "classics"
LIMIT = 9000
BOOKS = [1342, 84, 11, 1661, 98, 2701, 174, 345, 43, 1952, 219, 76, 74, 1400, 46, 158, 161, 105, 141, 768, 1260, 1184, 2554, 28054,
         1399, 2600, 244, 2852, 834, 108, 35, 36, 5230, 159, 120, 215, 910, 1232, 16, 55, 113, 45, 514, 271, 236, 558, 8164, 308,
         2814, 4217, 64317, 145, 730, 580, 766, 1023, 883, 786, 1155, 863, 209, 2097, 3289, 2148, 2147, 932, 1064, 41, 205, 2680,
         33, 77, 110, 153, 143, 599, 394, 2891, 2641, 289, 1695, 204, 2166, 3070, 389, 10007, 696, 601, 155, 583]
ASK = """These words come from classic English novels (1800-1930). For each, give the meaning it usually has there, for
an adult who wants to read without pausing: everyday modern English, one or two words, at most 20 characters, same part
of speech and form (galloped = raced; querulous = complaining; yawl = small sailboat). Use "" for names, for words every
adult uses daily (eyelids, cushion, kneeling), and when no truly simpler meaning exists. Return JSON {{"words": [...]}} with
one entry per word, the word written exactly as listed.

{words}"""
SCHEMA = {"type": "OBJECT", "required": ["words"], "properties": {"words": {"type": "ARRAY", "items": {
    "type": "OBJECT", "required": ["word", "hint"], "properties": {"word": {"type": "STRING"}, "hint": {"type": "STRING"}}}}}}


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    TEXTS.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    seen, total = Counter(), Counter()
    for n in BOOKS:
        f = TEXTS / f"{n}.txt"
        if not f.exists():
            try:
                f.write_text("\n".join(gutenberg(n)), "utf-8")
            except Exception as e:
                print("skipped", n, str(e)[:80])
                continue
        c = Counter(re.findall(r"(?<![\w’'-])[a-z]{4,}(?![\w’'-])", f.read_text("utf-8")))
        seen.update(c.keys())
        total.update(c)
    hard = [w for w in seen if seen[w] >= 3 and zipf_frequency(w, "en") < HARD and not _easy_root(w, zipf_frequency)]
    hard.sort(key=lambda w: (-seen[w], -total[w], w))
    hard = hard[:LIMIT]
    common = []
    for w in iter_wordlist("en"):
        if zipf_frequency(w, "en") < HARD:
            break
        if re.fullmatch(r"[a-z]{3,}", w):
            common.append(w)
    (OUT / "common.txt").write_text(" ".join(sorted(common)), "utf-8")
    store = build.ROOT / ".cache" / "lexicon.json"
    hints = json.loads(store.read_text("utf-8")) if store.exists() else {}
    todo = [w for w in hard if w not in hints]
    print(len(hard), "hard words,", len(common), "common ones;", len(todo), "to define", flush=True)
    for i in range(0, len(todo), 250):
        part = todo[i:i + 250]
        try:
            d = llm.generate_json(ASK.format(words=", ".join(part)), tier="light", temperature=0.1, max_tokens=30000, schema=SCHEMA)
        except (RuntimeError, ValueError) as e:
            print("stopped:", str(e)[:160])
            break
        got = {str(g.get("word", "")).strip(): str(g.get("hint", "")).strip().rstrip(".") for g in (d or {}).get("words") or []}
        for w in part:
            h = got.get(w, "")
            hints[w] = h if len(h) <= 24 and w not in h.lower() else ""
        store.write_text(json.dumps(hints, ensure_ascii=False), "utf-8")
        print(i + len(part), "asked,", sum(1 for h in hints.values() if h), "defined", flush=True)
    final = {w: h for w, h in sorted(hints.items()) if h}
    (OUT / "hints.json").write_text(json.dumps(final, ensure_ascii=False, separators=(",", ":")), "utf-8")
    print("done:", len(final), "meanings")


if __name__ == "__main__":
    main()
