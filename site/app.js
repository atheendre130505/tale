// Tale — search for a book on Project Gutenberg or Standard Ebooks and read it here, one book at a time. It opens
// straight into the book you're on. What you've read or stopped is in History, where any book can be picked up again.
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const I = {   // line icons (no emoji anywhere)
  back: '<svg viewBox="0 0 20 20" width="20" height="20"><path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  gear: '<svg viewBox="0 0 20 20" width="20" height="20"><path d="M3.5 6h8M15.5 6h1M3.5 14h1M8.5 14h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="13.5" cy="6" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="6.5" cy="14" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  up: '<svg viewBox="0 0 20 20" width="18" height="18"><path d="M10 15.5v-11M5 9.5l5-5 5 5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  down: '<svg viewBox="0 0 20 20" width="16" height="16"><path d="M10 4.5v11M15 10.5l-5 5-5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  right: '<svg viewBox="0 0 20 20" width="18" height="18"><path d="M4.5 10h11M10.5 5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  x: '<svg viewBox="0 0 20 20" width="14" height="14"><path d="M5 5l10 10M15 5 5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
const KEEP_DAYS = 30;          // for places in the old daily issues, whose keys start with a date

// ───────── storage (device only) ─────────
const DEF = { settings: { fs: 19, awake: true, rulerPos: 0.3 }, progress: {} };
let S;
try { const raw = JSON.parse(localStorage.getItem("tale") || "{}");
      S = { ...structuredClone(DEF), ...raw, settings: { ...DEF.settings, ...(raw.settings || {}) } }; }
catch { S = structuredClone(DEF); }
const save = () => { try { localStorage.setItem("tale", JSON.stringify(S)); } catch {} };
addEventListener("storage", e => { if (e.key === "tale") try { const o = JSON.parse(e.newValue || "{}"); Object.assign(S.progress, o.progress || {}); } catch {} });
const dayKey = t => new Date(t).toLocaleDateString("en-CA");
(function prune() {                                        // forget stories older than a month
  const cut = dayKey(Date.now() - KEEP_DAYS * 864e5);
  for (const k of Object.keys(S.progress)) if (k.slice(0, 10) < cut) { delete S.progress[k]; }
})();

// ───────── look: always dark, serif, with word hints and the reading ruler ─────────
function applySettings() {
  const st = S.settings, r = document.documentElement;
  r.dataset.theme = "dark"; r.dataset.font = "source";
  r.style.setProperty("--fs", st.fs + "px");
  document.body.classList.add("ruler-on", "hints");
  $('meta[name="theme-color"]').setAttribute("content", getComputedStyle(r).getPropertyValue("--bg").trim() || "#faf9f5");
  setRulerTop();
}

let lock = null;   // keep the screen on while reading
async function wake(on) {
  try {
    if (on && S.settings.awake && "wakeLock" in navigator && !lock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => (lock = null)); }
    if (!on && lock) { await lock.release(); lock = null; }
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return leaving();
  if (document.body.classList.contains("reading")) wake(true);
  sync.check();
});

// ───────── phone and laptop in step ─────────
// A small database (Supabase project "read-xp-sync", Tale's own tables) keeps every device in step, with no setup:
// for each book, exactly where you are in it and whether you finished or stopped it. Each device sends
// its changes within a few seconds, checks for the other's every 15 s while open and at once when you come back to it.
// The server merges: the newer place wins. The key is Supabase's public site key, meant to live in page code: it
// can read, and write only through that merge.
const SB = "https://nnaurcreujedzmehadom.supabase.co", SBK = "sb_publishable_65MKC44yF7_IlH10WgmLnA_WjbQo9kP";
const sig = x => JSON.stringify([!!x.done, x.at || 0, x.place || null, x.t || 0]);
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);   // a preview must never touch the real record
const sync = {
  since: "", sent: {}, timer: null, busy: null, dirty: false,
  hdr: { apikey: SBK },
  rows() { return Object.entries(S.progress).map(([key, p]) => ({ key, done: !!p.done, at: p.at || 0, place: p.place || null, t: p.t || 0 })); },
  async pull() {
    if (LOCAL) return false;
    if (this.busy) await this.busy.catch(() => {});
    const q = this.since ? `&updated_at=gt.${encodeURIComponent(this.since)}` : "";
    const r = await fetch(`${SB}/rest/v1/tale_progress?select=key,done,at,place,t,updated_at&order=updated_at.asc${q}`, { cache: "no-store", headers: this.hdr });
    if (!r.ok) throw new Error(`sync ${r.status}`);
    const cut = dayKey(Date.now() - KEEP_DAYS * 864e5);
    let changed = false;
    for (const x of await r.json()) {
      if (x.updated_at > this.since) this.since = x.updated_at;
      this.sent[x.key] = sig(x);                               // the server has this already
      if (x.key.slice(0, 10) < cut) continue;
      const l = S.progress[x.key];
      if (!l) { S.progress[x.key] = { done: x.done, at: x.at, place: x.place, t: x.t }; changed = true; continue; }
      if (x.done && !l.done) { l.done = true; l.at = x.at; changed = true; }
      if ((x.t || 0) > (l.t || 0)) { l.place = x.place; l.t = x.t; changed = true; }
    }
    if (changed) save();
    if (this.rows().some(x => this.sent[x.key] !== sig(x))) this.soon(500);
    return changed;
  },
  soon(ms = 2000) { this.dirty = true; clearTimeout(this.timer); this.timer = setTimeout(() => this.push(), ms); },
  push(final = false) {
    if (LOCAL || !this.dirty) return this.busy || Promise.resolve();
    clearTimeout(this.timer);
    const run = async () => {
      this.dirty = false;
      const rows = this.rows().filter(x => this.sent[x.key] !== sig(x));
      if (!rows.length) return;
      const r = await fetch(`${SB}/rest/v1/rpc/tale_put`, { method: "POST", keepalive: final,
        headers: { ...this.hdr, "Content-Type": "application/json" }, body: JSON.stringify({ rows, meta: {} }) });
      if (!r.ok) throw new Error(r.status);
      for (const x of rows) this.sent[x.key] = sig(x);
    };
    return (this.busy = run().catch(() => { this.dirty = true; this.timer = setTimeout(() => this.push(), 30000); })   // offline: try again
      .finally(() => { this.busy = null; }));
  },
  async check() {                                          // look for the other device's changes and follow them
    if (document.visibilityState !== "visible") return;
    let changed;
    try { changed = await this.pull(); } catch { return; }
    if (!changed || location.hash.startsWith("#/settings")) return;
    if (!R || current()?.id !== R.s.id) return route();      // another book was opened, stopped or finished there
    if (Date.now() > (R.settle || 0) && R.p.place) restorePlace();   // moved on in this story there
  },
};
setInterval(() => sync.check(), 15000);

