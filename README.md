# Tale

One or two stories a day, across every genre, read a section at a time with short meanings above the harder words.
A sister app to Read: same calm page, same reading rules, but fiction.

It's a plain web page. On your phone, open it in **Brave**, then ⋮ → **Add to Home screen**. The icon opens it like an
app and always loads the latest version.

## What arrives each day
1. **A short story in today's genre.** The genre rotates through sci-fi, fantasy, mystery, horror, romance, adventure,
   humor and literary, never repeating any of the last three days. On about 40% of days it's a **classic** (Poe,
   Lovecraft, M. R. James, Wells, Saki, O. Henry, Chekhov, Chopin, Chesterton, Dunsany, Wodehouse…); otherwise it's a
   fresh story written for Tale from one of a few dozen fun premises, in plain, easy English.
2. **The next part of a serial,** a public-domain novel or novella about 1,800 words (8 minutes) a day: *The Machine
   Stops*, *The Time Machine*, *The Hound of the Baskervilles*, *The Blue Castle*, *Dr Jekyll and Mr Hyde*,
   *Persuasion*, *Treasure Island*, *Three Men in a Boat*, *The Great Gatsby*… When a book ends, the next one comes from
   the next genre.

## Always on time
Tomorrow's stories are written at **8 PM IST** the evening before, and the app shows them from **midnight on your
phone's clock**. GitHub often starts scheduled runs late, so there are backup runs at 10:30 PM, 1 AM and 6 AM IST. Each
run first writes any missing day, then tomorrow's, and stops at once if both are done.

## How the shelf is ranked
Every story gets five scores. The highest goes to the top:

| Metric | What it means | Where it comes from |
|---|---|---|
| **Originality** | How different and inventive it is. Familiar, by-the-numbers stories score low. | Judged by the model (strict: 5 is ordinary) |
| **Clarity** | Quality of the writing as something simple to understand | Model's view (60%) checked against the text's Flesch reading ease and how many words needed hints (40%) |
| **Depth** | How much it makes you think or feel afterwards | Judged by the model |
| **Goodreads** | The book's average rating | Curated by hand in `pipeline/catalog.py` (approximate); stories written for Tale have none and are ranked on the other four |
| **Hook** | How gripping it is | Judged by the model |

There's nothing to rate. Read whatever is at the top. **Skip** (top right in a story) opens the next story and
puts the skipped one right behind it, so #1 and #2 swap. Your place in it is kept. Your taste is learned quietly
from that alone: a skip lowers its genre a little, reading a story to the end raises it, and the genre you just read
steps back a little so the shelf keeps rotating (at most 1.5 points either way). Favourite genres can also be marked in
Settings if you ever want to. A serial's parts always come in order. The story you've started stays first until you
finish or skip it.

## Reading
- A story arrives one section at a time: tap **Continue** (or press Space / → on a laptop).
- **Word hints:** a few plain words sit above the harder words, on first use only, like Kindle's Word Wise. The full
  list is at the end of each story.
- **Reading ruler:** a clear band at eye level, with the rest of the page dimmed. Tap any line to move it there.
- **Ask about this:** select a phrase and ask. Answers never spoil anything beyond what you've read. This needs a free
  Groq key (or Gemini) in Settings.
- No counts of what's stored or read, no streaks, no ratings to give. Read stories don't reopen and you can't skip ahead. What you've read and
  liked stays on the device.

## Sources
Only legal ones: public-domain books from [Standard Ebooks](https://standardebooks.org) (proofread editions of Project
Gutenberg texts) and stories written fresh by the model. Nothing comes from shadow libraries like Z-Library, which
distribute copyrighted books without permission. Goodreads has no public API and forbids scraping, so its ratings are
written into the catalogue by hand. Reddit (r/books, r/printSF) is asked how much a book is discussed when a serial
starts; Reddit often refuses automated requests, and then this simply counts as zero.

## Setup
- **Keys:** `.env` (git-ignored) with `GEMINI_API_KEY=...` and/or `GROQ_API_KEY=...`, the same keys Read uses.
- **Local run:** `python pipeline/build.py` writes today's stories; add `--ahead` for tomorrow's too. Other flags:
  `--genre Horror`, `--classic`, `--date 2026-12-24`, `--force`.
- **Preview:** `python -m http.server 8790 --directory site`, then open http://127.0.0.1:8790.
- **Tuning:** `library/preferences.json` sets genre weights (0 turns a genre off) and `classic_share`.
  `pipeline/catalog.py` lists every book, story and premise.
- **GitHub:** push to a repo named `tale`, add `GEMINI_API_KEY` and `GROQ_API_KEY` as repository secrets, and turn on
  Pages (Settings → Pages → Source: GitHub Actions). The site is then at `https://<you>.github.io/tale/`.
