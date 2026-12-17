# Tale

Fiction to read for pleasure. An AI filter reads public-domain books up to 300 pages and cuts anything that wouldn't
be a pleasure; what's left comes one card at a time with a spoiler-free summary. Swipe right to keep it for reading,
left for later. Nothing is ranked or recommended, and it never says who wrote a book or where it came from.

It's a plain web page. On your phone, open it in **Brave**, then ⋮ → **Add to Home screen**.

## The funnel
1. **Find.** English fiction from [Project Gutenberg](https://www.gutenberg.org), newest first, using the catalogue
   Gutenberg publishes for programs and its mirror for programs. Standard Ebooks and Wikisource are written and can be
   switched on in `pipeline/libraries.py`.
2. **Measure, for free (no AI).** Cut if it's over 300 pages (90,000 words), harder than reading ease 55, or has more
   than 2.2 rare words in every 100. For scale: *The Great Gatsby*, *Alice* and *Dubliners* have under 2;
   *The Scarlet Letter* 2.5 and *Moby-Dick* 3.5.
3. **Judge (AI, 30 books a day, or up to 40 until at least 2 have passed).** Gemini gets the title, the author and
   an excerpt (the opening 6,000 words and 2,000 from the middle), not the whole book. If it knows the book it judges
   all of it from what it knows; if not, it judges the excerpt. It scores five factors from 0 to 10:
   - **Emotional depth**: something real, honestly earned
   - **Storytelling**: distinctive and gripping in idea, structure and voice
   - **Philosophical depth**: leaves you thinking, through the story rather than lectures
   - **Pleasure to read**: light, clear, flowing prose
   - **Craft**: prose, living characters, structure, an ending that lands

   A book passes when the five **average at least 7** and **pleasure is at least 7 on its own**, so dense prose
   never gets through, however admired the book is.
   After changing the bar, `python pipeline/build.py --recheck` reads again the cut books whose scores now pass.
4. **Deck.** What passes gets a spoiler-free summary and word hints (small meanings above rare words) from the same
   answer. Highest rated first (by the average of the five scores).

Once a week, one book the AI cut goes in the deck, marked as cut with the reason, so you can see whether the filter
is too harsh. Every book looked at, its scores and the reason for any cut are in `library/seen.json`.

## Using it
- **Swipe right** (or →): keep it. It goes to **To read** at the top.
- **Swipe left** (or ←): later. It comes back at the end of the queue a month later; swipe it left again and it's
  removed for good. (This is remembered on each device separately.)
- **To read**: open a book, read it in Tale, and tap **Finished** at the end.

## Setup
- **Key:** a free Gemini key from https://aistudio.google.com/apikey. Put it in a `.env` file in this folder as
  `GEMINI_API_KEY=...` for local runs, and as a GitHub secret named `GEMINI_API_KEY` for the daily run.
- **Local run:** `pip install -r requirements.txt`, then `python pipeline/build.py`. `--dry 40` finds and measures 40
  books without the AI or saving anything.
- **Preview:** `python -m http.server 8790 --directory site`, then open http://127.0.0.1:8790.
- **Daily:** GitHub runs it at 06:00 IST, with a backup at 12:00 that only finishes the day's reviews.
- **Tuning:** the factors and the bar are at the top of `pipeline/judge.py`; length, ease and rare words in
  `pipeline/checks.py`.

## Phone and laptop
What you've kept, passed and finished, and your place in a book, sync through the table `tale_progress` in the
Supabase project `read-xp-sync`. That project is paused at the moment, so until it's restored each device keeps its own.
