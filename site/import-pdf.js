// PDFs, scans and photos of pages -> text and pictures, kept apart.
// A PDF with real text: its words are read from the file (vendor/pdf.js), and its pictures are cut from the page.
// A scan: each page is drawn large and read by Tesseract (vendor/ocr, English) here in the browser; whatever on the
// page is ink but not text is cut out and kept as a picture.
(function () {
  const { Oops, tidy, count, TITLED, ROMAN } = Import;
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

  // ── OCR ──
  let team = null;                                         // a few readers working side by side
  async function readers() {
    if (team) return team;
    if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "vendor/ocr/tesseract.min.js"; s.onload = ok; s.onerror = () => no(new Oops("the text reader (OCR) couldn't be loaded; check your connection")); document.head.append(s); });
    const dir = new URL("vendor/ocr", location.href).href, n = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2), Math.floor((navigator.deviceMemory || 4) / 1.5)));
    team = await Promise.all(Array.from({ length: n }, async () => {
      const w = await Tesseract.createWorker("eng", 1, { workerPath: `${dir}/worker.min.js`, corePath: dir, langPath: dir, workerBlobURL: false, gzip: true });
      await w.setParameters({ tessedit_pageseg_mode: "3", user_defined_dpi: "300" });
      return w;
    }));
    return team;
  }
  async function dismiss() { const t = team; team = null; if (t) await Promise.all(t.map(w => w.terminate().catch(() => { }))); }
  const linesOf = d => (d.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines));
  const sureness = ls => { let n = 0, s = 0; for (const l of ls) for (const w of l.words) if (/\w/.test(w.text)) { n += w.text.length; s += w.confidence * w.text.length; } return n ? s / n : 0; };
  // Letters that old print makes look alike. A word is changed only if it isn't a word and exactly one swap makes it one.
  const ALIKE = [["1", "i"], ["1", "l"], ["0", "o"], ["5", "s"], ["8", "B"], ["h", "li"], ["li", "h"], ["m", "in"], ["in", "m"], ["n", "ri"], ["rn", "m"], ["m", "rn"], ["c", "e"], ["e", "c"], ["D", "B"], ["J", "l"], ["I", "l"], ["l", "I"], ["tl", "d"], ["cl", "d"], ["vv", "w"], ["ii", "u"], ["hb", "b"], ["o", "e"], ["u", "n"], ["n", "u"], ["f", "s"], ["w", "v"], ["hw", "hur"], ["Dl", "bl"], ["Db", "b"], ["y", "v"]];
  const SHORT = /^(it|in|is|if|of|on|or|to|so|no|do|go|he|me|we|be|by|my|as|at|an|am|us|up|oh|ah|ii|iv|vi|st|mr|dr)$/i, word = w => w.length > 2 ? Book.knows(w.toLowerCase()) : SHORT.test(w);
  const NT = /^(do|did|could|would|should|is|was|does|has|have|had|are|were|must|need|ai)nt$/i, LL = /^(they|you|that|there|it)(ll|ve|re)$/i;
  function mend(t, sure, next) {
    if (/^[“"‘']?[1l|\[\]!][,;]?$/.test(t) && /^[\p{Ll}]/u.test(next || "")) return t.replace(/[1l|\[\]!]/, "I");   // "1 wonder", "[ wish"
    if (/^[“"‘']?TI$/.test(t)) return t.replace("TI", "I");
    const m = t.match(/^([^\p{L}\p{N}]*)([\p{L}\p{N}]+)(.*)$/u);
    if (!m || m[2].length < 2 || /^\d+$/.test(m[2]) && !/^1[a-z]/.test(m[2]) || !/\d/.test(m[2]) && (word(m[2]) || sure > 93 || sure > 75 && Book.dialect(m[2].toLowerCase()))) return t;
    if (NT.test(m[2])) return m[1] + m[2].replace(/nt$/i, "n’t") + m[3];
    if (LL.test(m[2])) return m[1] + m[2].replace(/(ll|ve|re)$/i, "’$1") + m[3];
    const w = m[2], good = new Set();
    for (const [a, b] of ALIKE) for (let i = w.indexOf(a); i >= 0; i = w.indexOf(a, i + 1)) { const x = w.slice(0, i) + b + w.slice(i + a.length); if (word(x)) good.add(x); }
    return good.size === 1 ? m[1] + [...good][0] + m[3] : t;
  }
  async function ocr(worker, page) {                       // faint or uneven pages get a second look, and the better reading wins
    let ls = linesOf((await worker.recognize(page, {}, { text: false, blocks: true })).data), sure = sureness(ls);
    if (sure > 0 && sure < 78) {
      await worker.setParameters({ thresholding_method: "2" });
      const two = linesOf((await worker.recognize(page, {}, { text: false, blocks: true })).data), s2 = sureness(two);
      await worker.setParameters({ thresholding_method: "0" });
      if (s2 > sure) ls = two;
    }
    return ls;
  }

  // ── ink that isn't text -> picture boxes, in page pixels ──
  function findPictures(page, textBoxes) {
    const W = 220, H = Math.max(1, Math.round(W * page.height / page.width)), c = canvas(W * 3, H * 3), x = c.getContext("2d", { willReadFrequently: true });
    x.imageSmoothingQuality = "high"; x.drawImage(page, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height).data, hist = new Uint32Array(256), lum = new Uint8Array(c.width * c.height);
    for (let i = 0; i < lum.length; i++) { const l = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10; lum[i] = l; hist[lum[i]]++; }
    let paper = 255, acc = 0; while (paper > 0 && (acc += hist[paper]) < lum.length * .25) paper--;   // the paper's own shade
    const ink = new Uint8Array(W * H), sx = W / page.width, sy = H / page.height;
    for (let y = 0; y < H; y++) for (let q = 0; q < W; q++) { let n = 0; for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) if (lum[(y * 3 + j) * c.width + q * 3 + i] < paper - 38) n++; ink[y * W + q] = n >= 2 ? 1 : 0; }
    const whole = ink.slice();
    for (const b of textBoxes) for (let y = Math.max(0, Math.floor(b.y0 * sy) - 1); y <= Math.min(H - 1, Math.ceil(b.y1 * sy)); y++) for (let q = Math.max(0, Math.floor(b.x0 * sx) - 1); q <= Math.min(W - 1, Math.ceil(b.x1 * sx) + 1); q++) ink[y * W + q] = 0;
    const seen = new Uint8Array(W * H), boxes = [], missed = [], R = 3;
    for (let s = 0; s < ink.length; s++) {                 // groups of ink cells up to R apart
      if (!ink[s] || seen[s]) continue;
      const stack = [s], b = { x0: W, y0: H, x1: 0, y1: 0, n: 0 }; seen[s] = 1;
      while (stack.length) {
        const i = stack.pop(), px = i % W, py = (i - px) / W;
        b.n++; b.x0 = Math.min(b.x0, px); b.x1 = Math.max(b.x1, px); b.y0 = Math.min(b.y0, py); b.y1 = Math.max(b.y1, py);
        for (let j = Math.max(0, py - R); j <= Math.min(H - 1, py + R); j++) for (let k = Math.max(0, px - R); k <= Math.min(W - 1, px + R); k++) { const o = j * W + k; if (ink[o] && !seen[o]) { seen[o] = 1; stack.push(o); } }
      }
      const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1, edge = b.x0 < 2 || b.y0 < 2 || b.x1 > W - 3 || b.y1 > H - 3;
      if (edge && (w < W * .12 || h < H * .06)) continue;  // the dark rim of a scan
      if (w > W * .06 && h <= H * .055 && b.n > 10 && b.n > w * h * .12) missed.push(b);   // the shape of a line of text nobody read
      if (w > W * .13 && h > H * .055 && w * h > W * H * .015 && b.n > w * h * .07) boxes.push(b);
    }
    const px = b => ({ x0: Math.max(0, b.x0 - 1) / sx, y0: Math.max(0, b.y0 - 1) / sy, x1: Math.min(W, b.x1 + 2) / sx, y1: Math.min(H, b.y1 + 2) / sy });
    return { boxes: join(boxes.map(px), page.width * .015), missed: missed.map(px), blank: whole.reduce((a, v) => a + v, 0) < W * H * .002 };
  }
  function join(boxes, near) {                             // touching boxes are one picture
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < boxes.length && !again; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.x0 - near <= b.x1 && b.x0 - near <= a.x1 && a.y0 - near <= b.y1 && b.y0 - near <= a.y1) {
          boxes[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
          boxes.splice(j, 1); again = true; break;
        }
      }
    }
    return boxes;
  }
  async function cut(page, b) {                            // a box of the page -> a picture
    const x = Math.max(0, b.x0), y = Math.max(0, b.y0), w = Math.min(page.width, b.x1) - x, h = Math.min(page.height, b.y1) - y, k = Math.min(1, 1400 / Math.max(w, h)), c = canvas(w * k, h * k);
    c.getContext("2d").drawImage(page, x, y, w, h, 0, 0, c.width, c.height);
    return { blob: await new Promise(r => c.toBlob(r, "image/jpeg", .86)), w: c.width, h: c.height };
  }
  const inside = (a, b) => { const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); return w > 0 && h > 0 ? w * h / Math.max(1, (a.x1 - a.x0) * (a.y1 - a.y0)) : 0; };

  // a drawn page of a scan -> {lines, pics}; lengths in points (k pixels to a point), y measured up from the foot
  async function readScan(worker, page, k) {
    const H = page.height / k, all = [];
    const take = l => {
      const ws = l.words.filter(w => /[\p{L}\p{N}]/u.test(w.text) && w.confidence > 5 || w.confidence > 60);
      if (!ws.length) return;
      const sure = ws.reduce((a, w) => a + w.confidence, 0) / ws.length;
      all.push({ ws, sure, box: { x0: Math.min(...ws.map(w => w.bbox.x0)), x1: Math.max(...ws.map(w => w.bbox.x1)), y0: Math.min(...ws.map(w => w.bbox.y0)), y1: Math.max(...ws.map(w => w.bbox.y1)) }, h: l.rowAttributes?.rowHeight || l.bbox.y1 - l.bbox.y0 });
    };
    (await ocr(worker, page)).forEach(take);
    const good = l => l.sure > 55 && l.h < page.height * .12 && l.ws.some(w => /\p{L}{2}/u.test(w.text));   // marks in a drawing read as "words" are unsure
    let real = all.filter(good);
    const look = () => findPictures(page, real.map(l => l.box));
    let { boxes, missed, blank } = look();
    if (blank) return { lines: [], pics: [], H };
    missed = missed.filter(b => !boxes.some(p => inside(b, p) > .5)).slice(0, 12);
    if (missed.length) {                                   // read each of those lines by itself
      all.length = 0;
      await worker.setParameters({ tessedit_pageseg_mode: "7" });
      for (const b of missed) {
        const p = page.width * .008, left = Math.max(0, Math.round(b.x0 - p)), top = Math.max(0, Math.round(b.y0 - p));
        const rectangle = { left, top, width: Math.min(page.width - left, Math.round(b.x1 - b.x0 + 2 * p)), height: Math.min(page.height - top, Math.round(b.y1 - b.y0 + 2 * p)) };
        linesOf((await worker.recognize(page, { rectangle }, { text: false, blocks: true })).data).forEach(take);
      }
      await worker.setParameters({ tessedit_pageseg_mode: "3" });
      const more = all.filter(l => good(l) && l.sure > 65);
      if (more.length) { real = real.concat(more).sort((a, b) => Math.abs(a.box.y0 - b.box.y0) > a.h * .6 && (a.box.x0 < b.box.x1 && b.box.x0 < a.box.x1) ? a.box.y0 - b.box.y0 : 0); ({ boxes } = look()); }
    }
    const few = real.reduce((a, l) => a + l.ws.length, 0) < 8;
    const big = boxes.filter(b => (b.x1 - b.x0) * (b.y1 - b.y0) > page.width * page.height * .5);
    const lines = (few && big.length ? [] : real.filter(l => !boxes.some(b => inside(l.box, b) > .6)))   // lettering inside a picture stays in it
      .map(l => ({ t: l.ws.map((w, i) => mend(w.text, w.confidence, l.ws[i + 1]?.text)).join(" "), x0: l.box.x0 / k, x1: l.box.x1 / k, y: H - l.box.y1 / k, h: l.h / k * .72 }));
    const pics = [];
    for (const b of few && big.length ? big : boxes) pics.push({ y: H - (b.y0 + b.y1) / 2 / k, pic: await cut(page, b) });
    return { lines, pics, H };
  }

  // ── lines on pages -> paragraphs and headings, with each picture after the paragraph it interrupts ──
  function compose(pages, scanned) {
    const sizes = new Map();
    for (const p of pages) for (const l of p.lines) { l.top = 1 - l.y / p.H; const s = Math.round(l.h * 2) / 2; sizes.set(s, (sizes.get(s) || 0) + l.t.length); }
    const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] || 10, larger = scanned ? 1.45 : 1.18, smaller = scanned ? .7 : .84;
    const edge = l => l.top < .12 || l.top > .88, key = l => (l.t.toLowerCase().match(/\p{L}{3,}/gu) || []).join(" "), seen = new Map();   // running heads and feet
    for (const p of pages) for (const k of new Set(p.lines.filter(edge).map(key))) seen.set(k, (seen.get(k) || 0) + 1);
    const items = [];
    let para = null, last = null, cap = "", waiting = [];
    const shut = () => { if (para) items.push({ head: para.head, text: tidy(para.t.replace(/\*/g, "")) }); para = null; items.push(...waiting); waiting = []; };
    for (const p of pages) {
      for (const l of p.lines) if (/^\W*\w{0,2}\W{0,2}HAPTER\b/.test(l.t)) l.t = l.t.replace(/^.*?HAPTER\b/, "CHAPTER");
      const listed = p.lines.filter(l => /(\.\s?){4,}|[\s.]\d{1,3}$/.test(l.t)).length;   // the contents page
      if (p.lines.some(l => l.top < .4 && /^\W*(table of )?contents\W*$/i.test(l.t)) && listed > 2 || listed > 5 && listed > p.lines.length * .55) continue;
      const prose = p.lines.some(l => (l.t.match(/(?<!\p{L})\p{Ll}{2,}/gu) || []).length > 4);
      if (scanned && pages.indexOf(p) < 14 && !prose && !p.pics.length && !p.lines.some(l => TITLED.test(l.t))) continue;   // title pages, contents
      const mid = (Math.min(...p.lines.map(l => l.x0)) + Math.max(...p.lines.map(l => l.x1))) / 2;
      const ls = p.lines.filter(l => !(edge(l) && (/^\W*(page\s*)?[\divxlc]{1,5}\W*$/i.test(l.t) || key(l).length > 2 && seen.get(key(l)) >= Math.max(3, pages.length * .03))) && !(l.h < body * smaller && l.top > .7));
      const left = new Map();
      ls.forEach(l => { const m = Math.round(l.x0 / 3); left.set(m, (left.get(m) || 0) + 1); });
      const margins = [...left].filter(([, n]) => n >= Math.max(2, ls.length * .08)).map(([m]) => m * 3), right = ls.map(l => l.x1).sort((a, b) => a - b)[Math.floor(ls.length * .8)] || 0;
      const gaps = ls.slice(1).map((l, i) => ls[i].y - l.y).filter(g => g > 0 && g < body * 4).sort((a, b) => a - b), gap = gaps[Math.floor(gaps.length * .4)] || body * 1.3;
      const pics = [...p.pics].sort((a, b) => b.y - a.y);
      let first = true;
      const due = y => { while (pics.length && pics[0].y > y) { waiting.push({ pic: pics.shift().pic }); if (!para) shut(); } };
      for (const l of ls) {
        due(l.y);
        if (l.t.length <= 2 && l.h > body * 1.7 && /\p{Lu}/u.test(l.t)) { cap = l.t; continue; }   // a big first letter
        const n = count(l.t), head = n <= 14 && (l.h > body * larger || TITLED.test(l.t) && n <= 10 || ROMAN.test(l.t) && !edge(l) || n <= 10 && /\p{Lu}{3}/u.test(l.t) && l.t === l.t.toUpperCase() && !edge(l) && Math.abs((l.x0 + l.x1) / 2 - mid) < body * 2 && l.x1 - l.x0 < (right - Math.min(...margins, l.x0)) * .8);
        if (cap) { l.t = cap + l.t; cap = ""; shut(); }
        const step = last ? last.y - l.y : 0, indent = margins.some(m => l.x0 - m > body * .8 && l.x0 - m < body * 5) && !(last && !first && Math.abs(last.x0 - l.x0) < 2 && last.x1 > right - body * 3 && !/[.!?:"”’—]$/.test(last.t));
        const ended = last && /[.!?:"”’)—]$/.test(last.t) && last.x1 < right - body * 2.5;
        if (!para || head !== para.head || head && step > gap * 2.5 || !head && (indent || ended || !first && step > gap * 1.45)) shut();
        if (!para) para = { head, t: l.t };
        else para.t = /\p{L}[-\u00ad\u2010]$/u.test(para.t) && /^\p{Ll}/u.test(l.t) ? para.t.replace(/[-\u00ad\u2010]$/, "") + l.t : `${para.t} ${l.t}`;
        last = l; first = false;
      }
      due(-Infinity);
    }
    shut();
    return items;
  }

  // ── PDF ──
  async function textOf(page) {
    const lines = [];
    let cur = null;
    for (const i of (await page.getTextContent()).items) {
      if (i.str === undefined) continue;
      const h = Math.hypot(i.transform[2], i.transform[3]) || i.height, x = i.transform[4], y = i.transform[5];
      if (i.str.trim()) {
        if (Math.abs(i.transform[1]) > Math.abs(i.transform[0])) continue;   // sideways text
        if (cur && h < cur.h * .78 && /^\d{1,3}$/.test(i.str.trim()) && Math.abs(y - cur.y) > .5) continue;   // a footnote mark
        if (cur && Math.abs(y - cur.y) < Math.max(h, cur.h) * .45 && x > cur.x1 - h) {
          cur.t += (x - cur.x1 > h * .16 && !/\s$/.test(cur.t) && !/^\s/.test(i.str) ? " " : "") + i.str;
          cur.x1 = x + i.width; if (i.str.length > cur.most) { cur.most = i.str.length; cur.h = h; }
        } else { cur = { t: i.str, x0: x, x1: x + i.width, y, h, most: i.str.length }; lines.push(cur); }
      } else if (cur && i.str && !/\s$/.test(cur.t)) cur.t += " ";
    }
    for (const l of lines) l.t = l.t.replace(/\s+/g, " ").trim();
    return lines.filter(l => l.t);
  }
  async function picturesIn(lib, page) {                   // where the page paints images, in points, and how much it draws
    const O = lib.OPS, { fnArray: fn, argsArray: ar } = await page.getOperatorList({ intent: "print" }), mul = lib.Util.transform, boxes = [], stack = [];
    let m = [1, 0, 0, 1, 0, 0], drawn = 0;
    for (let i = 0; i < fn.length; i++) {
      const f = fn[i];
      if (f === O.save) stack.push(m);
      else if (f === O.restore) m = stack.pop() || m;
      else if (f === O.transform) m = mul(m, ar[i]);
      else if (f === O.paintFormXObjectBegin) { stack.push(m); if (ar[i]?.[0]) m = mul(m, ar[i][0]); }
      else if (f === O.paintFormXObjectEnd) m = stack.pop() || m;
      else if (f === O.paintImageXObject || f === O.paintInlineImageXObject || f === O.paintImageMaskXObject) {
        const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]], ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]];
        boxes.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
      } else if (f === O.constructPath) drawn++;
    }
    return { boxes, drawn };
  }
  async function draw(page, scale) {
    const v = page.getViewport({ scale }), c = canvas(v.width, v.height), x = c.getContext("2d", { alpha: false, willReadFrequently: true });
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c, canvasContext: x, viewport: v, intent: "print" }).promise;
    return c;
  }
  const garbled = lines => {                               // a bad hidden text layer: few of its words are English words
    const ws = lines.map(l => l.t).join(" ").toLowerCase().match(/\b[a-z]{3,}\b/g) || [];
    return ws.length > 40 && ws.filter(w => Book.isCommon(w)).length < ws.length * .6;
  };

  async function fromPDF(file, say) {
    const lib = await import("./vendor/pdf.js");
    lib.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.js", location.href).href;
    let pdf;
    try { pdf = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, verbosity: 0 }).promise; }
    catch (e) { throw new Oops(e?.name === "PasswordException" ? "it's locked with a password" : "the file looks damaged"); }
    await Book.loadWords().catch(() => { });
    const pages = [], scans = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      if (n % 5 === 1) say(`page ${n} of ${pdf.numPages}`);
      const page = await pdf.getPage(n), v = page.getViewport({ scale: 1 }), lines = await textOf(page), { boxes, drawn } = await picturesIn(lib, page).catch(() => ({ boxes: [], drawn: 0 }));
      const area = v.width * v.height, letters = lines.reduce((a, l) => a + l.t.length, 0), size = b => (Math.min(b.x1, v.width) - Math.max(b.x0, 0)) * (Math.min(b.y1, v.height) - Math.max(b.y0, 0));
      const sheet = boxes.length && join(boxes.map(b => ({ ...b })), 2).some(b => size(b) > area * .7);   // one picture fills the page: a scan
      const out = { lines, pics: [], H: v.height };
      pages.push(out);
      if (sheet && (letters < 25 || garbled(lines)) || letters < 5 && drawn > 200) { scans.push([n, out]); continue; }
      const scale = Math.min(2.5, 2200 / Math.max(v.width, v.height));
      let found = [];
      if (sheet || drawn > 60 && letters < 1500) {         // a scan that already has good text, or a page with drawings
        const c = await draw(page, scale), marks = lines.map(l => ({ x0: l.x0 * scale, x1: l.x1 * scale, y0: (v.height - l.y - l.h) * scale, y1: (v.height - l.y + l.h * .3) * scale }));
        found = findPictures(c, marks).boxes.map(b => ({ b, c }));
        out.lines = lines.filter((l, i) => !found.some(f => inside(marks[i], f.b) > .6));
      } else {
        const big = join(boxes.filter(b => size(b) > area * .012 && b.x1 - b.x0 > 40 && b.y1 - b.y0 > 30), 3);
        if (big.length) { const c = await draw(page, scale); found = big.map(b => ({ c, b: { x0: b.x0 * scale, x1: b.x1 * scale, y0: (v.height - b.y1) * scale, y1: (v.height - b.y0) * scale } })); }
      }
      for (const { b, c } of found) out.pics.push({ y: v.height - (b.y0 + b.y1) / 2 / scale, pic: await cut(c, b) });
      page.cleanup();
    }
    if (scans.length) {
      say("getting the text reader ready");
      const t0 = Date.now(), workers = await readers();
      let done = 0, next = 0;
      await Promise.all(workers.map(async w => {
        while (next < scans.length) {
          const [n, out] = scans[next++], page = await pdf.getPage(n), v = page.getViewport({ scale: 1 }), k = Math.min(300 / 72, 3600 / Math.max(v.width, v.height));
          const r = await readScan(w, await draw(page, k), k);
          out.lines = r.lines; out.pics = r.pics; page.cleanup(); done++;
          const left = Math.round((Date.now() - t0) / done * (scans.length - done) / 60000);
          say(`scanned page ${done} of ${scans.length}${done >= 4 && left ? `, about ${left} min left` : ""}. Keep Tale open`);
        }
      })).finally(dismiss);
    }
    const meta = (await pdf.getMetadata().catch(() => null))?.info || {}, bad = t => !t || /untitled|microsoft word|\.(docx?|indd|qxd|pdf|tex|rtf)\b|^\W*$/i.test(t);
    await pdf.loadingTask?.destroy?.();
    return { title: bad(meta.Title) ? "" : tidy(meta.Title), author: bad(meta.Author) ? "" : tidy(meta.Author), items: compose(pages, scans.length > pages.length / 2) };
  }

  async function fromPhoto(file, say) {                    // a photo or scan of one page
    say("getting the text reader ready");
    await Book.loadWords().catch(() => { });
    const im = await createImageBitmap(file), f = Math.min(3, Math.max(.2, 3200 / Math.max(im.width, im.height))), c = canvas(im.width * f, im.height * f);
    const x = c.getContext("2d", { willReadFrequently: true }); x.imageSmoothingQuality = "high"; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
    try { const [w] = await readers(); return { title: "", author: "", items: compose([{ H: c.height / 4, ...await readScan(w, c, 4) }], true) }; } finally { await dismiss(); }
  }
  window.ImportPDF = { fromPDF, fromPhoto };
})();
