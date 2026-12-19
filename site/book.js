// Any book from Standard Ebooks or Project Gutenberg -> the app's own form: sections of about 300 words, with "## "
// chapter headings, *italics* and "> " quotes. Also finds a stretch's hard words, for Word Wise.
(function () {
  const ROMAN = /^(?:[IVXLC]+|\d+)\.?$/;
  const count = t => (t.match(/\S+/g) || []).length;
  const tidy = t => t.replace(/\s+/g, " ").trim();
  const type = el => el.getAttribute("epub:type") || "";

  function inline(el) {                                    // an element's text, with italics kept
    let out = "";
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { out += n.data.replace(/\*/g, ""); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName;
      if (tag === "br") { out += " "; continue; }
      if (tag === "a" && /noteref/.test(type(n))) continue;
      const t = inline(n);
      out += (tag === "i" || tag === "em") && t.trim() && !t.includes("*") ? `*${t.trim()}*` : t;
    }
    return out;
  }

  function fromSE(markup) {
    const doc = new DOMParser().parseFromString(markup, "text/html"), SEC = "section, article";
    const all = [...doc.querySelectorAll(SEC)].filter(s => /bodymatter/.test(type(s)) && !s.parentElement.closest(SEC));
    const title = sec => {
      const parts = [...sec.querySelectorAll("h1,h2,h3,h4,h5,h6,header p,hgroup p")].filter(h => h.closest(SEC) === sec).map(h => tidy(h.textContent)).filter(t => t && count(t) <= 12);
      if (parts.length && ROMAN.test(parts[0])) parts[0] = "Chapter " + parts[0].replace(/\.$/, "");
      return parts.join(" · ");
    };
    const blocks = [];
    for (const top of all) {
      let here = null;
      for (const p of top.querySelectorAll("p")) {
        if (p.closest("header, hgroup, figure, table")) continue;
        const t = tidy(inline(p));
        if (!t) continue;
        const sec = p.closest(SEC);
        if (sec !== here) {
          const chain = [];
          for (let s = sec; s; s = s.parentElement?.closest(SEC)) { const x = title(s); if (x) chain.unshift(x); if (s === top) break; }
          if (chain.length) blocks.push("## " + chain.join(" · "));
          here = sec;
        }
        blocks.push((p.closest("blockquote") ? "> " : "") + t);
      }
    }
    return blocks;
  }

  const JUNK = /transcriber|produced from|project gutenberg|copyright|all rights reserved|this ebook|\bvol\. ?\d|\bpp?\. ?\d|^\W*(illustrat|by )/i;
  const DROP = "[class*=pg-boilerplate],[class*=pagenum],[class*=pageno],[class*=transnote],[class*=tnote],[class*=noprint],[class*=footnote],[class~=toc],[class*=caption]," +
    "#pg-header,#pg-footer,#pg-machine-header,#pg-start-separator,#pg-end-separator,script,style,figure,table,sup";
  const CHAPTER = /^(chapter|letter|part|book|volume|act|scene|stave|canto|prologue|introduction|[ivxlc]+\b|\d+\b)/i;
  function fromPG(markup) {
    const doc = new DOMParser().parseFromString(markup, "text/html");
    doc.querySelectorAll(DROP).forEach(el => el.remove());
    const blocks = [];
    let heads = [];
    for (const el of doc.querySelectorAll("p,h1,h2,h3,h4,pre,div.poem,div.poetry,div.stanza,blockquote")) {
      if (el.parentElement.closest("p,pre,div.poem,div.poetry,div.stanza") || el.localName === "blockquote" && el.querySelector("p")) continue;
      const t = tidy(inline(el)), n = count(t), head = /^h\d$/.test(el.localName);
      if (!t || JUNK.test(t.slice(0, 200)) && n < 60) continue;
      if (head) { if (n <= 14) heads.push(t.replace(/\*/g, "")); continue; }
      if (!blocks.length) {                                 // title page, byline, a list of chapters
        const caps = (t.match(/\b[A-Z]{2,}\b/g) || []).length;
        if (n < 12 || caps > n * 0.5) { heads = heads.slice(-1); continue; }
        heads = heads.filter(h => CHAPTER.test(h)).slice(-2);
      }
      if (heads.length) { blocks.push("## " + heads.slice(-3).join(" · ")); heads = []; }
      blocks.push((el.closest("blockquote") ? "> " : "") + t);
    }
    while (blocks.length && (blocks.at(-1).startsWith("## ") || /^\W*(the end|finis|end)\W*$/i.test(blocks.at(-1)))) blocks.pop();
    return blocks;
  }

  function toSections(blocks, size = 300) {
    const secs = []; let cur = [], n = 0;
    const shut = () => { if (cur.length) secs.push(cur.join("\n\n")); cur = []; n = 0; };
    for (const b of blocks) {
      if (b.startsWith("## ") && cur.length) shut();
      cur.push(b); n += count(b);
      if (n >= size && !b.startsWith("## ")) shut();
    }
    if (cur.length && secs.length && n < size * 0.35 && !cur[0].startsWith("## ")) secs[secs.length - 1] += "\n\n" + cur.join("\n\n");
    else shut();
    return secs;
  }

  // id: "se:author/title/translator" or "pg:1342"
  async function fetchBook(id, api) {
    const [src, ref] = [id.slice(0, 2), id.slice(3)];
    const r = src === "se" ? await fetch(`https://standardebooks.org/ebooks/${ref}/text/single-page`)
      : await fetch(`${api.url}/functions/v1/tale-book?n=${encodeURIComponent(ref)}`, { headers: { apikey: api.key } });
    if (!r.ok) throw new Error(r.status === 404 ? "this one has no readable text" : `the book site answered ${r.status}`);
    const blocks = (src === "se" ? fromSE : fromPG)(await r.text()), words = blocks.reduce((a, b) => a + count(b), 0);
    if (words < 100) throw new Error("this one has no readable text");
    return { sections: toSections(blocks), words, glossary: [], done: [] };
  }

  // ── hard words ──
  let COMMON = null, HINTS = {};
  async function loadWords() {
    if (COMMON) return;
    const [c, h] = await Promise.all([fetch("search/common.txt").then(r => r.ok ? r.text() : ""), fetch("search/hints.json").then(r => r.ok ? r.json() : {})]);
    COMMON = new Set(c.split(/\s+/)); HINTS = h;
  }
  const SUFFIX = /(ily|ly|ness|less|ful|fully|ingly|edly|ing|ed|er|est|s)$/;
  function easy(w) {                                        // common, or a form of a common word
    if (COMMON.has(w)) return true;
    if (w.includes("-")) return w.split("-").every(p => !p || COMMON.has(p) || p.length < 3);
    const m = w.match(SUFFIX);
    if (!m) return false;
    const s = w.slice(0, m.index), roots = [s, s + "e", s + "y"];
    if (s.length > 3 && s.at(-1) === s.at(-2)) roots.push(s.slice(0, -1));
    return roots.some(r => r.length >= 3 && COMMON.has(r));
  }
  const tokens = t => new Set(t.match(/(?<![\p{L}’'-])[a-z][a-z-]{3,}(?![\p{L}’'-])/gu) || []);
  const hardWords = (t, skip, max = 130) => COMMON?.size ? [...tokens(t)].filter(w => !skip.has(w) && !easy(w)).slice(0, max) : [];
  const readyHints = (t, skip) => [...tokens(t)].filter(w => Object.hasOwn(HINTS, w) && !skip.has(w)).map(w => ({ word: w, hint: HINTS[w] }));

  window.Book = { fetchBook, loadWords, hardWords, readyHints };
})();
