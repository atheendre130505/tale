// Shared by the uploader and the reader: cutting a book into sections of about 300 words, and finding hard words for
// Word Wise.
(function () {
  const count = t => t.startsWith("![") ? 40 : (t.match(/\S+/g) || []).length;   // a picture takes up some room too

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

  window.Book = { toSections, loadWords, knows: w => !!COMMON?.has(w), dialect: w => Object.hasOwn(HINTS, w), isCommon: w => !COMMON?.size || easy(w) || Object.hasOwn(HINTS, w), hardWords, readyHints };
})();
