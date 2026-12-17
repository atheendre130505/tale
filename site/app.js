// Tale — fiction an AI filter has let through, one card at a time with a spoiler-free summary. Swipe right to keep a
// story for reading, left to put it off: it comes back at the end of the queue a month later, and a second swipe left
// removes it for good. It never says who wrote a story or where it came from, and nothing is ranked.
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
// for each story, whether you're done with it (finished or passed) and exactly where you are in it. Each device sends
// its changes within a few seconds, checks for the other's every 15 s while open and at once when you come back to it.
// The server merges: "done" is never undone and the newer place wins. The key is Supabase's public site key, meant to live in page code: it
// can read, and write only through that merge.
const SB = "https://nnaurcreujedzmehadom.supabase.co", SBK = "sb_publishable_65MKC44yF7_IlH10WgmLnA_WjbQo9kP";
const sig = x => JSON.stringify([!!x.done, x.at || 0, x.place || null, x.t || 0]);
const sync = {
  since: "", sent: {}, timer: null, busy: null, dirty: false,
  hdr: { apikey: SBK },
  rows() { return Object.entries(S.progress).map(([key, p]) => ({ key, done: !!p.done, at: p.at || 0, place: p.place || null, t: p.t || 0 })); },
  async pull() {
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
    if (!this.dirty) return this.busy || Promise.resolve();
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
    if (!R) return drag ? undefined : location.hash.startsWith("#/list") ? renderList() : renderDeck();
    if (Date.now() > (R.settle || 0) && R.p.place) restorePlace();   // moved on in this story there
  },
};
setInterval(() => sync.check(), 15000);