// ───────── data ─────────
let SHELF = [], LIST = "";
async function getJSON(u) { const r = await fetch(u, { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); return r.json(); }
async function loadShelf() { const d = await getJSON("shelf.json"); SHELF = d.stories; LIST = d.name || ""; }
const bookURL = id => `stories/${encodeURIComponent(id)}.json`;
const own = id => !/^(pg|se):/.test(id);                  // prepared by the pipeline, text and meanings in site/stories
// Books you're reading are kept on the device (the ten latest), so they open without a connection; a finished or
// stopped one is deleted.
const shelfOf = () => self.caches?.open("tale-books").catch(() => null) ?? Promise.resolve(null);
const keyOf = id => own(id) ? bookURL(id) : `book/${encodeURIComponent(id)}`;
async function keepBook(id, data) {
  const c = await shelfOf();
  if (!c) return;
  const open = openBooks().slice(0, 10).map(s => keyOf(s.id)).concat(keyOf(id));
  for (const k of await c.keys()) if (!open.some(u => k.url.endsWith(u))) await c.delete(k);
  await c.put(keyOf(id), new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } }));
}
async function getBook(id) {
  const hit = await (await shelfOf())?.match(keyOf(id)).catch(() => null);
  if (!own(id)) {
    const d = hit ? await hit.json() : await Book.fetchBook(id, { url: SB, key: SBK });
    if (!hit) keepBook(id, d).catch(() => {});
    return d;
  }
  try { const d = await getJSON(bookURL(id)); keepBook(id, d).catch(() => {}); return d; }
  catch (e) { if (hit) return hit.json(); throw e; }
}
const pkey = s => `book/${s.id}`;
const prog = s => S.progress[pkey(s)];
const time = s => !s.minutes ? "" : s.minutes < 60 ? `${s.minutes} min` : `About ${Math.round(s.minutes / 30) / 2} hours`.replace(".5", "½");
const pages = s => s.pages || Math.max(1, Math.round(s.minutes * 240 / 300));   // 300 words to a page
const meta = s => !s.minutes ? "" : `${pages(s)} ${pages(s) === 1 ? "page" : "pages"} · ${time(s)}`;

