// A book file -> the app's own form: sections of text with the pictures in their places. Everything happens in the
// browser; the file is never sent anywhere. EPUB, MOBI/AZW3 (vendor/mobi.js, from foliate-js), PDF and scans
// (import-pdf.js), TXT, HTML, ZIP, FB2, DOCX.
(function () {
  const ROMAN = /^(?:[IVXLC]+|\d+)\.?$/;
  const CHAPTER = /^(chapter|letter|part|book|volume|act|scene|stave|canto|section|prologue|epilogue|introduction|preface)\b|^(?:[IVXLC]+|\d{1,3})\.?(\s|$|[—–:-])/i;
  const TITLED = /^(chapter|part|book|stave|canto|letter)\s+([ivxlc]+|\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|the first|the last)\b/i;
  const JUNK = /transcriber.s? note|produced from|project gutenberg|all rights reserved|this ebook|^\W*\[illustration/i;
  const FRONT = /copyright|©|\bisbn\b|published by|first published|printed in|\bvol\. ?\d|^\W*(by|for|to) /i;
  const count = t => (t.match(/\S+/g) || []).length;
  const tidy = t => t.replace(/[\u00ad\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const BR = "\ue000";                                   // a line break that matters; md.js turns it into one
  class Oops extends Error {}                              // a reason worth telling the reader

  // ── unzipping (EPUB, DOCX and ZIP are all zip files) ──
  async function unzip(file) {
    const b = new Uint8Array(await file.arrayBuffer()), v = new DataView(b.buffer);
    let e = b.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Oops("the file looks damaged");
    const files = new Map(), td = new TextDecoder();
    let p = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i > 0 && v.getUint32(p, true) === 0x02014b50; i--) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), full = v.getUint32(p + 24, true);
      const nl = v.getUint16(p + 28, true), off = v.getUint32(p + 42, true), locked = v.getUint16(p + 8, true) & 1;
      const name = td.decode(b.subarray(p + 46, p + 46 + nl));
      const bytes = async () => {
        if (locked) throw new Oops("it's locked with a password");
        const at = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), raw = b.subarray(at, at + size);
        if (method === 0) return raw;
        if (method !== 8) throw new Oops("it's packed in a way I can't open");
        return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
      };
      files.set(name, { name, full, bytes, text: async () => decode(await bytes()) });
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return files;
  }
  function decode(bytes) {                                 // UTF-8 or UTF-16 when it is, otherwise old Windows text
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { }
    const said = new TextDecoder("latin1").decode(bytes.subarray(0, 2000)).match(/(?:charset|encoding)\s*=\s*["']?([\w-]+)/i)?.[1];
    try { return new TextDecoder(!said || /utf-?8/i.test(said) ? "windows-1252" : said).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
  }

  // ── web pages (EPUB chapters, HTML, Kindle) -> a list of {head, text} and {src} for pictures ──
  const DROP = "[class*=pg-boilerplate],[class*=pagenum],[class*=pageno],[class*=pagebreak],[class*=transnote],[class*=tnote],[class*=noprint],[class~=footnote],[class~=footnotes],[class~=toc]," +
    "#pg-header,#pg-footer,#pg-machine-header,#pg-start-separator,#pg-end-separator,script,style,nav,sup,[hidden],[role=doc-pagebreak],[role=doc-toc],[role=doc-endnotes]";
  const BLOCKS = "p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,div,section,article,aside,main,header,footer,hgroup,ul,ol,dl,dt,dd,center,figure,figcaption,hr,table,caption,thead,tbody,tfoot,tr";
  const isBlock = new Set(BLOCKS.split(","));
  const typeOf = el => `${el.getAttribute("epub:type") || ""} ${el.getAttribute("role") || ""}`;
  const SKIP = /titlepage|imprint|colophon|copyright|\btoc\b|landmarks|\blo[itvb]\b|endnotes|footnotes|rearnotes|bibliography|index\b|other-credits|errata/i;
  const letterPic = n => /^[^\p{L}\p{N}]{0,2}\p{L}{1,2}[^\p{L}\p{N}]{0,2}$/u.test((n.getAttribute("alt") || "").trim());   // a decorated first letter

  function inline(nodes) {
    let out = "";
    for (const n of nodes) {
      if (n.nodeType === 3 || n.nodeType === 4) { out += n.data.replace(/\*/g, ""); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName.toLowerCase();
      if (tag === "br") { out += BR; continue; }
      if (tag === "img") { if (letterPic(n)) out += n.getAttribute("alt").trim(); continue; }
      if (tag === "svg") continue;
      if ((tag === "td" || tag === "th") && out.trim() && n.textContent.trim()) out += " · ";   // a table's row is read as one line
      if (tag === "a" && (/noteref/.test(typeOf(n)) || /^\W{0,2}\d{1,3}\W{0,2}$/.test(n.textContent))) continue;   // footnote marks
      const t = inline(n.childNodes);
      out += (tag === "i" || tag === "em") && t.trim() && !t.includes("*") ? `${/^\s/.test(t) ? " " : ""}*${t.trim()}*${/\s$/.test(t) ? " " : ""}` : t;
    }
    return out;
  }
  function fromDoc(doc, out = []) {
    doc.querySelectorAll(DROP).forEach(el => el.remove());
    const push = (nodes, el) => {
      const raw = tidy(inline(nodes).replace(/\n/g, " ")), lines = raw.split(BR).length;
      if (lines > 3 || lines > 2 && el.closest("[class*=poe],[class*=verse],[class*=stanza]")) {   // a poem, an address: its lines stay lines
        const verses = raw.split(/(?: *\ue000 *){2,}/).map(v => v.split(BR).map(tidy).filter(Boolean).map(l => (l.match(/\*/g) || []).length % 2 ? l.replace(/\*/g, "") : l).join(BR)).filter(v => /[\p{L}\p{N}]/u.test(v));
        for (const v of verses) out.push({ head: false, text: (el.closest("blockquote") ? "> " : "") + v });
        pics(nodes); return;
      }
      const t = tidy(raw.split(BR).join(" ")), n = count(t), links = nodes.flatMap(x => x.nodeType !== 1 ? [] : [...(x.matches("a[href]") ? [x] : x.querySelectorAll("a[href]"))]);
      const listed = links.length && n < 25 && tidy([...links].map(a => a.textContent).join(" ")).length > t.length * (el.closest("table") ? 0 : .7);   // a line of a contents list
      if (t && /[\p{L}\p{N}]/u.test(t) && !listed) {
        const cls = `${el.getAttribute?.("class") || ""} ${el.parentElement?.getAttribute("class") || ""}`, note = !!el.closest("figcaption,[class*=caption]");
        const head = !note && n <= 16 && (!!el.closest("h1,h2,h3,h4,h5,h6,header,hgroup") || /chap(ter)?[-_ ]?(title|head|num)|heading/i.test(cls) || TITLED.test(t) && n <= 10);
        const bare = t.replace(/\*/g, "");
        out.push({ head, text: head ? bare : note ? `*${bare}*` : (el.closest("blockquote") ? "> " : "") + t });
      }
      pics(nodes);
    };
    const pics = nodes => {
      for (const x of nodes) if (x.nodeType === 1) for (const g of x.matches("img,svg") ? [x] : x.querySelectorAll("img,svg")) {
        if (g.localName === "img") { if (!letterPic(g) && g.getAttribute("src")) out.push({ src: g.getAttribute("src") }); continue; }
        const inner = g.querySelector("image"), href = inner && (inner.getAttribute("xlink:href") || inner.getAttribute("href"));
        out.push({ src: href || "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(g)) });
      }
    };
    (function walk(el) {
      if (SKIP.test(el.getAttribute("epub:type") || "") && /^(section|div|article|body|aside)$/i.test(el.localName)) return;
      if (el.localName === "pre") { for (const t of el.textContent.split(/\n\s*\n/)) push([doc.createTextNode(t)], el); return; }
      let run = [];
      const flush = () => { if (run.length) push(run, el); run = []; };
      for (const n of el.childNodes) {
        if (n.nodeType === 1 && n.localName !== "svg" && (isBlock.has(n.localName.toLowerCase()) || n.querySelector(BLOCKS))) { flush(); walk(n); }
        else run.push(n);
      }
      flush();
    })(doc.body || doc.documentElement);
    return out;
  }
  const html = t => new DOMParser().parseFromString(t.replace(/<(title|script|style|a|i|b|em|span|div|p)(\s[^<>]*)?\/>/gi, "<$1$2></$1>"), "text/html");   // XHTML's <a/> would swallow the page

  // ── pictures ──
  async function shrink(blob) {                            // measured, and no larger than a screen needs
    const url = URL.createObjectURL(blob);
    try {
      const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });   // not decode(): a hidden page puts that off
      const w = im.naturalWidth || 800, h = im.naturalHeight || 600, svg = /svg/.test(blob.type);
      if (w < 70 || h < 50 || w / h > 12 || h / w > 12) return null;     // rules, bullets and other decorations
      const k = Math.min(1, 1600 / Math.max(w, h));
      if (svg || k === 1 && blob.size < 600000) return { blob, w, h };
      const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
      return { blob: await new Promise(r => c.toBlob(r, "image/jpeg", .86)), w: c.width, h: c.height };
    } catch { return null; } finally { URL.revokeObjectURL(url); }
  }
  const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", avif: "image/avif" };
  const mime = name => MIME[name.split(".").pop().toLowerCase()] || "";
  async function pictures(items, get) {                    // {src} -> {pic}, each different picture once
    const done = new Map(), uses = new Map();
    for (const i of items) if (i.src) uses.set(i.src, (uses.get(i.src) || 0) + 1);
    let lost = 0;
    for (const i of items) {
      if (!i.src) continue;
      if (!done.has(i.src)) {
        let blob = null;
        try { blob = /^(data|blob):/.test(i.src) ? await (await fetch(i.src)).blob() : await get?.(i.src); } catch { }
        if (!blob) lost++;
        const p = blob && await shrink(blob);
        done.set(i.src, p && !(uses.get(i.src) > 3 && p.h < 200) ? p : null);   // the same small picture again and again: an ornament
      }
      i.pic = done.get(i.src);
    }
    return lost;
  }

  // ── the list -> blocks: past the title page, headings joined, cut where the book ends ──
  function assemble(items) {
    const from = items.findIndex(i => /^\W*START OF TH(E|IS) PROJECT GUTENBERG/i.test(i.text || "")), to = items.findIndex(i => /^\W*END OF TH(E|IS) PROJECT GUTENBERG/i.test(i.text || ""));
    if (from >= 0 || to >= 0) items = items.filter((i, n) => n > from && (to < 0 || n < to) || n < from && i.pic);   // Gutenberg's own pages, kept as plain text in old Kindle files
    const blocks = [], pics = [];
    const mark = p => { let n = pics.indexOf(p); if (n < 0) n = pics.push(p) - 1; return `![${n}|${p.w}x${p.h}]`; };
    let heads = [], early = [], begun = false;
    for (const { head, text, pic, src } of items) {
      if (pic) { if (begun) blocks.push(mark(pic)); else early.push(pic); continue; }
      if (src || !text) continue;
      const n = count(text);
      if (n < 60 && JUNK.test(text.slice(0, 200))) continue;
      if (head) { if (/^(table of )?contents$|^list of (the )?(plates|illustrations|figures)/i.test(text)) continue; heads.push(ROMAN.test(text) ? "Chapter " + text.replace(/\.$/, "") : text); continue; }
      if (!begun) {
        const caps = (text.match(/\b[A-Z]{2,}\b/g) || []).length, named = heads.some(h => CHAPTER.test(h));
        if (n < 60 && FRONT.test(text) && !named || n < (named ? 2 : 12) || n > 6 && caps > n * .5) { if (!named) heads = heads.slice(-1); continue; }
        heads = heads.filter(h => CHAPTER.test(h)).slice(-2);
        if (heads.length > 1 && heads.every(h => /^(chapter|[ivxlc\d]+\b)/i.test(h))) heads.shift();   // the end of a contents list
        begun = true;
        for (const p of early.length > 3 ? [early[0], ...early.slice(-2)] : early) blocks.push(mark(p));   // the cover, a frontispiece
      }
      if (heads.length) { blocks.push("## " + [...new Set(heads.slice(-3))].join(" · ")); heads = []; }
      blocks.push(text);
    }
    if (!begun) for (const p of early) blocks.push(mark(p));
    while (blocks.length && (blocks.at(-1).startsWith("## ") || /^\W*(the end|finis|end|table of contents|contents)\W*$/i.test(blocks.at(-1)))) blocks.pop();
    return { blocks, pics };
  }

  // ── each format ──
  const NAME = t => { const m = tidy(t).match(/^([^,;]+), ([^,;]+?)(?:, (?:b\. |d\. )?\d{4}.*)?$/); return m && !/\b(jr|sr|and|inc)\b/i.test(m[2]) ? `${m[2].replace(/\s*\(.*\)/, "")} ${m[1]}` : tidy(t); };   // "Christie, Agatha, 1890-1976"
  const TITLE = t => tidy((t || "").replace(/&#10;/g, "\n").split(/\s+\/\s+|\n/).find(x => x.trim()) || "");   // without "/ Illustrated by…"
  const PGNAME = t => tidy((t || "").replace(/^the project gutenberg e?book of\s+/i, "").replace(/\s*\|\s*project gutenberg.*$/i, ""));
  async function fromHTML(text, get) {
    const doc = html(text), m = n => doc.querySelector(`meta[name="${n}" i]`)?.content;
    let title = PGNAME(m("dc.title") || m("dcterms.title") || doc.title), author = m("dc.creator") || m("dcterms.creator") || m("author") || "";
    const by = !author && title.match(/^(.*),? by ([^,]+)$/i);
    if (by) [title, author] = [by[1].replace(/,$/, ""), by[2]];
    const items = fromDoc(doc), lost = await pictures(items, get);
    return { title, author, items, note: lost ? `${lost === 1 ? "Its picture isn't" : "Its pictures aren't"} inside the HTML file; the EPUB or ZIP version has them.` : "" };
  }

  function fromTXT(text) {
    text = text.replace(/\r\n?/g, "\n").replace(/\ufeff/g, "");
    const top = text.slice(0, 4000), title = tidy(top.match(/^Title:\s*(.+(?:\n[ \t]+.+)*)/m)?.[1] || ""), author = tidy(top.match(/^Author:\s*(.+)/m)?.[1] || "");
    text = text.replace(/^[\s\S]*?\*\*\*\s*START OF TH(?:E|IS) PROJECT GUTENBERG[^\n]*\n/i, "").replace(/\*\*\*\s*END OF TH(?:E|IS) PROJECT GUTENBERG[\s\S]*$/i, "");
    const lines = text.split("\n"), blank = lines.filter(l => !l.trim()).length;
    const items = [];
    for (const raw of blank > lines.length * .05 ? text.split(/\n[ \t]*\n+/) : lines) {   // no empty lines: each line is a paragraph
      const md = raw.match(/^\s*#{1,6}\s+(.*)/), t = tidy(md ? md[1] : raw.replace(/\*/g, "").replace(/(^|[\s"“(])_([^_]+)_/g, "$1*$2*")), n = count(t);
      if (!t || !/[\p{L}\p{N}]/u.test(t)) continue;
      const loud = n <= 12 && /[A-Z]{2}/.test(t) && t === t.toUpperCase() && !/[!?,;]["”]?$/.test(t);
      items.push({ head: !!md || n <= 14 && TITLED.test(t) || loud || ROMAN.test(t), text: t });
    }
    return { title, author, items };
  }

  async function fromEPUB(files) {
    const xml = async n => { const f = files.get(n); return f && new DOMParser().parseFromString(await f.text(), "application/xml"); };
    const all = (doc, tag) => [...doc.getElementsByTagNameNS("*", tag)];
    const enc = await xml("META-INF/encryption.xml");
    if (files.has("META-INF/rights.xml") || enc && all(enc, "EncryptionMethod").some(m => !/obfuscation|\/RC$/.test(m.getAttribute("Algorithm")))) throw new Oops("it's copy-protected (DRM), so only the shop's own app can open it");
    const box = await xml("META-INF/container.xml"), opfName = box && all(box, "rootfile")[0]?.getAttribute("full-path") || [...files.keys()].find(n => n.endsWith(".opf"));
    const opf = opfName && await xml(opfName);
    if (!opf) throw new Oops("the file looks damaged");
    const path = (href, from) => decodeURIComponent(new URL(href, new URL(from.split("/").map(encodeURIComponent).join("/"), "http://x/")).pathname.slice(1));
    const items = new Map(all(opf, "item").map(i => [i.getAttribute("id"), { name: path(i.getAttribute("href") || "", opfName), type: i.getAttribute("media-type") || "", props: i.getAttribute("properties") || "" }]));
    const labels = new Map();                              // chapter names from the book's own contents, for chapters without one
    try {
      const nav = [...items.values()].find(i => /\bnav\b/.test(i.props)), ncx = [...items.values()].find(i => /ncx/.test(i.type));
      const add = (href, from, t) => { const n = path(href, from); if (!labels.has(n)) labels.set(n, tidy(t)); };
      if (nav) html(await files.get(nav.name).text()).querySelectorAll("nav a[href]").forEach(a => add(a.getAttribute("href"), nav.name, a.textContent));
      else if (ncx) for (const np of all(await xml(ncx.name), "navPoint")) add(all(np, "content")[0].getAttribute("src"), ncx.name, all(np, "text")[0].textContent);
    } catch { }
    const out = [];
    for (const ref of all(opf, "itemref")) {
      const it = items.get(ref.getAttribute("idref")), f = it && files.get(it.name);
      if (!f || !/html|xml/.test(it.type) || /\bnav\b/.test(it.props)) continue;
      const doc = html(await f.text());
      if (SKIP.test(doc.body?.getAttribute("epub:type") || "")) continue;
      const part = fromDoc(doc), label = labels.get(it.name), words = part.reduce((n, x) => n + count(x.text || ""), 0);
      part.forEach(x => { if (x.src && !/^data:/.test(x.src)) try { x.src = path(x.src, it.name); } catch { } });
      const shown = part.filter(x => x.src);
      if (words < 10 && shown.length && shown.every(x => out.some(o => o.src === x.src))) continue;   // a page that only repeats a picture
      if (words < 400 && /(cover|title-?page|copyright|contents|\btoc|imprint|colophon|halftitle)/i.test(it.name.split("/").pop())) { out.push(...part.filter(x => x.src && !/svg\+xml/.test(x.src))); continue; }
      if (ref.getAttribute("linear") === "no") continue;
      if (label && count(label) <= 12 && words > 60 && !part.some(x => x.head) && !/^(cover|title page|copyright|contents)/i.test(label)) part.unshift({ head: true, text: label });
      out.push(...part);
    }
    await pictures(out, async n => files.has(n) ? new Blob([await files.get(n).bytes()], { type: mime(n) }) : null);
    return { title: tidy(all(opf, "title")[0]?.textContent || ""), author: tidy(all(opf, "creator").map(c => c.textContent).slice(0, 2).join(" and ")), items: out };
  }

  async function fromMOBI(file) {
    const first = new DataView(await file.slice(0, 82).arrayBuffer()).getUint32(78);
    if (new DataView(await file.slice(first, first + 16).arrayBuffer()).getUint16(12)) throw new Oops("it's copy-protected (DRM), so only a Kindle can open it");
    const [{ MOBI }, { unzlibSync }] = await Promise.all([import("./vendor/mobi.js"), import("./vendor/fflate.js")]);
    const book = await new MOBI({ unzlib: unzlibSync }).open(file), items = [];
    for (const s of book.sections) {                       // load() gives the chapter with its pictures as blob: links
      try { fromDoc(html(await (await fetch(await s.load())).text()), items); } catch (e) { console.warn(e); }
    }
    await pictures(items);
    book.destroy?.();
    const m = book.metadata || {}, name = x => typeof x === "string" ? x : x?.name || "";
    return { title: tidy(name(m.title)), author: tidy([].concat(m.author || []).map(name).slice(0, 2).join(" and ")), items };
  }

  async function fromFB2(text) {
    const d = new DOMParser().parseFromString(text, "application/xml"), q = (t, el = d) => [...el.getElementsByTagNameNS("*", t)], items = [];
    const a = q("author")[0], who = a ? ["first-name", "middle-name", "last-name"].map(n => q(n, a)[0]?.textContent).filter(Boolean).join(" ") : "";
    const pics = new Map(q("binary").map(b => [b.getAttribute("id"), `data:${b.getAttribute("content-type") || "image/jpeg"};base64,${b.textContent.replace(/\s+/g, "")}`]));
    for (const body of q("body")) {
      if (/notes/i.test(body.getAttribute("name") || "")) continue;
      for (const p of body.querySelectorAll("p, v, image")) {
        if (p.localName === "image") { const s = pics.get([...p.attributes].find(x => x.localName === "href")?.value.slice(1)); if (s) items.push({ src: s }); continue; }
        const t = tidy(inline([...p.childNodes].map(n => { if (n.localName === "emphasis") { const i = document.createElement("i"); i.textContent = n.textContent; return i; } return n; })));
        if (t) items.push({ head: !!p.closest("title") && count(t) <= 16, text: t });
      }
    }
    await pictures(items);
    return { title: tidy(q("book-title")[0]?.textContent || ""), author: tidy(who), items };
  }

  async function fromDOCX(files) {
    const parse = async n => files.has(n) ? new DOMParser().parseFromString(await files.get(n).text(), "application/xml") : null, q = (el, t) => el ? [...el.getElementsByTagNameNS("*", t)] : [];
    const d = await parse("word/document.xml"), core = await parse("docProps/core.xml"), rels = await parse("word/_rels/document.xml.rels"), items = [];
    const where = new Map(q(rels, "Relationship").map(r => [r.getAttribute("Id"), "word/" + r.getAttribute("Target").replace(/^\/?word\//, "")]));
    for (const p of q(d, "p")) {
      const t = tidy(q(p, "r").map(r => {
        const s = [...r.children].map(c => c.localName === "t" ? c.textContent : /^(br|tab)$/.test(c.localName) ? " " : "").join("").replace(/\*/g, "");
        return s.trim() && q(r, "i").length ? `*${s.trim()}*${/\s$/.test(s) ? " " : ""}` : s;
      }).join("").replace(/\*\*/g, ""));
      const named = /heading|title/i.test(q(p, "pStyle")[0]?.getAttribute("w:val") || ""), n = count(t);
      if (t) items.push({ head: n <= 16 && (named || TITLED.test(t) && n <= 10), text: named ? t.replace(/\*/g, "") : t });
      for (const b of q(p, "blip")) { const s = where.get(b.getAttribute("r:embed")); if (s) items.push({ src: s }); }
    }
    await pictures(items, async n => files.has(n) ? new Blob([await files.get(n).bytes()], { type: mime(n) }) : null);
    return { title: tidy(q(core, "title")[0]?.textContent || ""), author: tidy(q(core, "creator")[0]?.textContent || ""), items };
  }

  async function open(file, say) {
    const name = file.name.toLowerCase(), b = new Uint8Array(await file.slice(0, 1024).arrayBuffer()), ascii = String.fromCharCode(...b);
    if (!b.length) throw new Oops("the file is empty");
    if (ascii.includes("%PDF-")) return ImportPDF.fromPDF(file, say);
    if (/^\xff\xd8\xff|^\x89PNG|^RIFF....WEBP/.test(ascii)) return ImportPDF.fromPhoto(file, say);
    if (ascii.slice(60, 68) === "BOOKMOBI") return fromMOBI(file);
    if (ascii.startsWith("PK")) {
      const files = await unzip(file), names = [...files.keys()].filter(n => !/__MACOSX|\/\./.test(n));
      if (files.has("META-INF/container.xml") || names.some(n => n.endsWith(".opf"))) return fromEPUB(files);
      if (files.has("word/document.xml")) return fromDOCX(files);
      const best = re => names.filter(n => re.test(n)).sort((x, y) => files.get(y).full - files.get(x).full)[0];
      const page = !best(/\.(epub|mobi|azw3|pdf)$/i) && best(/\.x?html?$/i);
      if (page) {                                          // a web page with its pictures beside it, as Gutenberg packs them
        return fromHTML(await files.get(page).text(), async src => {
          const n = decodeURIComponent(new URL(src, new URL(page, "http://x/")).pathname.slice(1));
          return files.has(n) ? new Blob([await files.get(n).bytes()], { type: mime(n) }) : null;
        });
      }
      const inner = best(/\.(epub|mobi|azw3|pdf)$/i) || best(/\.(txt|fb2)$/i);
      if (!inner) throw new Oops("there's no book inside this ZIP");
      return open(new File([await files.get(inner).bytes()], inner.split("/").pop()), say);
    }
    if (ascii.startsWith("CONT") || /\.kfx$/.test(name)) throw new Oops("the newest Kindle format (KFX) can't be opened. Choose AZW3, MOBI or EPUB");
    if (b.slice(0, 300).some(c => c === 0) && !(b[0] >= 0xfe) || ascii.startsWith("{\\rtf")) throw new Oops("I can't read this kind of file. Try EPUB, PDF, MOBI, AZW3, TXT or HTML");
    const text = decode(new Uint8Array(await file.arrayBuffer())), start = text.slice(0, 3000);
    if (/<FictionBook/i.test(start)) return fromFB2(text);
    if (/\.x?html?$/.test(name) || /<(!doctype html|html|body|head)\b/i.test(start)) return fromHTML(text);
    return fromTXT(text);
  }

  // file -> {id, title, author, words, sections, pics, note}. The id comes from the text, so the same file is the same
  // book on every device.
  async function importFile(file, say = () => { }) {
    let got;
    try { got = await open(file, say); }
    catch (e) { if (e instanceof Oops) throw e; console.error(e); throw new Oops("the file couldn't be read"); }
    const { blocks, pics } = assemble(got.items), words = blocks.reduce((n, b) => n + (b.startsWith("![") ? 0 : count(b)), 0);
    if (words < 30 && !pics.length) throw new Oops("I couldn't find any text in it");
    const sections = Book.toSections(blocks);
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sections.join("\n\n"))));
    const named = file.name.replace(/\.(kepub\.)?[a-z0-9]{2,5}$/i, "").replace(/[_+]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\S+$/, t => t.replace(/[-.]+/g, " "));
    return { id: "up-" + [...h.slice(0, 10)].map(x => x.toString(16).padStart(2, "0")).join(""), title: (TITLE(got.title) || named || "Untitled").slice(0, 150), author: NAME(got.author || "").slice(0, 80), words, sections, pics, note: got.note || "" };
  }
  window.Import = { importFile, open, Oops, tidy, count, TITLED, ROMAN };
})();