// ───────── data ─────────
let SHELF = [];
async function getJSON(u) { const r = await fetch(u, { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); return r.json(); }
async function loadShelf() { SHELF = (await getJSON("shelf.json")).stories; }
const pkey = s => `story/${s.id}`;
const prog = s => S.progress[pkey(s)];
const meta = s => !s.minutes ? "" : s.minutes < 60 ? `${s.minutes} min` : `About ${Math.round(s.minutes / 30) / 2} hours`.replace(".5", "½");

// ───────── router ─────────
async function route() {
  const [view, a] = location.hash.replace(/^#\/?/, "").split("/");
  document.body.classList.remove("reading"); wake(false); R = null;
  scrollTo(0, 0);
  try {
    if (view === "settings") return renderSettings();
    await loadShelf();
    if (view === "read") return await renderReader(a);
    return view === "list" ? renderList() : renderDeck();
  } catch (e) {
    app.innerHTML = `<div class="col"><div class="empty">Couldn't load the stories.<br><small>${esc(String(e))}</small><br><br><button class="btn" onclick="location.reload()">Try again</button></div></div>`;
  }
}
addEventListener("hashchange", route);

// ───────── the deck: one story at a time ─────────
let drag = null;                                           // the swipe in progress
// Newest first, with long and short taking turns so it isn't three novels in a row. A story swiped left is away for a
// month, then joins the end of the queue.
const MONTH = 30 * 864e5;
const later = s => S.later?.[s.id];
function fresh() {
  const all = SHELF.filter(s => !prog(s)?.done && !prog(s)?.t && !(later(s) && Date.now() - later(s) < MONTH));
  const left = all.filter(s => !later(s)), back = all.filter(later).sort((a, b) => later(a) - later(b));
  const long = left.filter(s => s.minutes >= 60), short = left.filter(s => s.minutes < 60), out = [];
  const [a, b] = S.lastLong ? [short, long] : [long, short];  // the other kind from the card just swiped
  while (a.length || b.length) { if (a.length) out.push(a.shift()); if (b.length) out.push(b.shift()); }
  return out.concat(back);
}
const kept = () => SHELF.filter(s => !prog(s)?.done && prog(s)?.t).sort((a, b) => prog(b).t - prog(a).t);
function renderDeck() {
  const s = fresh()[0], n = kept().length;
  app.innerHTML = `<div class="bar"><div class="in"><div class="word">Tale</div><div class="mid"></div>
      ${n ? `<a class="linkbtn" href="#/list">To read · ${n}</a>` : ""}<a class="ib" href="#/settings" aria-label="Settings">${I.gear}</a></div></div>
    <main class="deck">${s ? `<article class="swipe" data-id="${esc(s.id)}">
        <span class="mark no">${later(s) ? "Remove" : "Later"}</span><span class="mark yes">Read</span>
        ${later(s) ? `<div class="cutnote">Back after a month. Swipe left again to remove it for good.</div>` : ""}
        ${s.cut ? `<div class="cutnote">Cut by the filter (${esc(s.cut)}). Shown so you can check it.</div>` : ""}
        <h1>${esc(s.title)}</h1><p>${esc(s.summary)}</p><div class="by">${meta(s)}</div></article>
      <div class="hint">Swipe right to read, left for later</div>`
    : `<div class="empty">That's every story for now. More arrive each morning.</div>`}</main>`;
}
const FAR = () => Math.min(120, innerWidth * 0.25);       // how far counts as a swipe
function tilt(card, x) {
  card.style.transform = `translateX(${x}px) rotate(${x / 28}deg)`;
  const k = Math.min(1, Math.abs(x) / FAR());
  card.querySelector(".yes").style.opacity = x > 0 ? k : 0;
  card.querySelector(".no").style.opacity = x < 0 ? k : 0;
}
function fling(card, right) {
  if (card.dataset.gone) return;
  card.dataset.gone = "1";
  card.style.transition = "transform .25s ease-in, opacity .25s";
  tilt(card, (right ? 1 : -1) * FAR());
  requestAnimationFrame(() => { tilt(card, (right ? 1 : -1) * innerWidth); card.style.opacity = 0; });
  setTimeout(() => {
    const s = SHELF.find(x => x.id === card.dataset.id);
    S.lastLong = s.minutes >= 60;
    if (right) keep(s); else putOff(s);
    if (card.isConnected) renderDeck();
  }, 230);
}
document.addEventListener("pointerdown", e => {
  const card = e.target.closest?.(".swipe");
  if (!card || card.dataset.gone || drag || e.button) return;
  drag = { card, id: e.pointerId, x0: e.clientX, t0: e.timeStamp, x: 0 };
  card.setPointerCapture(e.pointerId);
  card.style.transition = "none";
});
document.addEventListener("pointermove", e => { if (drag?.id === e.pointerId) tilt(drag.card, drag.x = e.clientX - drag.x0); });
function drop(e, cancelled) {
  if (drag?.id !== e.pointerId) return;
  const { card, x, t0 } = drag, speed = Math.abs(x) / Math.max(1, e.timeStamp - t0);
  drag = null;
  if (!cancelled && (Math.abs(x) > FAR() || (Math.abs(x) > 40 && speed > 0.5))) return fling(card, x > 0);
  card.style.transition = "transform .2s";                 // not far enough: back to the middle
  tilt(card, 0);
}
document.addEventListener("pointerup", e => drop(e, false));
document.addEventListener("pointercancel", e => drop(e, true));   // the finger turned into a scroll
document.addEventListener("keydown", e => {                // a laptop's arrow keys do the same
  const card = $(".swipe");
  if (card && !drag && !e.repeat && (e.key === "ArrowLeft" || e.key === "ArrowRight")) fling(card, e.key === "ArrowRight");
});

const keep = s => { (S.progress[pkey(s)] ||= { done: false }).t = Date.now(); if (S.later) delete S.later[s.id]; save(); sync.soon(); };
// Swiped left: away for a month (kept on this device). Swiped left again when it comes back: removed for good.
function putOff(s) {
  if (later(s)) { delete S.later[s.id]; return markDone(s); }
  (S.later ||= {})[s.id] = Date.now(); save();
}
function markDone(s) {
  const p = (S.progress[pkey(s)] ||= {});
  p.done = true; p.at = p.t = Date.now();
  save(); sync.soon(300);
}

// ───────── the stories you swiped right ─────────
function renderList() {
  const list = kept();
  app.innerHTML = `<div class="bar"><div class="in"><a class="ib" href="#/" aria-label="Back">${I.back}</a><div class="mid">To read</div></div></div>
    <div class="col shelf">${list.map(s => `<article class="pick"><h2>${esc(s.title)}</h2><div class="by">${meta(s)}</div><p>${esc(s.summary)}</p>
      <div class="acts"><a class="btn go" href="#/read/${esc(s.id)}">Read</a>
      <button class="linkbtn" data-finish="${esc(s.id)}">Finished</button></div></article>`).join("")
      || `<div class="empty">Nothing here yet. Swipe right on a story to keep it.</div>`}</div>`;
}

// ───────── reader: the whole story on one page ─────────
let R = null;
async function renderReader(id) {
  const s = SHELF.find(x => x.id === id);
  if (!s) { location.replace("#/"); return; }
  const { sections, glossary = [] } = await getJSON(`stories/${encodeURIComponent(id)}.json`);
  keep(s);
  R = { s, p: prog(s) };
  const used = new Set();
  document.body.classList.add("reading"); wake(true);
  app.innerHTML = `<div class="bar"><div class="in"><a class="ib" href="#/list" aria-label="Back">${I.back}</a><div class="mid"></div></div></div>
    <article class="story">
      <h1>${esc(s.title)}</h1>
      <div class="meta">${meta(s)}</div>
      <div id="thread">${sections.map((b, k) => `<section class="sec${k === 0 ? " first" : ""}" data-sec="${k}">${md(b, { gloss: glossary, used })}</section>`).join("")}</div>
      <div class="end"><p class="tbc">The end.</p>
        ${glossary.length ? `<h4>Words</h4><ul class="wordlist">${glossary.map(g => `<li><b>${esc(g.word)}</b>${esc(g.hint)}</li>`).join("")}</ul>` : ""}
        <div class="endnext"><button class="primary" data-act="done"><span>Finished</span>${I.right}</button></div></div>
      <div class="after"></div>
    </article>`;
  const firstP = $(".sec p");
  rulerH = firstP ? parseFloat(getComputedStyle(firstP).lineHeight) : S.settings.fs * 1.7;
  setRulerTop();
  restorePlace();
}

// ruler: a clear band at eye level; tap any line to move it there
const barBottom = () => ($(".bar")?.getBoundingClientRect().bottom || 0);
const dockTop = () => ($(".dock")?.getBoundingClientRect().top || innerHeight);
const clampRuler = (top, h = rulerH || S.settings.fs * 1.7) => Math.min(Math.max(barBottom(), top), dockTop() - h - 8);
const rulerTopPx = () => clampRuler(innerHeight * (S.settings.rulerPos ?? 0.3));
let rulerH = 0;
function setRulerTop(top = rulerTopPx(), h = rulerH) {
  const r = document.documentElement.style;
  r.setProperty("--ruler-top", top + "px");
  if (h) r.setProperty("--ruler-h", h + "px");
}
addEventListener("resize", () => setRulerTop());
function scrollToEl(el) {
  if (!el) return;
  const y = el.getBoundingClientRect().top + scrollY - rulerTopPx() + 4;
  scrollTo({ top: Math.max(0, y), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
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
  save(); setRulerTop(top, lh);
});

// remember exactly where you are, measured at the ruler line, so reopening puts you back on the same line
function placeNow() {
  const y = rulerTopPx() + 2;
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
  if (old && old.k === pl.k && Math.abs(old.f - pl.f) < 0.02) return;
  R.p.place = pl; R.p.t = Date.now(); save(); sync.soon();
}
function leaving() { setPlace(); sync.push(true); }
addEventListener("pagehide", leaving);
function restorePlace() {
  const pl = R.p.place;
  R.settle = Date.now() + 1500;
  if (!pl || pl.k < 0) return;
  const sec = $(`[data-sec="${pl.k}"]`);
  if (!sec) return;
  const go = () => { const r = sec.getBoundingClientRect(); scrollTo(0, Math.max(0, scrollY + r.top + r.height * pl.f - rulerTopPx() - 2)); };
  go();
  document.fonts?.ready.then(go);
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
    <h3>Phone and laptop</h3>
    <p class="note">What you've finished, what you've passed on and where you are in a story follow you on every device
      automatically.</p>
  </div>`;
}

// ───────── one click handler ─────────
document.addEventListener("click", e => {
  const t = e.target.closest("[data-act],[data-toggle],[data-fs],[data-finish]");
  if (!t) return;
  const d = t.dataset, st = S.settings;
  if (d.finish) { markDone(SHELF.find(s => s.id === d.finish)); return renderList(); }
  if (d.toggle) { st[d.toggle] = !st[d.toggle]; save(); applySettings(); return renderSettings(); }
  if (d.fs) { st.fs = Math.min(26, Math.max(15, st.fs + +d.fs)); save(); applySettings(); return renderSettings(); }
  switch (d.act) {
    case "done": markDone(R.s); location.hash = kept().length ? "#/list" : "#/"; return;
  }
});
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
addEventListener("hashchange", closeDict);
