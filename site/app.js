// Tale — one book at a time from a hand-picked list. It opens straight into the book; stop or finish it and the next
// one starts. What you've read or stopped is in History, where any book can be picked up again.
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
// Only the book you're on is kept on the device, so it opens without a connection; the one before it is deleted.
async function getBook(id) {
  const c = await self.caches?.open("tale-books").catch(() => null);
  try {
    const r = await fetch(bookURL(id), { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    if (c) (async () => {
      for (const k of await c.keys()) if (!k.url.endsWith(bookURL(id))) await c.delete(k);
      await c.put(bookURL(id), r.clone());
    })().catch(() => {});
    return await r.clone().json();
  } catch (e) {
    const hit = await c?.match(bookURL(id));
    if (hit) return hit.json();
    throw e;
  }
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
    return view === "history" ? renderHistory() : await renderReader();
  } catch (e) {
    app.innerHTML = `<div class="col"><div class="empty">Couldn't load the stories.<br><small>${esc(String(e))}</small><br><br><button class="btn" onclick="location.reload()">Try again</button></div></div>`;
  }
}
addEventListener("hashchange", route);

// ───────── the list: one book at a time ─────────
// How a book was closed travels inside its place, so every device agrees and the newest action wins:
// "read" (finished here), "before" (already read it) or "stopped". Your place is kept in case you come back.
const closed = s => prog(s)?.place?.how;
// The open book you touched last; otherwise the first in the list you haven't started.
function current() {
  const open = SHELF.filter(s => !closed(s));
  return open.filter(s => prog(s)?.t).sort((a, b) => prog(b).t - prog(a).t)[0] || open[0];
}
function closeBook(s, how) {
  const p = (S.progress[pkey(s)] ||= { done: false });
  p.place = { k: 0, f: 0, ...p.place, how, title: s.title, pages: pages(s) };
  p.t = Date.now();
  save(); sync.soon(300);
}
function reopen(id) {
  const p = S.progress[`book/${id}`], { k, f, how } = p.place;
  p.place = how === "stopped" ? { k, f } : { k: 0, f: 0 };
  p.t = Date.now();
  save(); sync.soon(300);
}
function history() {                                       // plus what was finished before lists, on this device only
  const now = Object.entries(S.progress).filter(([k, p]) => k.startsWith("book/") && p.place?.how)
    .map(([k, p]) => ({ id: k.slice(5), title: p.place.title, pages: p.place.pages, how: p.place.how, at: p.t }));
  return [...now, ...(S.history || [])].sort((a, b) => b.at - a.at);
}
const day = t => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const HOW = { stopped: "Stopped", before: "Read before" };
function renderHistory() {
  const h = history(), here = new Set(SHELF.map(s => s.id));
  app.innerHTML = `<div class="bar"><div class="in"><a class="ib" href="#/" aria-label="Back to the book">${I.back}</a><div class="mid">History</div></div></div>
    <main class="lib">${h.length ? `<ul class="history">${h.map(b => `<li><div><b>${esc(b.title)}</b><span>${[HOW[b.how] || "Finished", b.pages && `${b.pages} pages`, day(b.at)].filter(Boolean).map(esc).join(" · ")}</span></div>
      ${here.has(b.id) ? `<button class="linkbtn" data-reopen="${esc(b.id)}">${b.how === "stopped" ? "Pick it up again" : "Read again"}</button>` : ""}</li>`).join("")}</ul>`
      : `<div class="empty">Books you finish or stop will be listed here.</div>`}</main>`;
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
  const s = current();
  if (!s) {
    app.innerHTML = `<div class="bar"><div class="in"><div class="word">Tale</div><div class="mid"></div><a class="linkbtn" href="#/history">History</a></div></div>
      <div class="col"><div class="empty">That's every book in this list.</div></div>`;
    return;
  }
  const { sections, glossary = [] } = await getBook(s.id);
  if (location.hash.replace(/^#\/?/, "")) return;           // you went elsewhere while it loaded
  const p = (S.progress[pkey(s)] ||= { done: false, t: Date.now() });
  R = { s, p, sections, glossary, cuts: cuts(sections) };
  document.body.classList.add("reading"); wake(true);
  showStretch(R.cuts.findLastIndex(c => c <= Math.max(0, p.place?.k ?? 0)));
  restorePlace();
}
function showStretch(i) {
  const { s, sections, glossary } = R, from = R.cuts[i], to = R.cuts[i + 1] ?? sections.length, last = to === sections.length;
  const part = sections.slice(from, to), low = part.map(b => b.toLowerCase()), all = low.join("\n");
  const gl = glossary.filter(g => all.includes(g.word.toLowerCase()));
  const used = [], PART = 4;                                // a hint shows again every PART sections (~4 pages)
  R.i = i; walk.line = null;
  app.innerHTML = `<div class="bar"><div class="in"><div class="word">Tale</div><div class="mid"></div>
      <button class="linkbtn" data-act="ask">Stop this book</button><a class="linkbtn" href="#/history">History</a>
      <a class="ib" href="#/settings" aria-label="Settings">${I.gear}</a></div></div>
    <article class="story">
      ${i === 0 ? `<h1>${esc(s.title)}</h1><div class="meta">${[s.author || LIST, s.year, meta(s)].filter(Boolean).map(x => esc(String(x))).join(" · ")}</div>`
        : `<button class="linkbtn earlier" data-go="${i - 1}">Earlier chapters</button>`}
      <div id="thread">${part.map((b, j) => `<section class="sec${from + j === 0 ? " first" : ""}" data-sec="${from + j}">${
        md(b, { gloss: gl.filter(g => low[j].includes(g.word.toLowerCase())), used: (used[j >> 2] ||= new Set()) })}</section>`).join("")}</div>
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
  R.p.place = back ? placeNow() : { k: R.cuts[i], f: 0 };
  R.p.t = Date.now(); save(); sync.soon();
}
function askStop() {
  if ($("#ask")) return $("#ask").remove();
  document.body.insertAdjacentHTML("beforeend", `<div id="ask" role="dialog" aria-label="Stop this book"><p>Stop <b>${esc(R.s.title)}</b>? The next book in the list will open. You can pick this one up again from History.</p>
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
  R.p.place = pl; R.p.t = Date.now(); save(); sync.soon();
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
  const t = e.target.closest("[data-act],[data-toggle],[data-fs],[data-go],[data-stop],[data-reopen]");
  if (!t) return;
  const d = t.dataset, st = S.settings;
  if (d.go) return goStretch(+d.go);
  if (d.reopen) { reopen(d.reopen); location.hash = "#/"; return; }
  if ("stop" in d) { $("#ask")?.remove(); if (d.stop && R) { closeBook(R.s, d.stop); route(); } return; }
  if (d.toggle) { st[d.toggle] = !st[d.toggle]; save(); applySettings(); return renderSettings(); }
  if (d.fs) { st.fs = Math.min(26, Math.max(15, st.fs + +d.fs)); save(); applySettings(); return renderSettings(); }
  switch (d.act) {
    case "ask": return askStop();
    case "done": closeBook(R.s, "read"); route(); return;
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