// ───────── router ─────────
async function route() {
  const [view] = location.hash.replace(/^#\/?/, "").split("/");
  document.body.classList.remove("reading"); wake(false); R = null;
  scrollTo(0, 0);
  try {
    if (view === "settings") return renderSettings();
    await loadShelf();
    if (view === "history") return renderHistory();
    if (view === "search" || !current()) return await renderSearch();
    return await renderReader();
  } catch (e) {
    app.innerHTML = `<div class="col"><div class="empty">Couldn't open this.<br><small>${esc(String(e))}</small><br><br><button class="btn" onclick="location.reload()">Try again</button> <a class="btn" href="#/search">Search</a> <a class="btn" href="#/history">History</a></div></div>`;
  }
}
addEventListener("hashchange", route);

// ───────── one book at a time ─────────
// How a book was closed travels inside its place, so every device agrees and the newest action wins:
// "read" (finished here), "before" (already read it) or "stopped". Your place is kept in case you come back.
// The place also carries the title and author, so any device can show and load a book you searched for.
const info = s => ({ title: s.title, author: s.author || "", pages: s.pages || 0 });
function openBooks() {                                     // started and not closed, the latest first
  return Object.entries(S.progress).filter(([k, p]) => k.startsWith("book/") && p.t && !p.place?.how)
    .map(([k, p]) => ({ t: p.t, s: SHELF.find(s => s.id === k.slice(5)) || (p.place?.title ? { id: k.slice(5), ...info(p.place) } : null) }))
    .filter(x => x.s).sort((a, b) => b.t - a.t).map(x => x.s);
}
const current = () => openBooks()[0];
const closed = s => prog(s)?.place?.how;
function openBook(s) {
  const p = (S.progress[pkey(s)] ||= { done: false }), old = p.place || { k: 0, f: 0 };
  p.place = old.how && old.how !== "stopped" ? { k: 0, f: 0, ...info(s) } : { k: old.k, f: old.f, ...info(s) };
  p.t = Date.now();
  save(); sync.soon(300);
}
function closeBook(s, how) {
  const p = (S.progress[pkey(s)] ||= { done: false });
  p.place = { k: 0, f: 0, ...p.place, ...info(s), how };
  p.t = Date.now();
  save(); sync.soon(300);
  shelfOf().then(c => c?.delete(keyOf(s.id))).catch(() => {});
}
function history() {                                       // plus what was finished before lists, on this device only
  const now = Object.entries(S.progress).filter(([k, p]) => k.startsWith("book/") && p.place?.how)
    .map(([k, p]) => ({ id: k.slice(5), title: p.place.title, author: p.place.author, pages: p.place.pages, how: p.place.how, at: p.t }));
  return [...now, ...(S.history || [])].sort((a, b) => b.at - a.at);
}
const day = t => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const HOW = { stopped: "Stopped", before: "Read before" };
function renderHistory() {
  const h = history();
  app.innerHTML = `<div class="bar"><div class="in"><a class="ib" href="#/" aria-label="Back to the book">${I.back}</a><div class="mid">History</div><a class="linkbtn" href="#/search">Search</a></div></div>
    <main class="lib">${h.length ? `<ul class="history">${h.map(b => `<li><div><b>${esc(b.title)}</b><span>${[b.author, HOW[b.how] || "Finished", b.pages && `${b.pages} pages`, day(b.at)].filter(Boolean).map(esc).join(" · ")}</span></div>
      ${S.progress[`book/${b.id}`] ? `<button class="linkbtn" data-reopen="${esc(b.id)}">${b.how === "stopped" ? "Pick it up again" : "Read again"}</button>` : ""}</li>`).join("")}</ul>`
      : `<div class="empty">Books you finish or stop will be listed here.</div>`}</main>`;
}

// ───────── search ─────────
// The whole catalogue (every English text on Project Gutenberg, every book on Standard Ebooks) is one file, searched here.
let CAT = null;
const plain = t => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
async function loadCatalogue() {
  if (CAT) return CAT;
  const r = await fetch("search/books.tsv");
  if (!r.ok) throw new Error(r.status);
  return CAT = (await r.text()).trim().split("\n").map(l => { const [id, title, author = "", words] = l.split("\t"); return { id, title, author, pages: words ? Math.max(1, Math.round(words / 300)) : 0, t: ` ${plain(title)} `, a: ` ${plain(author)} ` }; });
}
let VOCAB = null;
function near(a, b) {                                      // one letter missing, added, wrong or swapped
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  let j = 0; while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const x = a.length - i - j, y = b.length - i - j;
  return x <= 1 && y <= 1 || x === 2 && y === 2 && a[i] === b[i + 1] && a[i + 1] === b[i];
}
function find(q) {
  const want = plain(q), SMALL = new Set(["the", "a", "an", "of", "and", "by", "in"]);
  let ws = want.split(" ").filter(w => w && !SMALL.has(w));
  if (!ws.length) ws = want.split(" ").filter(Boolean);
  if (!ws.length) return [];
  const writer = CAT.reduce((n, b) => n + (ws.every(w => b.a.includes(` ${w} `)) ? 1 : 0), 0) >= 3;   // an author's name
  const run = tests => {                                   // every word must be in the title or the author
    const out = [];
    for (const b of CAT) {
      let pts = 0;
      for (const ts of tests) {
        let best = 0;
        for (const [w, v] of ts) best = Math.max(best, b.t.includes(` ${w} `) ? 5 * v : b.a.includes(` ${w} `) ? 4 * v : b.t.includes(` ${w}`) ? 3 * v : b.a.includes(` ${w}`) ? 2.5 * v : w.length > 3 && b.t.includes(w) ? 1.5 * v : 0);
        if (!best) { pts = 0; break; }
        pts += best;
      }
      if (!pts) continue;
      const t = b.t.trim().replace(/^(the|a|an) /, ""), w = want.replace(/^(the|a|an) /, "");
      if (writer && ws.every(w => b.a.includes(` ${w} `))) pts += 20;
      if (t === w) pts += 12; else if (t.startsWith(w)) pts += 4;
      out.push({ b, pts: pts - Math.min(4, b.t.length / 25) + (b.id[0] === "s" ? 1.5 : 0) });
    }
    return out;
  };
  let hits = run(ws.map(w => [[w, 1]]));
  if (hits.length < 5) {                                   // a spelling slip: "hart of darkness"
    if (!VOCAB) { const v = new Map(); for (const b of CAT) for (const w of (b.t + b.a).split(" ")) if (w.length > 2) v.set(w, (v.get(w) || 0) + 1); VOCAB = v; }
    const seen = new Set(hits.map(h => h.b.id));
    const alts = ws.map(w => [[w, 1], ...(w.length > 3 ? [...VOCAB].filter(([v]) => v !== w && near(w, v)).sort((x, y) => y[1] - x[1]).slice(0, 12).map(([v]) => [v, .7]) : [])]);
    hits = hits.concat(run(alts).filter(h => !seen.has(h.b.id)));
  }
  const got = new Set(), out = [];
  for (const { b } of hits.sort((x, y) => y.pts - x.pts)) {   // one entry per book: the best source comes first
    const k = b.t.trim().replace(/^(the|a|an) /, "") + "|" + b.a.trim().split(" ").at(-1);
    if (got.has(k)) continue;
    got.add(k); out.push(b);
    if (out.length === 40) break;
  }
  return out;
}
const hit = b => `<li><button data-open="${esc(b.id)}"><b>${esc(b.title)}</b><span>${[b.author, b.pages && `${b.pages} pages`, b.id.startsWith("se:") && "Standard Ebooks", b.id.startsWith("pg:") && "Project Gutenberg"].filter(Boolean).map(x => esc(String(x))).join(" · ")}</span></button></li>`;
async function renderSearch() {
  const open = openBooks(), started = new Set(Object.keys(S.progress)), next = SHELF.filter(s => !started.has(pkey(s)));
  const idle = (open.length ? `<h3>My library</h3><ul class="hits">${open.map(hit).join("")}</ul>` : "") +
    (next.length ? `<h3>Picked for you</h3><ul class="hits">${next.map(hit).join("")}</ul>` : "");
  app.innerHTML = `<div class="bar"><div class="in">${open.length ? `<a class="ib" href="#/" aria-label="Back to the book">${I.back}</a>` : `<div class="word">Tale</div>`}<div class="mid"></div>
      <a class="linkbtn" href="#/history">History</a><a class="ib" href="#/settings" aria-label="Settings">${I.gear}</a></div></div>
    <main class="lib"><input id="q" type="search" placeholder="Title or author" aria-label="Search for a book by title or author" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
      <div id="found">${idle}</div></main>`;
  const q = $("#q"), box = $("#found");
  q.focus();
  let wait;
  const show = async () => {
    if (!q.value.trim()) { box.innerHTML = idle; return; }
    if (!CAT) box.innerHTML = `<p class="note">Getting the list of books…</p>`;
    try { await loadCatalogue(); } catch { if (box.isConnected) box.innerHTML = `<p class="note">Couldn't get the list of books. Check your connection and try again.</p>`; return; }
    if (!q.value.trim()) { box.innerHTML = idle; return; }
    const r = find(q.value), said = plain(q.value).split(" ").filter(w => w.length > 2 && w !== "the" && w !== "and");
    const sure = r.slice(0, 3).some(b => said.every(w => b.t.includes(` ${w} `) || b.a.includes(` ${w} `)));
    box.innerHTML = r.length && !sure ? `<p class="note">No exact match; these are the closest. Books from after about 1930 are usually still in copyright, so they aren't on these sites.</p><ul class="hits">${r.slice(0, 8).map(hit).join("")}</ul>` : r.length ? `<ul class="hits">${r.map(hit).join("")}</ul>`
      : `<p class="note">Not on Project Gutenberg or Standard Ebooks. They only have books whose copyright has ended, mostly from before 1930, so newer ones like Animal Farm aren't there.</p>`;
  };
  q.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(show, 160); });
  loadCatalogue().catch(() => {});
}

