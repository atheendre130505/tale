// Tale — a calm daily reader for fiction. One or two stories a day across every genre, each on one page, with short
// meanings above the harder words. Everything you do here (what you've read, what you skip) stays on this device.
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
const GENRES = ["Sci-fi", "Fantasy", "Mystery", "Horror", "Romance", "Adventure", "Humor", "Literary"];
const KEEP_DAYS = 30;

// ───────── storage (device only) ─────────
const DEF = { settings: { fs: 19, awake: true, rulerPos: 0.3, fav: [] },
              progress: {}, chats: {}, taste: {}, lastGenre: "", after: {}, metaT: {} };
let S;
try { const raw = JSON.parse(localStorage.getItem("tale") || "{}");
      S = { ...structuredClone(DEF), ...raw, settings: { ...DEF.settings, ...(raw.settings || {}) } }; }
catch { S = structuredClone(DEF); }
const save = () => { try { localStorage.setItem("tale", JSON.stringify(S)); } catch {} };
addEventListener("storage", e => { if (e.key === "tale") try { const o = JSON.parse(e.newValue || "{}"); Object.assign(S.progress, o.progress || {}); } catch {} });
const dayKey = t => new Date(t).toLocaleDateString("en-CA");
(function prune() {                                        // forget stories older than a month
  const cut = dayKey(Date.now() - KEEP_DAYS * 864e5);
  for (const k of Object.keys(S.progress)) if (k.slice(0, 10) < cut) { delete S.progress[k]; delete S.chats[k]; }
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
let toastT;
function toast(msg, ms = 1800) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), ms); }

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
// for each story, whether it's read and exactly where you are in it; plus the skip order and what your skips and
// finishes have taught it about your taste. Each device sends its changes within a few seconds, checks for the
// other's every 15 s while open and at once when you come back to it. The server merges: "read" is never undone, the
// newer place wins, the newer skip order wins. The key is Supabase's public site key, meant to live in page code: it
// can read, and write only through that merge.
const SB = "https://nnaurcreujedzmehadom.supabase.co", SBK = "sb_publishable_65MKC44yF7_IlH10WgmLnA_WjbQo9kP";
const SHARED = ["after", "taste", "lastGenre", "fav"];
S.after ||= {}; S.metaT ||= {};
const getShared = k => k === "fav" ? S.settings.fav : S[k];
const setShared = (k, v) => { if (k === "fav") S.settings.fav = v || []; else S[k] = v ?? (k === "lastGenre" ? "" : {}); };
function stamp(...ks) { for (const k of ks) S.metaT[k] = Date.now(); }
const sig = x => JSON.stringify([!!x.done, x.at || 0, x.place || null, x.t || 0]);
const sync = {
  since: "", sent: {}, sentMeta: {}, timer: null, busy: null, dirty: false,
  hdr: { apikey: SBK },
  rows() { return Object.entries(S.progress).map(([key, p]) => ({ key, done: !!p.done, at: p.at || 0, place: p.place || null, t: p.t || 0 })); },
  async pull() {
    if (this.busy) await this.busy.catch(() => {});
    const q = this.since ? `&updated_at=gt.${encodeURIComponent(this.since)}` : "";
    const [r, m] = await Promise.all([
      fetch(`${SB}/rest/v1/tale_progress?select=key,done,at,place,t,updated_at&order=updated_at.asc${q}`, { cache: "no-store", headers: this.hdr }),
      fetch(`${SB}/rest/v1/tale_meta?select=k,v,t`, { cache: "no-store", headers: this.hdr })]);
    if (!r.ok || !m.ok) throw new Error(`sync ${r.status}/${m.status}`);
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
    for (const x of await m.json()) {
      this.sentMeta[x.k] = x.t;
      if ((x.t || 0) > (S.metaT[x.k] || 0)) { setShared(x.k, x.v); S.metaT[x.k] = x.t; changed = true; }
    }
    if (changed) save();
    if (this.rows().some(x => this.sent[x.key] !== sig(x)) || SHARED.some(k => (S.metaT[k] || 0) > (this.sentMeta[k] || 0))) this.soon(500);
    return changed;
  },
  soon(ms = 2000) { this.dirty = true; clearTimeout(this.timer); this.timer = setTimeout(() => this.push(), ms); },
  push(final = false) {
    if (!this.dirty) return this.busy || Promise.resolve();
    clearTimeout(this.timer);
    const run = async () => {
      this.dirty = false;
      const rows = this.rows().filter(x => this.sent[x.key] !== sig(x));
      const meta = {};
      for (const k of SHARED) if ((S.metaT[k] || 0) > (this.sentMeta[k] || 0)) meta[k] = { v: getShared(k), t: S.metaT[k] };
      if (!rows.length && !Object.keys(meta).length) return;
      const r = await fetch(`${SB}/rest/v1/rpc/tale_put`, { method: "POST", keepalive: final,
        headers: { ...this.hdr, "Content-Type": "application/json" }, body: JSON.stringify({ rows, meta }) });
      if (!r.ok) throw new Error(r.status);
      for (const x of rows) this.sent[x.key] = sig(x);
      for (const k in meta) this.sentMeta[k] = meta[k].t;
    };
    return (this.busy = run().catch(() => { this.dirty = true; this.timer = setTimeout(() => this.push(), 30000); })   // offline: try again
      .finally(() => { this.busy = null; }));
  },
  async check() {                                          // look for the other device's changes and follow them
    if (document.visibilityState !== "visible") return;
    let changed;
    try { changed = await this.pull(); } catch { return; }
    if (!changed || location.hash.startsWith("#/settings")) return;
    if (!R) return route();                                  // on the shelf: show the new top story
    if (R.p.done && justFinished !== R.key) return route();  // read on the other device: on to the next
    const up = await nextUp();
    if (up && pkey(up.date, up.s) !== R.key && !R.p.done)   // you opened another story there
      return location.replace(`#/read/${up.date}/${encodeURIComponent(up.s.id)}`);
    if (Date.now() > (R.settle || 0) && R.p.place) restorePlace();   // moved on in this story there
  },
};
setInterval(() => sync.check(), 15000);

