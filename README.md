# Tale

Add a book file and read it here. Tale keeps it in your library on this device, with its pictures, and opens straight
into the book you were on.

It's a plain web page. On your phone, open it in **Brave**, then ⋮ → **Add to Home screen**.

## Using it
- **Add books:** choose files or drop them in. EPUB, PDF, scans and photos of pages, Kindle (MOBI, AZW3), TXT, HTML, ZIP
  (a web page with its pictures), FB2 and Word. Copy-protected (DRM) files and Kindle's KFX can't be opened.
- **A folder that loads by itself** (on a computer): choose it once in the Library. Whenever Tale is open, any new book file
  in it is added. Brave needs `brave://flags/#file-system-access-api` enabled. `books_downloaded/` here is git-ignored.
- **Pictures** stay pictures, where they belong in the text. The ruler stops on each one.
- **Scans** are read by OCR (Tesseract, English) in the browser, about a second a page on a laptop. What isn't text is cut
  out and kept as a picture. Keep Tale open while it works.
- **Is it real?** After you add one, Tale shows **Real** only if Open Library lists it, your word count makes sense for its
  printed pages, and Gemini sees the book's ending in your copy. Anything wrong or unsure shows **Not real**, with the
  reason; the book is still added. Open Library gets the title and author. If those checks pass, Gemini gets them too, with
  the first 250 words and the last 600.
- **My library** holds up to 50 books, on this device only.
- **Reading:** your place is remembered. A long novel comes a stretch at a time, with **Continue** at the end of each.
- **Line by line:** one notch of the mouse wheel, or an up/down arrow key, moves the reading ruler exactly one line.
- **Word Wise:** small meanings above anything that could make you pause: less common words, old phrases, and who each
  character is (without giving the story away). Select any other word for its dictionary meaning.
- **Stop:** *Not for me* keeps the book so you can pick it up again from History. *Already read it* and **Finished** delete it
  from the device; History remembers it. **Delete** in the library removes it at any time.
- Add the same file on your phone and your laptop, and your place follows you.

## How it works
- `site/import.js` turns any file into sections of text with picture markers; `site/import-pdf.js` does PDFs and scans. Files
  never leave the browser; text and pictures go into its storage.
- `site/vendor/` holds pdf.js (PDF), foliate-js (Kindle) and Tesseract (OCR), with their licences.
- **Word Wise** for an uploaded book comes from the Supabase function `tale-words`, which sends Gemini about 12 pages of text
  at a time while you read. It needs the key as the secret `GEMINI_API_KEY` in the project `read-xp-sync` (Edge Functions,
  Secrets). The same function checks that a book is whole. Without it, the ready-made dictionary `site/search/hints.json` is used (made by `python pipeline/lexicon.py`),
  books aren't checked, and no text leaves the device.

## Lists
The "Already here" books. A list is a file in `lists/`, in reading order: each book's title, year, and where its text is (a Standard Ebooks path,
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
