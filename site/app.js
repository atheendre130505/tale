// Tale — a calm daily reader for fiction. One or two stories a day across every genre, read a section at a time,
// with short meanings above the harder words. Everything you do here (what you've read, your likes, your questions,
// your keys) stays on this device.
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const WPM = 240;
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
const DEF = { settings: { theme: "auto", font: "source", fs: 19, ruler: true, bionic: false, hints: true, awake: true,
                          key: "", groq: "", model: "", rulerPos: 0.3, fav: [] },
              progress: {}, chats: {}, taste: {}, lastGenre: "" };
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

// ───────── look ─────────
function effectiveTheme() {                                // "auto": dark from 7 pm to 7 am
  if (S.settings.theme !== "auto") return S.settings.theme;
  const h = new Date().getHours();
  return h >= 19 || h < 7 ? "dark" : "light";
}
setInterval(() => { if (document.documentElement.dataset.theme !== effectiveTheme()) applySettings(); }, 60000);
function applySettings() {
  const st = S.settings, r = document.documentElement;
  r.dataset.theme = effectiveTheme(); r.dataset.font = st.font;
  r.style.setProperty("--fs", st.fs + "px");
  document.body.classList.toggle("ruler-on", !!st.ruler);
  document.body.classList.toggle("hints", !!st.hints);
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
  applySettings();
  if (document.body.classList.contains("reading")) wake(true);
});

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
  document.body.classList.remove("reading"); wake(false); hidePill(); R = null;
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
  const started = up && S.progress[pkey(up.date, up.s)]?.sec > 1;
  app.innerHTML = `<div class="bar"><div class="in"><div class="word">Tale</div>
      <div class="mid"></div><a class="ib" href="#/settings" aria-label="Settings">${I.gear}</a></div></div>
    <div class="col">
      <div class="hello"><h1>${greeting()}</h1><p>${new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p></div>
      ${up ? `<button class="begin" data-go="#/read/${up.date}/${encodeURIComponent(up.s.id)}"><div>
          <div class="lab">${started ? "Continue reading" : "Up next"} · ${esc(up.s.genre)}</div><div class="t">${esc(up.s.title)}</div>
          ${metricsHTML(up.s)}</div><div class="go">${I.right}</div></button>`
        : INDEX.length ? `<div class="hello" style="padding:24px 0 34px"><p>You're all caught up. Tomorrow's stories arrive in the morning.</p></div>`
        : `<div class="hello" style="padding:24px 0 34px"><p>No stories yet. The first ones are written the morning after setup.</p></div>`}
      ${q.length > 1 ? `<section class="topic"><h2><span>Then, in this order</span><span>Score</span></h2>
        ${q.slice(1).map(x => `<div class="item static">
          <div class="t">${esc(x.s.title)}${x.s.series ? ` <small class="part">part ${x.s.series.part}</small>` : ""}</div>
          <div class="m"><span class="tag">${esc(x.s.genre)}</span><i class="dot"></i>${x.s.minutes} min<i class="dot"></i>${esc(byline(x.s))}<span class="sc">${x.score.toFixed(1)}</span></div>
          ${metricsHTML(x.s)}</div>`).join("")}</section>` : ""}
      <p class="note how">Ranked on five scores: how original the story is, how clear and simple the writing is, how much it
        makes you think, its Goodreads rating, and how gripping it is. Tap Skip in a story to read the next one first.</p>
    </div>`;
}

// ───────── reader ─────────
let R = null, attached = "", justFinished = null;

