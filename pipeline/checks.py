"""The free checks, done before any AI: length, reading ease and vocabulary. Plain counting, no model.

The prose limits start strict and are loosened as we learn what reads well; each card shows both numbers.

reading ease  Flesch reading ease of the whole text (higher is easier; 60-70 is plain English, 30 is academic)
rare words    how many words in every 100 are rare in everyday English today (wordfreq Zipf below 2.5, about one in
              a few million words). Names are left out (they start with a capital). A rate, so long books aren't
              penalised for simply having more words
"""
import re

from wordfreq import zipf_frequency

MAX_WORDS = 90000                       # 300 pages of about 300 words
MIN_WORDS = 300
MIN_EASE = 55                           # plain English is 60-70; Frankenstein 58, The Scarlet Letter 57
MAX_RARE = 0.010                        # 18 Dec 2026: 1 in 100, strict to start (Gatsby 1.4, Alice 0.7, Moby Dick 3.5)


def _syllables(w):
    w = w.lower()
    n = len(re.findall(r"[aeiouy]+", w))
    if w.endswith("e") and not w.endswith(("le", "ee")) and n > 1:
        n -= 1
    return max(1, n)


def measure(text):
    words = re.findall(r"[A-Za-z][A-Za-z’'-]*", text)
    sentences = max(1, len(re.findall(r"[.!?]+[\"”’)]*(?:\s|$)", text)))
    if not words:
        return {"words": 0, "ease": 0.0, "rare": 1.0}
    ease = 206.835 - 1.015 * len(words) / sentences - 84.6 * sum(map(_syllables, words)) / len(words)
    zipf = {}
    lower = [w.lower().strip("’'-") for w in words if w[0].islower()]
    rare = sum(1 for w in lower if zipf.setdefault(w, zipf_frequency(w, "en")) < 2.5) / max(1, len(lower))
    return {"words": len(text.split()), "ease": round(ease, 1), "rare": round(rare, 4)}


def verdict(m):
    """None if it passes, otherwise the reason it's cut."""
    if m["words"] < MIN_WORDS:
        return "too short to be a whole story"
    if m["words"] > MAX_WORDS:
        return f"too long ({m['words'] // 300} pages)"
    if m["ease"] < MIN_EASE:
        return f"hard going (reading ease {m['ease']:.0f})"
    if m["rare"] > MAX_RARE:
        return f"too many rare words ({m['rare'] * 100:.1f} in 100)"
    return None
