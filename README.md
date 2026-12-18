# Tale

Fiction to read for pleasure. Every day, 30 random public-domain novels and stories up to 300 pages appear in
**Discover** with their genre, page count and a spoiler-free summary. Nothing is rated or ranked: you read the
summaries and add the ones you want to **My library**, then read them there. It never says who wrote a book.

It's a plain web page. On your phone, open it in **Brave**, then ⋮ → **Add to Home screen**.

## How the 30 are chosen
1. **Find.** English fiction from [Project Gutenberg](https://www.gutenberg.org)'s catalogue, in a random order that
   changes every day. A book that has been shown once doesn't come round again.
2. **Length, for free (no AI).** Left out if it's over 300 pages (90,000 words). Nothing else is filtered.
3. **Summary.** Open Library's description of the book (matched by its Gutenberg number), trimmed to a few sentences.
   When it has none, Gemini writes one from the book's opening. Either way the summary stops at the opening setup:
   one that looks as if it gives away more is rewritten, and a book whose summary still does is left out.
   Gemini also names the genre and picks word hints (small meanings above hard words in the reader).

Every book looked at, and why any was left out, is in `library/seen.json`.

## Using it
- **Discover**: today's 30, with genre, pages and reading time. **Add to library** for the ones you want.
  **Not for me** hides a book.
- **My library**: up to 50 books, kept on your device so they stay readable after they leave Discover. When it's
  full, Discover says so until you finish or delete one. **Read** opens a book in Tale. **Finished** deletes it from
  the device and lists it in **History**. **Delete** (for a book you dislike) removes it for good, without History.
- **History**: every book you've finished, with the date.

## Setup
- **Key:** a free Gemini key from https://aistudio.google.com/apikey. Put it in a `.env` file in this folder as
  `GEMINI_API_KEY=...` for local runs, and as a GitHub secret named `GEMINI_API_KEY` for the daily run.
- **Local run:** `pip install -r requirements.txt`, then `python pipeline/build.py`. `--dry 40` finds and measures 40
  books without the AI or saving anything.
- **Preview:** `python -m http.server 8790 --directory site`, then open http://127.0.0.1:8790.
- **Daily:** GitHub runs it at 06:00 IST, with a backup at 12:00 that only finishes the day's 30.
- **Tuning:** length, ease and rare words in `pipeline/checks.py`; the summary rules in `pipeline/describe.py`.

## Phone and laptop
What you've added and finished, and your place in a book, sync through the table `tale_progress` in the
Supabase project `read-xp-sync`. That project is paused at the moment, so until it's restored each device keeps its own.