async function renderReader(date, id) {
  if (!INDEX.length) await loadIndex();
  const iss = await issue(date), list = allStories(iss);
  const s = list.find(x => x.id === id);
  if (!s) { location.hash = "#/"; return; }
  if (isRead(date, s) && justFinished !== pkey(date, s)) { location.replace("#/"); return; }   // read stories never reopen
  if (!isRead(date, s)) {                                  // no skipping ahead: the shelf decides what's next
    const up = await nextUp();
    if (up && (up.date !== date || up.s.id !== s.id)) { location.replace(`#/read/${up.date}/${encodeURIComponent(up.s.id)}`); return; }
  }
  const p = (S.progress[pkey(date, s)] ||= { sec: 1, done: false });
  p.t = Date.now(); save();
  R = { date, iss, s, p, key: pkey(date, s), used: new Set(), next: p.done ? await nextUp() : null, togo: (await readingQueue()).length };
  attached = "";
  document.body.classList.add("reading"); wake(true);
  const sc = scoreOf(s);
  app.innerHTML = `<div class="bar"><div class="in"><a class="ib" href="#/" aria-label="Shelf">${I.back}</a>
      <div class="mid">${esc(s.genre)}</div><div class="right" id="left"></div>
      ${p.done || R.togo < 2 ? "" : `<button class="installbtn" data-act="skip">Skip</button>`}</div><div class="prog"><i id="prog"></i></div></div>
    <article class="story">
      <div class="kicker">${esc(s.genre)}</div>
      <h1>${esc(s.title)}</h1>
      <div class="series">${esc(kindLine(s))}</div>
      ${s.dek ? `<p class="dek">${esc(s.dek)}</p>` : ""}
      <div class="meta">${esc(byline(s))}<i class="dot"></i>${s.minutes} min read<i class="dot"></i><span title="Average of the five scores${sc.taste ? `, ${sc.taste > 0 ? "+" : ""}${sc.taste.toFixed(1)} for your taste` : ""}">Score ${sc.total.toFixed(1)}</span></div>
      ${metricsHTML(s)}
      <div id="thread"></div><div id="end"></div><div class="after"></div>
    </article>
    <div class="dock"><div class="in"><div class="cont" id="cont"></div>
      <form class="composer" id="composer"><div id="att"></div>
        <div class="crow"><textarea id="q" rows="1" placeholder="Ask about this story" enterkeyhint="send"></textarea>
        <button class="send" id="send" type="submit" aria-label="Send" disabled>${I.up}</button></div></form></div></div>`;
  $("#thread").innerHTML = s.sections.slice(0, p.sec).map((_, k) => sectionHTML(k)).join("");
  bindComposer();
  drawBottom();
  const firstP = $(".sec p");
  rulerH = firstP ? parseFloat(getComputedStyle(firstP).lineHeight) : S.settings.fs * 1.7;
  setRulerTop();
  restorePlace();
}

function sectionHTML(k) {
  const sec = R.s.sections[k];
  return `<section class="sec${k === 0 ? " first" : ""}" data-sec="${k}">${md(sec.body, { bionic: S.settings.bionic, gloss: S.settings.hints ? R.s.glossary : null, used: R.used })}</section>
    <div class="qa" data-qa="${k}">${(S.chats[R.key] || []).filter(c => c.sec === k).map(turnHTML).join("")}</div>`;
}
const turnHTML = c => `<div class="turn-you">${c.quote ? `<span class="quote">${esc(c.quote.slice(0, 240))}</span>` : ""}${esc(c.q)}</div><div class="turn-ai">${md(c.a)}</div>`;

function drawBottom() {
  const { s, p } = R;
  const left = s.sections.slice(p.sec).reduce((n, x) => n + x.body.split(/\s+/).length, 0);
  $("#left").textContent = p.done ? "read" : `${Math.max(1, Math.round(left / WPM + .4))} min left`;
  $("#prog").style.width = (100 * (p.done ? 1 : p.sec / (s.sections.length + 1))) + "%";
  const c = $("#cont");
  if (p.sec < s.sections.length) c.innerHTML = `<button data-act="continue">${I.down}<span>Continue</span></button>`;
  else if (!p.done) c.innerHTML = `<button class="primary" data-act="finish"><span>${s.series && !s.series.last ? "Finish this part" : "The end"}</span></button>`;
  else {
    drawEnd();
    c.innerHTML = R.next ? `<button class="primary" data-go="#/read/${R.next.date}/${encodeURIComponent(R.next.s.id)}"><span>Next: ${esc(R.next.s.title)}</span>${I.right}</button>`
                         : `<button data-go="#/"><span>You've read everything on the shelf</span></button>`;
  }
}

