# Tale

Search for a book, tap it, and read it here. Tale finds it on **Standard Ebooks** (about 1,550 carefully edited classics)
or **Project Gutenberg** (about 62,000 English texts), adds it to your library and opens it. Next time, Tale opens
straight into the book you were on.

It's a plain web page. On your phone, open it in **Brave**, then ⋮ → **Add to Home screen**.

## Using it
- **Search:** a title, an author, or both; small spelling slips are fine. Only books whose copyright has ended are there.
- **My library**, on the search page, is every book you've started.
- **Reading:** your place is remembered. A long novel comes a stretch at a time, with **Continue** at the end of each.
- **Line by line:** one notch of the mouse wheel, or an up/down arrow key, moves the reading ruler exactly one line.
- **Word Wise:** small meanings above anything that could make you pause: less common words, old phrases, and who each
  character is (without giving the story away). Select any other word for its dictionary meaning.
- **Stop:** *Not for me* or *Already read it*. It leaves your library and goes to History.
- **History:** what you've finished or stopped. Any book there can be picked up again, at the place you left it.
- The ten latest books you're reading are kept on your device, so they open without a connection.

## How a searched book gets here
- The catalogue is `site/search/books.tsv`, made by `python pipeline/catalogue.py`; run it now and then for new books.
- `site/book.js` loads the text. Standard Ebooks allows that directly; Gutenberg doesn't, so a small function on the
  Supabase project `read-xp-sync` (`tale-book`) passes its pages on.
- **Word Wise** for a searched book comes from the function `tale-words`, which asks Gemini for a part at a time while you
  read. It needs the key as the secret `GEMINI_API_KEY` in that Supabase project (Edge Functions, Secrets). Without it, or
  until it answers, the ready-made dictionary `site/search/hints.json` is used (made by `python pipeline/lexicon.py`).

## Lists
The "Picked for you" books. A list is a file in `lists/`, in reading order: each book's title, year, and where its text is (a Standard Ebooks path,
or a Gutenberg number). Nothing is rated; being on the list is the choice. For now, books over 250 pages are left out.
The list you build is the one Tale shows; a paused list keeps its books and your places. To build one:

    pip install -r requirements.txt
    python pipeline/build.py short-classics

Then push, and GitHub puts it online. The texts are public domain. The build needs a free Gemini key
(https://aistudio.google.com/apikey) in a `.env` file as `GEMINI_API_KEY=...`, only to write the Word Wise meanings. If
Gemini's daily quota runs out, run it again later; it carries on where it stopped.

**Preview:** `python -m http.server 8790 --directory site`, then open http://127.0.0.1:8790.

## Phone and laptop
Your place in each book, and which ones you've finished or stopped, sync through the table `tale_progress` in the
Supabase project `read-xp-sync`; the newest action wins. A preview on localhost never syncs.