// ───────── reader ─────────
// A long novel is shown a stretch at a time, cut at chapter starts; sections keep their number in the whole book, so
// your place means the same thing everywhere.
let R = null;
const STRETCH = 50;                                        // sections (about 300 words each) before the next cut
function cuts(sections) {
  const out = [0];
  sections.forEach((b, k) => { if (k - out.at(-1) >= STRETCH && b.startsWith("## ") && sections.length - k > STRETCH / 3) out.push(k); });
  return out;
}
async function renderReader() {
  const s = { ...current() };
  app.innerHTML = `<div class="bar"><div class="in"><div class="word">Tale</div><div class="mid"></div><a class="linkbtn" href="#/search">Search</a></div></div>
    <div class="col"><div class="empty">Opening ${esc(s.title)}…</div></div>`;
  const [book] = await Promise.all([getBook(s.id), own(s.id) ? null : Book.loadWords().catch(() => {})]);
  if (location.hash.replace(/^#\/?/, "") || current()?.id !== s.id) return;   // you went elsewhere while it loaded
  if (book.words) { s.pages = Math.max(1, Math.round(book.words / 300)); s.minutes = Math.max(1, Math.round(book.words / 240)); }
  const p = (S.progress[pkey(s)] ||= { done: false, t: Date.now() });
  R = { s, p, book, sections: book.sections, glossary: book.glossary || [], cuts: cuts(book.sections) };
  document.body.classList.add("reading"); wake(true);
  showStretch(R.cuts.findLastIndex(c => c <= Math.max(0, p.place?.k ?? 0)));
  restorePlace();
  writeHints();
}

// ── Word Wise ──
// Prepared books come with their meanings. For any other, Gemini writes them a part (about 12 pages) at a time, for
// where you are and the next two parts, while you read; until then the ready-made dictionary fills in.
const PART = 12, GROUP = 4;                                // sections; a hint shows again every GROUP (~4 pages)
function hinted(from, to) {                                // the HTML of these sections, with their hints
  const { sections, glossary, book, s } = R, low = [], out = [];
  for (let k = from; k < to; k++) low.push(sections[k].toLowerCase());
  const all = low.join("\n"), gl = glossary.filter(g => all.includes(g.word.toLowerCase())), have = new Set(gl.map(g => g.word.toLowerCase()));
  let used = new Set();
  for (let k = from; k < to; k++) {
    if (k % GROUP === 0) used = new Set();
    const mine = gl.filter(g => low[k - from].includes(g.word.toLowerCase()));
    out.push(md(sections[k], { used, gloss: own(s.id) || book.done?.includes(Math.floor(k / PART)) ? mine : mine.concat(Book.readyHints(sections[k], have)) }));
  }
  return out;
}
let NO_HINTS = false;                                      // the helper has no key: the ready-made dictionary stays
async function writeHints() {
  const r = R;
  if (!r || own(r.s.id) || r.writing || NO_HINTS) return;
  const here = Math.floor(Math.max(0, r.p.place?.k ?? 0) / PART), last = Math.ceil(r.sections.length / PART);
  const part = [here, here + 1, here + 2].find(n => n < last && !r.book.done.includes(n));
  const busy = () => { const el = $("#busy"); if (el) el.textContent = R === r && !NO_HINTS && !r.book.done.includes(Math.floor(Math.max(0, r.p.place?.k ?? 0) / PART)) ? "Writing Word Wise…" : ""; };
  busy();
  if (part === undefined) return;
  r.writing = true;
  let pause = 0;
  try {
    const text = r.sections.slice(part * PART, (part + 1) * PART).map(b => b.replace(/^## .*$/gm, "").replace(/\*/g, "").replace(/^> /gm, "")).join("\n").trim();
    const have = new Set(r.glossary.map(g => g.word.toLowerCase()));
    const a = await fetch(`${SB}/functions/v1/tale-words`, { method: "POST", headers: { apikey: SBK, "Content-Type": "application/json" },
      body: JSON.stringify({ title: r.s.title, author: r.s.author || "", text, words: Book.hardWords(text, have) }) });
    if (a.status === 501) { NO_HINTS = true; return; }
    if (!a.ok) throw new Error(a.status);
    for (const g of (await a.json()).hints) if (!have.has(g.word.toLowerCase())) r.glossary.push(g);
    r.book.glossary = r.glossary; r.book.done.push(part); r.fails = 0;
    if (!closed(r.s)) keepBook(r.s.id, r.book).catch(() => {});
    if (R === r) reHint(part);
  } catch { r.fails = (r.fails || 0) + 1; pause = Math.min(10, r.fails) * 30000; }
  finally {
    r.writing = false; busy();
    if (R === r && !NO_HINTS) setTimeout(() => R === r && writeHints(), pause + 500);
  }
}
function reHint(part) {                                    // put a part's new hints in; hints float, so no line moves
  const a = Math.max(R.cuts[R.i], Math.floor(part * PART / GROUP) * GROUP), b = Math.min(R.cuts[R.i + 1] ?? R.sections.length, (part + 1) * PART);
  if (a >= b) return;
  hinted(a, b).forEach((h, j) => { const el = $(`[data-sec="${a + j}"]`); if (el) el.innerHTML = h; });
  spaceHints();
}

function showStretch(i) {
  const { s, sections } = R, from = R.cuts[i], to = R.cuts[i + 1] ?? sections.length, last = to === sections.length;
  const html = hinted(from, to);
  R.i = i; walk.line = null;
  app.innerHTML = `<div class="bar"><div class="in"><div class="word">Tale</div><div class="mid" id="busy"></div>
      <a class="linkbtn" href="#/search">Search</a><button class="linkbtn" data-act="ask">Stop</button><a class="linkbtn" href="#/history">History</a>
      <a class="ib" href="#/settings" aria-label="Settings">${I.gear}</a></div></div>
    <article class="story">
      ${i === 0 ? `<h1>${esc(s.title)}</h1><div class="meta">${[s.author || LIST, s.year, meta(s)].filter(Boolean).map(x => esc(String(x))).join(" · ")}</div>`
        : `<button class="linkbtn earlier" data-go="${i - 1}">Earlier chapters</button>`}
      <div id="thread">${html.map((h, j) => `<section class="sec${from + j === 0 ? " first" : ""}" data-sec="${from + j}">${h}</section>`).join("")}</div>
      <div class="end">${last ? `<p class="tbc">The end.</p>` : ""}
        <div class="endnext">${last ? `<button class="primary" data-act="done"><span>Finished</span>${I.right}</button>`
          : `<button class="primary" data-go="${i + 1}"><span>Continue</span>${I.right}</button>`}</div></div>
      <div class="after"></div>
    </article>`;
  const firstP = $(".sec p:not(:has(> b:only-child))");
  rulerH = firstP ? parseFloat(getComputedStyle(firstP).lineHeight) : S.settings.fs * 1.7;
  setRulerTop();
  spaceHints();
  document.fonts?.ready.then(() => R && spaceHints());
}
// Hints float above their words, so two close together would print over each other: slide them apart, and where there
// still isn't room, show only the first.
const pen = document.createElement("canvas").getContext("2d");
function spaceHints() {
  const all = [...document.querySelectorAll("#thread x-w")];
  if (!all.length) return;
  const cs = getComputedStyle(all[0], "::before"), GAP = 7;
  pen.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const box = $("#thread").getBoundingClientRect();
  const at = all.map(el => { const r = el.getClientRects()[0], w = pen.measureText(el.dataset.h).width; return { el, w, y: r.top, x: r.left + r.width / 2 - w / 2, slack: Math.max(0, (w + r.width) / 2 - 8) }; });
  let prev = null;
  for (const h of at) {
    const home = h.x, left = prev && Math.abs(prev.y - h.y) < 6 ? prev.x + prev.w + GAP : box.left - 8;
    h.x = Math.max(left, Math.min(h.x, box.right + 8 - h.w));
    if (h.x < left || Math.abs(h.x - home) > h.slack) { h.off = true; h.dx = 0; continue; }
    h.dx = h.x - home; prev = h;
  }
  for (const h of at) { h.el.classList.toggle("off", !!h.off); h.el.style.setProperty("--dx", `${h.dx.toFixed(1)}px`); }
}
let spaceT;
addEventListener("resize", () => { clearTimeout(spaceT); spaceT = setTimeout(() => R && spaceHints(), 150); });

function goStretch(i) {
  const back = i < R.i;
  showStretch(i);
  R.settle = 0;
  walk.line = null;
  if (back) { const l = textLines(); toLine(l.at(-1)); } else firstLine();
  R.p.place = { ...(back ? placeNow() : { k: R.cuts[i], f: 0 }), ...info(R.s) };
  R.p.t = Date.now(); save(); sync.soon();
  writeHints();
}
function askStop() {
  if ($("#ask")) return $("#ask").remove();
  document.body.insertAdjacentHTML("beforeend", `<div id="ask" role="dialog" aria-label="Stop this book"><p>Stop <b>${esc(R.s.title)}</b>? You can pick it up again from History.</p>
    <div><button class="btn" data-stop="stopped">Not for me</button><button class="btn" data-stop="before">Already read it</button><button class="linkbtn" data-stop="">Keep reading</button></div></div>`);
}

// ruler: a clear band at eye level; tap any line to move it there
const barBottom = () => ($(".bar")?.getBoundingClientRect().bottom || 0);
const dockTop = () => ($(".dock")?.getBoundingClientRect().top || innerHeight);
const clampRuler = (top, h = rulerH || S.settings.fs * 1.7) => Math.min(Math.max(barBottom(), top), dockTop() - h - 8);
const rulerTopPx = () => clampRuler(innerHeight * (S.settings.rulerPos ?? 0.3));
let rulerH = 0, rulerNow = 0;                              // rulerNow: where the band is at this moment
function setRulerTop(top = rulerTopPx(), h = rulerH) {
  rulerNow = top;
  const r = document.documentElement.style;
  r.setProperty("--ruler-top", top + "px");
  if (h) r.setProperty("--ruler-h", h + "px");
}

// Line by line: the band is always on a line of text, never between two. One notch of the mouse wheel (or an up/down
// arrow key) is one line. The page moves under the band, except near its top and bottom, where the band moves instead.
let walk = { line: null, to: 0, raf: 0, own: 0, acc: 0 };
function textLines() {                                     // every line of the stretch: y in the page, and its height
  const out = [];
  for (const el of document.querySelectorAll(".story > h1, #thread p, #thread li, #thread blockquote, .tbc")) {
    const r = el.getBoundingClientRect(), lh = parseFloat(getComputedStyle(el).lineHeight) || r.height;
    const n = Math.max(1, Math.round(r.height / lh)), h = r.height / n;
    for (let j = 0; j < n; j++) out.push({ y: r.top + scrollY + j * h, h });
  }
  return out;
}
const nearest = (lines, y) => lines.reduce((m, l, i) => Math.abs(l.y - y) < Math.abs(lines[m].y - y) ? i : m, 0);
function toLine(l, smooth) {                               // scroll so this line is in the band, then put the band on it
  if (!l) return;
  const max = document.documentElement.scrollHeight - innerHeight;
  const to = Math.round(Math.min(max, Math.max(0, l.y - clampRuler(innerHeight * (S.settings.rulerPos ?? 0.3), l.h))));
  const from = scrollY, top = l.y - to, top0 = rulerNow, h0 = rulerH, t0 = performance.now();
  cancelAnimationFrame(walk.raf);
  walk.line = l; rulerH = l.h;
  const at = k => { walk.own = Date.now() + 250; scrollTo(0, from + (to - from) * k); walk.to = scrollY; setRulerTop(top0 + (top - top0) * k, h0 + (l.h - h0) * k); };
  if (!smooth || matchMedia("(prefers-reduced-motion: reduce)").matches) return at(1);
  const step = now => { const k = Math.min(1, Math.max(0, (now - t0) / 90)); at(1 - (1 - k) ** 2); if (k < 1) walk.raf = requestAnimationFrame(step); };
  walk.raf = requestAnimationFrame(step);
}
function stepLines(n) {
  const lines = textLines();
  if (!lines.length) return;
  if (Math.abs(scrollY - walk.to) > 2) walk.line = null;    // the page was moved some other way since
  const i = nearest(lines, walk.line ? walk.line.y : scrollY + rulerNow);
  toLine(lines[Math.min(lines.length - 1, Math.max(0, i + n))], true);
}
function settle() {                                        // after any other scrolling (touch, scrollbar, resizing)
  if (!R) return;
  const lines = textLines(), l = lines[nearest(lines, scrollY + rulerTopPx())];
  if (l) { walk.line = l; rulerH = l.h; setRulerTop(Math.max(barBottom(), l.y - scrollY), l.h); }
}
document.addEventListener("wheel", e => {
  if (!R || e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.target.closest("#dict, #ask")) return;
  e.preventDefault();
  closeDict();
  const d = e.deltaMode === 1 ? e.deltaY * 34 : e.deltaMode === 2 ? e.deltaY * 300 : e.deltaY;
  if (Math.abs(d) >= 50) { walk.acc = 0; return stepLines(Math.sign(d) * Math.max(1, Math.round(Math.abs(d) / 120))); }
  if (walk.acc * d < 0) walk.acc = 0;                      // a touchpad sends many small moves: add them up to a line
  walk.acc += d;
  const n = Math.trunc(walk.acc / 40);
  if (n) { walk.acc -= n * 40; stepLines(n); }
}, { passive: false });
document.addEventListener("keydown", e => {
  if (!R || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
  e.preventDefault(); stepLines(e.key === "ArrowDown" ? 1 : -1);
});
let settleT;
addEventListener("scroll", () => {
  if (!R || Date.now() < walk.own) return;
  walk.line = null; clearTimeout(settleT); settleT = setTimeout(settle, 120);
}, { passive: true });
addEventListener("resize", () => { setRulerTop(); walk.line = null; clearTimeout(settleT); settleT = setTimeout(settle, 200); });

function lineRectAt(x, y) {
  const range = document.caretRangeFromPoint?.(x, y) ||
    (() => { const p = document.caretPositionFromPoint?.(x, y); if (!p) return null; const r = document.createRange(); r.setStart(p.offsetNode, p.offset); return r; })();
  if (!range) return null;
  const node = range.startContainer;
  if (node.nodeType !== 3) return null;
  const r = document.createRange();
  const o = Math.min(range.startOffset, node.length - 1);
  r.setStart(node, Math.max(0, o)); r.setEnd(node, Math.max(0, o) + 1);
  const rects = [...r.getClientRects()].filter(q => q.height > 0);
  if (!rects.length) return null;
  const block = node.parentElement.closest("p, li, blockquote, h1, .dek, .meta, .turn-you") || node.parentElement;
  const lh = parseFloat(getComputedStyle(block).lineHeight) || rects[0].height;
  const mid = (rects[0].top + rects[0].bottom) / 2;
  return { top: mid - lh / 2, h: lh };
}
document.addEventListener("click", e => {
  if (!R || !e.target.closest(".story") || e.target.closest("button, a, summary") || !getSelection().isCollapsed) return;
  const line = lineRectAt(e.clientX, e.clientY);
  const lh = line?.h || S.settings.fs * 1.7;
  const top = clampRuler(line ? line.top : e.clientY - lh / 2, lh);
  rulerH = lh; S.settings.rulerPos = top / innerHeight;
  save(); setRulerTop(top, lh); settle();
});

// remember exactly where you are, measured at the ruler line, so reopening puts you back on the same line
function placeNow() {
  const y = rulerNow + 2;
  let best = null;
  for (const el of document.querySelectorAll("#thread .sec")) { if (el.getBoundingClientRect().top <= y) best = el; else break; }
  if (!best) return { k: -1, f: 0 };
  const r = best.getBoundingClientRect();
  return { k: +best.dataset.sec, f: Math.max(0, Math.min(1, (y - r.top) / Math.max(1, r.height))) };
}
let placeT;
addEventListener("scroll", () => { if (R) { clearTimeout(placeT); placeT = setTimeout(setPlace, 400); } }, { passive: true });
function setPlace() {
  if (!R || !document.body.classList.contains("reading") || Date.now() < (R.settle || 0)) return;
  const pl = placeNow(), old = R.p.place;
  if (old && old.k === pl.k && Math.abs(old.f - pl.f) < 0.005) return;
  R.p.place = { ...pl, ...info(R.s) }; R.p.t = Date.now(); save(); sync.soon();
  writeHints();
}
function leaving() { setPlace(); sync.push(true); }
addEventListener("pagehide", leaving);
const again = go => { const was = walk.line; document.fonts?.ready.then(() => { if (walk.line === was) go(); }); };   // unless you've moved
function firstLine() {                                     // the start of a book or stretch: the band on its first line
  const go = () => { const p = $("#thread p"); if (p) { const y = p.getBoundingClientRect().top + scrollY, l = textLines(); toLine(l[nearest(l, y)]); } };
  go(); again(go);
}
function restorePlace() {
  const pl = R.p.place;
  R.settle = Date.now() + 1500;
  if (!pl || pl.k < 0) return firstLine();
  const i = R.cuts.findLastIndex(c => c <= pl.k);
  if (i !== R.i) showStretch(i);                           // the place is in another stretch of the book
  const sec = $(`[data-sec="${pl.k}"]`);
  if (!sec) return;
  const go = () => {
    if (!sec.isConnected) return;
    const r = sec.getBoundingClientRect(), lines = textLines();
    toLine(lines[nearest(lines, scrollY + r.top + r.height * pl.f - 2)]);
  };
  go(); again(go);
}

// ───────── settings ─────────
function renderSettings() {
  const st = S.settings;
  const sw = k => `<button class="switch ${st[k] ? "on" : ""}" data-toggle="${k}" aria-label="${k}"></button>`;
  app.innerHTML = `<div class="bar"><div class="in"><a class="ib" href="#/" aria-label="Back">${I.back}</a><div class="mid"></div></div></div>
  <div class="col set">
    <h2>Settings</h2>
    <h3>Reading</h3>
    <div class="row"><label>Text size<small>${st.fs}px</small></label><div class="seg"><button data-fs="-1">A−</button><button data-fs="1">A+</button></div></div>
    <div class="row"><label>Keep the screen on while reading</label>${sw("awake")}</div>
    <p class="preview">The old captain gave a wan smile and pointed at the quay.</p>
  </div>`;
}

// ───────── one click handler ─────────
document.addEventListener("click", e => {
  const t = e.target.closest("[data-act],[data-toggle],[data-fs],[data-go],[data-stop],[data-reopen],[data-open]");
  if (!t) return;
  const d = t.dataset, st = S.settings;
  if (d.go) return goStretch(+d.go);
  const start = s => { openBook(s); if (/^#?\/?$/.test(location.hash)) route(); else location.hash = "#/"; };
  if (d.reopen) return start({ id: d.reopen, ...info(S.progress[`book/${d.reopen}`].place) });
  if (d.open) { const b = SHELF.find(s => s.id === d.open) || openBooks().find(s => s.id === d.open) || CAT?.find(s => s.id === d.open); if (b) start(b); return; }
  if ("stop" in d) { $("#ask")?.remove(); if (d.stop && R) { closeBook(R.s, d.stop); location.hash = "#/search"; } return; }
  if (d.toggle) { st[d.toggle] = !st[d.toggle]; save(); applySettings(); return renderSettings(); }
  if (d.fs) { st.fs = Math.min(26, Math.max(15, st.fs + +d.fs)); save(); applySettings(); return renderSettings(); }
  switch (d.act) {
    case "ask": return askStop();
    case "done": closeBook(R.s, "read"); location.hash = "#/search"; return;
  }
});
for (const k of ["books", "later", "lastLong", "current"]) delete S[k];  // left over from the library and the swipe deck
applySettings();
navigator.storage?.persist?.().catch(() => {});
Promise.race([sync.pull().catch(() => {}), new Promise(r => setTimeout(r, 4000))]).finally(route);

// ───────── dictionary: select a word while reading to see what it means ─────────
// From the Free Dictionary API (dictionaryapi.dev, free and open, built on Wiktionary). Only the selected word is sent.
const DICT = {};
let dictT;
async function lookUp(word) {
  if (!(word in DICT)) {
    DICT[word] = fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`)
      .then(r => r.ok ? r.json() : [])
      .then(d => (d[0]?.meanings || []).slice(0, 3).map(m => ({ pos: m.partOfSpeech, def: m.definitions?.[0]?.definition || "" })).filter(m => m.def))
      .catch(() => null);
  }
  return DICT[word];
}
function closeDict() { $("#dict")?.remove(); }
document.addEventListener("selectionchange", () => {
  clearTimeout(dictT);
  dictT = setTimeout(async () => {
    const sel = getSelection(), word = sel.toString().trim().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
    if (!R || sel.isCollapsed || !/^\p{L}[\p{L}’'-]{0,29}$/u.test(word) || !sel.anchorNode?.parentElement?.closest(".story")) return;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    closeDict();
    document.body.insertAdjacentHTML("beforeend", `<div id="dict" role="dialog" aria-label="Meaning of ${esc(word)}"><b>${esc(word)}</b><div class="dm">Looking it up…</div></div>`);
    const box = $("#dict");
    const place = () => {
      const below = rect.bottom + box.offsetHeight + 12 < innerHeight;
      box.style.top = (below ? rect.bottom + 8 : rect.top - box.offsetHeight - 8) + "px";
      box.style.left = Math.max(10, Math.min(innerWidth - box.offsetWidth - 10, rect.left + rect.width / 2 - box.offsetWidth / 2)) + "px";
    };
    place();
    const ms = await lookUp(word.toLowerCase());
    if (!box.isConnected) return;
    box.querySelector(".dm").innerHTML = ms === null ? "Couldn't reach the dictionary."
      : ms.length ? ms.map(m => `<p><i>${esc(m.pos)}</i> ${esc(m.def)}</p>`).join("") : "No meaning found.";
    place();
  }, 450);
});
document.addEventListener("pointerdown", e => { if (!e.target.closest("#dict")) closeDict(); });
addEventListener("scroll", closeDict, { passive: true });
addEventListener("hashchange", () => { closeDict(); $("#ask")?.remove(); });