function drawEnd() {
  const s = R.s;
  $("#end").innerHTML = `<div class="end">
    ${s.glossary?.length ? `<h4>Words from this ${s.series ? "part" : "story"}</h4><ul class="wordlist">${s.glossary.map(g => `<li><b>${esc(g.word)}</b>${esc(g.hint)}</li>`).join("")}</ul>` : ""}
    ${s.ask?.length ? `<h4>Talk about it</h4><div class="chiprow">${s.ask.map(q => `<button class="chip" data-askq="${esc(q)}">${esc(q)}</button>`).join("")}</div>` : ""}
    <h4>About</h4><p class="credit">${esc(s.series ? s.series.title : s.title)}${s.credit?.author ? ` · ${esc(s.credit.author)}` : ""}${s.credit?.year ? `, ${s.credit.year}` : ""}<br>
      ${esc(s.credit?.license || "")}${s.credit?.url ? ` · <a href="${esc(s.credit.url)}" target="_blank" rel="noopener">the whole book</a>` : ""}</p>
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
  if (!S.settings.ruler || !R || !e.target.closest(".story") || e.target.closest("button, a, summary") || !getSelection().isCollapsed) return;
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
  R.p.place = placeNow(); save();
}
function leaving() { setPlace(); }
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

function cont() {
  const { s, p } = R;
  if (p.sec >= s.sections.length) return;
  p.sec++;
  const k = p.sec - 1;
  $("#thread").insertAdjacentHTML("beforeend", sectionHTML(k));
  drawBottom();
  scrollToEl($(`[data-sec="${k}"]`));
  p.place = { k, f: 0 }; R.settle = Date.now() + 1200; save();
}
function markRead(key) {
  const p = (S.progress[key] ||= { sec: 1 });
  if (!p.done) {
    p.done = true; p.at = Date.now();
    const g = R?.s.genre;
    if (g) S.taste[g] = Math.min(3, Math.round(((S.taste[g] || 0) + 0.15) * 100) / 100);   // read to the end: a little up
  }
  S.lastGenre = R?.s.genre || S.lastGenre;
  save();
}
async function finish() { justFinished = R.key; markRead(R.key); $(".installbtn")?.remove(); R.next = await nextUp(); drawBottom(); setTimeout(() => scrollToEl($("#end")), 60); }
// Skip: open the next story and put this one right behind it. Your place in it is kept. A skip also nudges its genre
// down a little (finishing one nudges it back up), which is the only way your taste is learned: no ratings to give.
async function skip() {
  const q = await readingQueue(), i = q.findIndex(x => pkey(x.date, x.s) === R.key), n = q[i === 0 ? 1 : 0];
  if (!n) return toast("Nothing else on the shelf yet");
  (S.after ||= {})[R.key] = pkey(n.date, n.s);
  delete S.after[pkey(n.date, n.s)];                     // skipping back and forth just swaps the two again
  R.p.t = 0;
  const g = R.s.genre;
  S.taste[g] = Math.max(-3, Math.round(((S.taste[g] || 0) - 0.3) * 100) / 100);
  setPlace(); save();
  (S.progress[pkey(n.date, n.s)] ||= { sec: 1, done: false }).t = Date.now(); save();
  location.hash = `#/read/${n.date}/${encodeURIComponent(n.s.id)}`;
}

// ───────── selection → attach to the question box ─────────
const pill = $("#askpill");
let selQuote = "", selSec = 0;
function hidePill() { pill.hidden = true; }
document.addEventListener("selectionchange", () => {
  clearTimeout(pill._t);
  pill._t = setTimeout(() => {
    const sel = getSelection();
    const text = sel && !sel.isCollapsed ? sel.toString().trim() : "";
    const node = sel?.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    const sec = node?.closest?.(".sec");
    if (!text || text.length < 3 || !sec || !R) return hidePill();
    selQuote = text; selSec = +sec.dataset.sec;
    const rc = sel.getRangeAt(0).getBoundingClientRect();
    pill.style.left = Math.min(innerWidth - 90, Math.max(90, rc.left + rc.width / 2)) + "px";
    const below = rc.bottom + 52;
    pill.style.top = (below < innerHeight - 200 ? below : Math.max(70, rc.top - 52)) + "px";
    pill.hidden = false;
  }, 250);
});
pill.addEventListener("pointerdown", e => e.preventDefault());
pill.addEventListener("click", () => { hidePill(); attach(selQuote, selSec); getSelection().removeAllRanges(); });
function attach(text, sec) {
  attached = text; R.attSec = sec;
  $("#att").innerHTML = text ? `<div class="attached"><span>${esc(text)}</span><button type="button" data-act="detach" aria-label="Remove">${I.x}</button></div>` : "";
  $("#q").focus(); updateSend();
}
function updateSend() { $("#send").disabled = !$("#q").value.trim(); }
function bindComposer() {
  const q = $("#q");
  q.addEventListener("input", () => { q.style.height = "auto"; q.style.height = Math.min(150, q.scrollHeight) + "px"; updateSend(); });
  q.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !matchMedia("(pointer:coarse)").matches) { e.preventDefault(); ask(q.value); } });
  $("#composer").addEventListener("submit", e => { e.preventDefault(); ask(q.value); });
}