// ───────── data ─────────
let INDEX = [], ISSUES = {};
async function getJSON(u) { const r = await fetch(u, { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); return r.json(); }
// Each day's stories are written the evening before and only appear from midnight (your clock), so they're always on time.
async function loadIndex() {
  try { INDEX = (await getJSON("issues/index.json")).filter(e => e.date <= dayKey(Date.now())); } catch { INDEX = []; }
}
async function issue(date) { return (ISSUES[date] ||= await getJSON(`issues/${date}.json`)); }
const pkey = (date, s) => `${date}/${s.id}`;
const isRead = (date, s) => !!S.progress[pkey(date, s)]?.done;

// ───────── ranking: five metrics, nudged by your taste ─────────
// Originality, clarity (simple to understand), depth (makes you think) and hook are judged per story, 0-10.
// Goodreads is the book's average (0-5) for classics, mapped so 3.2★ is 0 and 4.5★ is 10; stories written for Tale
// have none and are ranked on the other four. Your taste then moves a story up to 1.5 points: genres you mark as
// favourites rise, stories you skip lower their genre a little and stories you finish raise it, and the genre you
// just read gets a small step back so the queue keeps rotating.
const METRICS = [["originality", "Originality"], ["clarity", "Clarity"], ["depth", "Depth"], ["goodreads", "Goodreads"], ["hook", "Hook"]];
const grTo10 = g => Math.max(0, Math.min(10, (g - 3.2) / 1.3 * 10));
function metricVals(s) {
  const r = s.rating || {};
  return { originality: r.originality, clarity: r.clarity, depth: r.depth, hook: r.hook, goodreads: r.goodreads == null ? null : grTo10(r.goodreads) };
}
function tasteNudge(s) {
  let t = (S.taste[s.genre] || 0) * 0.5 + (S.settings.fav.includes(s.genre) ? 0.8 : 0);
  if (S.lastGenre && S.lastGenre === s.genre && !s.series) t -= 0.4;
  return Math.max(-1.5, Math.min(1.5, t));
}
function scoreOf(s) {
  const v = Object.values(metricVals(s)).filter(x => typeof x === "number");
  const base = v.length ? v.reduce((a, b) => a + b, 0) / v.length : 5;
  return { base, taste: tasteNudge(s), total: Math.max(0, Math.min(10, base + tasteNudge(s))) };
}
function metricsHTML(s) {
  const v = metricVals(s), best = Math.max(...Object.values(v).filter(x => typeof x === "number"));
  return `<div class="mx">${METRICS.map(([k, label]) => {
    const x = v[k];
    if (x == null) return `<span title="No Goodreads rating: written for Tale">${label} <b>–</b></span>`;
    const shown = k === "goodreads" ? `${s.rating.goodreads.toFixed(1)}★` : x.toFixed(1);
    return `<span class="${x === best ? "top" : ""}">${label} <b>${shown}</b></span>`;
  }).join("")}</div>`;
}

const allStories = iss => iss.stories || [];
// Every unread story from the last month, best score first. The story you last opened stays first until you finish
// it, and a serial's parts always come in order (part 4 waits until part 3 is read).
async function readingQueue() {
  if (!INDEX.length) await loadIndex();
  const out = [];
  for (const e of INDEX.slice(0, KEEP_DAYS)) {
    const iss = await issue(e.date).catch(() => null);
    if (!iss) continue;
    for (const s of allStories(iss)) if (!isRead(e.date, s)) out.push({ date: e.date, s, iss, score: scoreOf(s).total });
  }
  const firstPart = new Map();
  for (const q of out) if (q.s.series) {
    const k = q.s.series.title, f = firstPart.get(k);
    if (!f || q.s.series.part < f.s.series.part) firstPart.set(k, q);
  }
  const ready = out.filter(q => !q.s.series || firstPart.get(q.s.series.title) === q);
  const opened = q => S.progress[pkey(q.date, q.s)]?.t || 0;
  const last = ready.reduce((m, q) => (opened(q) > (m ? opened(m) : 0) ? q : m), null);
  const order = ready.sort((a, b) => (b === last) - (a === last) || b.score - a.score || b.date.localeCompare(a.date));
  // a skipped story sits right behind the one that was next when you skipped it (1 becomes 2, 2 becomes 1)
  for (const [k, behind] of Object.entries(S.after || {})) {
    const i = order.findIndex(q => pkey(q.date, q.s) === k), j = order.findIndex(q => pkey(q.date, q.s) === behind);
    if (i < 0 || j < 0) { if (i < 0) delete S.after[k]; continue; }
    const [x] = order.splice(i, 1);
    order.splice(order.indexOf(order.find(q => pkey(q.date, q.s) === behind)) + 1, 0, x);
  }
  return order;
}
async function nextUp() { return (await readingQueue())[0] || null; }
const kindLine = s => s.series ? `${cap(s.kind)} · part ${s.series.part}${s.series.last ? " (the end)" : ` of about ${s.series.of}`}`
                                : s.origin === "original" ? "Short story · written for Tale" : "Classic short story";
const cap = t => t ? t[0].toUpperCase() + t.slice(1) : "";
const byline = s => [s.credit?.author, s.credit?.year].filter(Boolean).join(", ");

// ───────── router ─────────
async function route() {
  const [view, a, b] = location.hash.replace(/^#\/?/, "").split("/");
  document.body.classList.remove("reading"); wake(false); R = null;
  scrollTo(0, 0);
  try {
    if (view === "read") return await renderReader(a, decodeURIComponent(b));
    if (view === "settings") return renderSettings();
    return await renderHome();
  } catch (e) {
    app.innerHTML = `<div class="col"><div class="empty">Couldn't load the stories.<br><small>${esc(String(e))}</small><br><br><button class="btn" onclick="location.reload()">Try again</button></div></div>`;
  }
}
addEventListener("hashchange", route);

// ───────── home: the shelf, best first ─────────
function greeting() { const h = new Date().getHours(); return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }
async function renderHome() {
  await loadIndex();
  const q = await readingQueue(), up = q[0] || null;
  const started = up && !!S.progress[pkey(up.date, up.s)]?.place;
  app.innerHTML = `<div class="bar"><div class="in"><div class="word">Tale</div>
      <div class="mid"></div><a class="ib" href="#/settings" aria-label="Settings">${I.gear}</a></div></div>
    <div class="col">
      <div class="hello"><h1>${greeting()}</h1><p>${new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p></div>
      ${up ? `<button class="begin" data-go="#/read/${up.date}/${encodeURIComponent(up.s.id)}"><div>
          <div class="lab">${started ? "Continue reading" : "Up next"} · ${esc(up.s.genre)}</div><div class="t">${esc(up.s.title)}</div>
          ${metricsHTML(up.s)}</div><div class="go">${I.right}</div></button>
          ${q.length > 1 ? `<div class="skiprow"><button class="linkbtn" data-act="skip">Skip</button></div>` : ""}`
        : INDEX.length ? `<div class="hello" style="padding:24px 0 34px"><p>You're all caught up. Tomorrow's stories arrive at midnight.</p></div>`
        : `<div class="hello" style="padding:24px 0 34px"><p>No stories yet.</p></div>`}
    </div>`;
}

// ───────── reader: the whole story on one page ─────────
let R = null, justFinished = null;

async function renderReader(date, id) {
  if (!INDEX.length) await loadIndex();
  const iss = await issue(date), list = allStories(iss);
  const s = list.find(x => x.id === id);
  if (!s) { location.hash = "#/"; return; }
  if (isRead(date, s) && justFinished !== pkey(date, s)) { location.replace("#/"); return; }   // read stories never reopen
  if (!isRead(date, s)) {                                  // no jumping ahead: the shelf decides what's next
    const up = await nextUp();
    if (up && (up.date !== date || up.s.id !== s.id)) { location.replace(`#/read/${up.date}/${encodeURIComponent(up.s.id)}`); return; }
  }
  const p = (S.progress[pkey(date, s)] ||= { done: false });
  p.t = Date.now(); save(); sync.soon();
  R = { date, iss, s, p, key: pkey(date, s), used: new Set() };
  document.body.classList.add("reading"); wake(true);
  const sc = scoreOf(s);
  app.innerHTML = `<div class="bar"><div class="in"><a class="ib" href="#/" aria-label="Shelf">${I.back}</a>
      <div class="mid">${esc(s.genre)}</div></div></div>
    <article class="story">
      <div class="kicker">${esc(s.genre)}</div>
      <h1>${esc(s.title)}</h1>
      <div class="series">${esc(kindLine(s))}</div>
      ${s.dek ? `<p class="dek">${esc(s.dek)}</p>` : ""}
      <div class="meta">${esc(byline(s))}<i class="dot"></i><span title="Average of the five scores${sc.taste ? `, ${sc.taste > 0 ? "+" : ""}${sc.taste.toFixed(1)} for your taste` : ""}">Score ${sc.total.toFixed(1)}</span></div>
      ${metricsHTML(s)}
      <div id="thread">${s.sections.map((_, k) => sectionHTML(k)).join("")}</div><div id="end"></div><div class="after"></div>
    </article>`;
  drawEnd();
  const firstP = $(".sec p");
  rulerH = firstP ? parseFloat(getComputedStyle(firstP).lineHeight) : S.settings.fs * 1.7;
  setRulerTop();
  restorePlace();
}

function sectionHTML(k) {
  return `<section class="sec${k === 0 ? " first" : ""}" data-sec="${k}">${md(R.s.sections[k].body, { gloss: R.s.glossary, used: R.used })}</section>`;
}

function drawEnd() {
  const s = R.s;
  $("#end").innerHTML = `<div class="end">
    <p class="tbc">${s.series && !s.series.last ? "To be continued." : "The end."}</p>
    ${s.glossary?.length ? `<h4>Words from this ${s.series ? "part" : "story"}</h4><ul class="wordlist">${s.glossary.map(g => `<li><b>${esc(g.word)}</b>${esc(g.hint)}</li>`).join("")}</ul>` : ""}
    <h4>About</h4><p class="credit">${esc(s.series ? s.series.title : s.title)}${s.credit?.author ? ` · ${esc(s.credit.author)}` : ""}${s.credit?.year ? `, ${s.credit.year}` : ""}<br>
      ${esc(s.credit?.license || "")}${s.credit?.url ? ` · <a href="${esc(s.credit.url)}" target="_blank" rel="noopener">the whole book</a>` : ""}</p>
    <div class="endnext"><button class="primary" data-act="done"><span>${R.p.done ? "Back to the shelf" : "Finished · next story"}</span>${I.right}</button></div>
  </div>`;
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

function markRead(key) {
  const p = (S.progress[key] ||= {});
  if (!p.done) {
    p.done = true; p.at = Date.now();
    const g = R?.s.genre;
    if (g) S.taste[g] = Math.min(3, Math.round(((S.taste[g] || 0) + 0.15) * 100) / 100);   // read to the end: a little up
  }
  S.lastGenre = R?.s.genre || S.lastGenre;
  p.t = Date.now();
  stamp("taste", "lastGenre");
  save(); sync.soon(300);
}
async function done() {
  markRead(R.key);
  await sync.push();                                     // tell the other device before moving on
  const n = await nextUp();
  location.hash = n ? `#/read/${n.date}/${encodeURIComponent(n.s.id)}` : "#/";
}

// Skip (on the shelf): the next story moves to the top and the skipped one sits right behind it, so 1 becomes 2 and
// 2 becomes 1. Your place in it is kept. A skip also nudges its genre down a little (finishing one nudges it back up);
// that is the only way your taste is learned: there's nothing to rate.
async function skip() {
  const q = await readingQueue();
  if (q.length < 2) return toast("Nothing else on the shelf yet");
  const [a, b] = q, ka = pkey(a.date, a.s), kb = pkey(b.date, b.s);
  (S.after ||= {})[ka] = kb;
  delete S.after[kb];                                    // skipping back and forth just swaps the two again
  (S.progress[ka] ||= { done: false }).t = 0;
  (S.progress[kb] ||= { done: false }).t = Date.now();
  S.taste[a.s.genre] = Math.max(-3, Math.round(((S.taste[a.s.genre] || 0) - 0.3) * 100) / 100);
  stamp("after", "taste");
  save(); sync.soon(300); renderHome();
}

// ───────── settings ─────────
function renderSettings() {
  const st = S.settings;
  const sw = k => `<button class="switch ${st[k] ? "on" : ""}" data-toggle="${k}" aria-label="${k}"></button>`;
  const lean = g => { const t = S.taste[g] || 0; return t > 0.4 ? " · more" : t < -0.4 ? " · less" : ""; };
  app.innerHTML = `<div class="bar"><div class="in"><a class="ib" href="#/" aria-label="Back">${I.back}</a><div class="mid"></div></div></div>
  <div class="col set">
    <h2>Settings</h2>
    <h3>What you like</h3>
    <p class="note">Every genre keeps coming round. Tap any you love to lift them on your shelf (optional).
      Skipping a story lowers its genre a little; reading one to the end raises it.</p>
    <div class="chips">${GENRES.map(g => `<button class="tchip ${st.fav.includes(g) ? "on" : ""}" data-fav="${g}">${g}${lean(g)}</button>`).join("")}</div>
    <h3>Reading</h3>
    <div class="row"><label>Text size<small>${st.fs}px</small></label><div class="seg"><button data-fs="-1">A−</button><button data-fs="1">A+</button></div></div>
    <div class="row"><label>Keep the screen on while reading</label>${sw("awake")}</div>
    <p class="preview">${md("The old captain gave a **wan** smile and pointed at the **quay**.", { gloss: [{ word: "wan", hint: "pale, tired" }, { word: "quay", hint: "boat dock" }] })}</p>
    <h3>Phone and laptop</h3>
    <p class="note">What you've read, where you are in a story and what you've skipped follow you on every device
      automatically.</p>
    <p style="margin-bottom:60px"><button class="btn" data-act="reset-taste">Reset my likes</button></p>
  </div>`;
}

// ───────── one click handler ─────────
document.addEventListener("click", e => {
  const t = e.target.closest("[data-go],[data-act],[data-toggle],[data-fs],[data-fav]");
  if (!t) return;
  const d = t.dataset, st = S.settings;
  if (d.go) { location.hash = d.go; return; }
  if (d.fav) { st.fav = st.fav.includes(d.fav) ? st.fav.filter(g => g !== d.fav) : [...st.fav, d.fav]; stamp("fav"); save(); sync.soon(); return renderSettings(); }
  if (d.toggle) { st[d.toggle] = !st[d.toggle]; save(); applySettings(); return renderSettings(); }
  if (d.fs) { st.fs = Math.min(26, Math.max(15, st.fs + +d.fs)); save(); applySettings(); return renderSettings(); }
  switch (d.act) {
    case "done": return done();
    case "skip": return skip();
    case "reset-taste": S.taste = {}; st.fav = []; stamp("taste", "fav"); save(); sync.soon(); toast("Likes reset"); return renderSettings();
  }
});
applySettings();
navigator.storage?.persist?.().catch(() => {});
Promise.race([sync.pull().catch(() => {}), new Promise(r => setTimeout(r, 4000))]).finally(() => loadIndex().then(route));
