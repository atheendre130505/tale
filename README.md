# Tale

One good book at a time, from a hand-picked list. Tale opens straight into the book. If you like it, keep reading; if
not, stop it and the next one in the list opens. The first list is **Leo Tolstoy**.

It's a plain web page. On your phone, open it in **Brave**, then ⋮ → **Add to Home screen**.

## Using it
- **Reading:** your place is remembered. A long novel comes a stretch at a time, with **Continue** at the end of each.
- **Word Wise:** small meanings above hard words. Select any other word for its dictionary meaning.
- **Stop this book:** *Not for me* or *Already read it*. The next book opens.
- **History:** what you've finished or stopped. Any book there can be picked up again, at the place you left it.
- Only the book you're on is kept on your device.

## Lists
A list is a file in `lists/`, in reading order: each book's title, year, and where its text is (a Standard Ebooks path,
or a Gutenberg number). Nothing is filtered or rated; being on the list is the choice. To build one:

    pip install -r requirements.txt
    python pipeline/build.py tolstoy

Then push, and GitHub puts it online. The texts are public domain. The build needs a free Gemini key
(https://aistudio.google.com/apikey) in a `.env` file as `GEMINI_API_KEY=...`, only to write the Word Wise meanings. If
Gemini's daily quota runs out, run it again later; it carries on where it stopped.

**Preview:** `python -m http.server 8790 --directory site`, then open http://127.0.0.1:8790.

## Phone and laptop
Your place in each book, and which ones you've finished or stopped, sync through the table `tale_progress` in the
Supabase project `read-xp-sync`; the newest action wins. A preview on localhost never syncs.