// ───────── asking (Groq or Gemini, streamed, straight from this device; never spoils what you haven't read) ─────────
async function ask(q) {
  q = q.trim(); if (!q || !R) return;
  const quote = attached, sec = attached ? R.attSec : Math.max(0, R.p.sec - 1);
  attached = ""; $("#att").innerHTML = ""; $("#q").value = ""; $("#q").style.height = "auto"; $("#q").blur(); updateSend();
  const qa = $(`[data-qa="${sec}"]`);
  qa.insertAdjacentHTML("beforeend", `<div class="turn-you">${quote ? `<span class="quote">${esc(quote.slice(0, 240))}</span>` : ""}${esc(q)}</div>`);
  const you = qa.lastElementChild;
  const out = document.createElement("div"); out.className = "turn-ai typing"; qa.appendChild(out);
  scrollToEl(you);
  const groqKey = S.settings.groq, key = S.settings.key;
  if (!groqKey && !key) { out.className = "turn-ai"; out.innerHTML = `<p>To ask questions, add a free Groq key once in <a href="#/settings">Settings</a> (from console.groq.com).</p>`; return; }

  const s = R.s, readSoFar = s.sections.slice(0, R.p.done ? s.sections.length : R.p.sec).map(x => x.body).join("\n\n");
  const sys = `I'm reading ${s.series ? `part ${s.series.part} of ${s.series.title}` : `the story "${s.title}"`}${s.credit?.author ? ` by ${s.credit.author}` : ""}.
Answer my questions about it in simple, friendly words, as short as the question allows. Explain old or unusual words,
references and customs when they come up. Never reveal anything that happens after the part I have read so far
(below), even if you know the book: no spoilers.

WHAT I HAVE READ SO FAR
${readSoFar}`;
  const hist = (S.chats[R.key] || []).slice(-4);
  const user = (quote ? `"${quote}"\n\n` : "") + q;
  const tries = [];
  if (groqKey) for (const m of ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"]) tries.push(["groq", m]);
  if (key) for (const m of [S.settings.model, R.iss.model, "gemini-3-flash-preview", "gemini-flash-latest"].filter((m, i, a) => m && a.indexOf(m) === i)) tries.push(["gemini", m]);
  let text = "", err = "";
  for (const [prov, m] of tries) {
    try {
      const r = prov === "groq"
        ? await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${groqKey}` },
            body: JSON.stringify({ model: m, stream: true, temperature: 0.6, max_completion_tokens: 2048,
              messages: [{ role: "system", content: sys }, ...hist.flatMap(c => [{ role: "user", content: (c.quote ? `"${c.quote}"\n\n` : "") + c.q }, { role: "assistant", content: c.a }]), { role: "user", content: user }] }) })
        : await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:streamGenerateContent?alt=sse`, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, generationConfig: { temperature: 0.6, maxOutputTokens: 2048 },
              contents: [...hist.flatMap(c => [{ role: "user", parts: [{ text: (c.quote ? `"${c.quote}"\n\n` : "") + c.q }] }, { role: "model", parts: [{ text: c.a }] }]), { role: "user", parts: [{ text: user }] }] }) });
      if (!r.ok) { err = `${prov} ${r.status}`; continue; }
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:") || line === "data: [DONE]") continue;
          try {
            const j = JSON.parse(line.slice(5));
            text += prov === "groq" ? (j.choices?.[0]?.delta?.content || "") : (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
          } catch {}
          out.innerHTML = md(text);
        }
      }
      if (text) { if (prov === "gemini" && S.settings.model !== m) { S.settings.model = m; save(); } break; }
    } catch (e) { err = String(e); }
  }
  out.classList.remove("typing");
  if (!text) { out.classList.add("err"); out.textContent = navigator.onLine ? `Couldn't get an answer (${err || "empty reply"}). Check your key in Settings.` : "You're offline."; return; }
  (S.chats[R.key] ||= []).push({ sec, quote, q, a: text, at: Date.now() });
  save();
}

// ───────── settings ─────────
function renderSettings() {
  const st = S.settings;
  const seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${st[k] === v ? "on" : ""}" data-set="${k}" data-val="${v}">${l}</button>`).join("")}</div>`;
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
    <div class="row"><label>Theme<small>Auto turns dark from 7 pm to 7 am</small></label>${seg("theme", [["auto", "Auto"], ["light", "Light"], ["sepia", "Sepia"], ["dark", "Dark"]])}</div>
    <div class="row"><label>Typeface</label>${seg("font", [["source", "Serif"], ["literata", "Literata"], ["atkinson", "Atkinson"]])}</div>
    <div class="row"><label>Text size<small>${st.fs}px</small></label><div class="seg"><button data-fs="-1">A−</button><button data-fs="1">A+</button></div></div>
    <div class="row"><label>Reading ruler<small>A clear band at eye level; tap any line to move it</small></label>${sw("ruler")}</div>
    <div class="row"><label>Word hints<small>Short meanings above harder words, like Kindle's Word Wise</small></label>${sw("hints")}</div>
    <div class="row"><label>Fixation bold<small>Bolds the start of each word. The evidence for it is weak; keep it only if you like it.</small></label>${sw("bionic")}</div>
    <div class="row"><label>Keep the screen on while reading</label>${sw("awake")}</div>
    <p class="preview">${md("The old captain gave a **wan** smile and pointed at the **quay**.", { gloss: st.hints ? [{ word: "wan", hint: "pale, tired" }, { word: "quay", hint: "boat dock" }] : null })}</p>
    <h3>Questions</h3>
    <div class="row" style="display:block"><label>Groq API key<small>Free from console.groq.com → API Keys. Stored only on this device.</small></label>
      <input class="field" id="groq" type="password" autocomplete="off" placeholder="gsk_…" value="${esc(st.groq || "")}"></div>
    <div class="row" style="display:block"><label>Gemini API key (optional backup)<small>Free from Google AI Studio.</small></label>
      <input class="field" id="key" type="password" autocomplete="off" placeholder="AIza…" value="${esc(st.key)}"></div>
    <h3>History</h3>
    <p class="note">What you've read and liked stays on this device.</p>
    <p style="margin-bottom:60px"><button class="btn" data-act="reset">Clear reading history</button> <button class="btn" data-act="reset-taste">Reset my likes</button></p>
  </div>`;
  $("#key").addEventListener("change", e => { st.key = e.target.value.trim(); save(); toast(st.key ? "Key saved" : "Key removed"); });
  $("#groq").addEventListener("change", e => { st.groq = e.target.value.trim(); save(); toast(st.groq ? "Groq key saved" : "Groq key removed"); });
}

// ───────── one click handler ─────────
document.addEventListener("click", e => {
  const t = e.target.closest("[data-go],[data-act],[data-askq],[data-set],[data-toggle],[data-fs],[data-fav]");
  if (!t) return;
  const d = t.dataset, st = S.settings;
  if (d.go) { location.hash = d.go; return; }
  if (d.askq) return ask(d.askq);
  if (d.fav) { st.fav = st.fav.includes(d.fav) ? st.fav.filter(g => g !== d.fav) : [...st.fav, d.fav]; save(); return renderSettings(); }
  if (d.set) { st[d.set] = d.val; save(); applySettings(); return renderSettings(); }
  if (d.toggle) { st[d.toggle] = !st[d.toggle]; save(); applySettings(); return renderSettings(); }
  if (d.fs) { st.fs = Math.min(26, Math.max(15, st.fs + +d.fs)); save(); applySettings(); return renderSettings(); }
  switch (d.act) {
    case "continue": return cont();
    case "finish": return finish();
    case "skip": return skip();
    case "detach": attached = ""; $("#att").innerHTML = ""; return;
    case "reset": if (confirm("Clear what you've read and your questions on this device?")) { S.progress = {}; S.chats = {}; save(); toast("Cleared"); renderSettings(); } return;
    case "reset-taste": S.taste = {}; st.fav = []; save(); toast("Likes reset"); return renderSettings();
  }
});
addEventListener("keydown", e => {   // laptop: Space or → continues
  if (!R || /TEXTAREA|INPUT/.test(document.activeElement?.tagName)) return;
  if (e.key === " " || e.key === "ArrowRight") { e.preventDefault(); if (R.p.sec < R.s.sections.length) cont(); else if (!R.p.done) finish(); }
});

applySettings();
navigator.storage?.persist?.().catch(() => {});
loadIndex().then(route);
