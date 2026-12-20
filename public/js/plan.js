// Turns confirmed moments into a 30-second plan: which moments, in what
// order, grouped into on-screen layouts, and where each panel sits.

export const TOTAL = 30;

const dateOf = (m) => m.item.date ? new Date(m.item.date).getTime() : null;
export const yearOf = (m) => (m.item.date ? new Date(m.item.date).getFullYear() : null);

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// Choose ~target moments spread across the years, favouring the best matches,
// with a healthy mix of video and photos. `seed` varies the picks.
export function pickMoments(moments, target = 14, seed = 1) {
  const rand = rng(seed);
  const sorted = [...moments].sort((a, b) => (dateOf(a) ?? 9e15) - (dateOf(b) ?? 9e15) || a.item.name.localeCompare(b.item.name));
  if (sorted.length <= target) return sorted;
  const out = [];
  const per = sorted.length / target;
  for (let i = 0; i < target; i++) {
    const bucket = sorted.slice(Math.floor(i * per), Math.floor((i + 1) * per));
    // Score: better match, slightly prefer clips so video shows up, plus jitter for reshuffles.
    let best = null, bestScore = -Infinity;
    for (const m of bucket) {
      if (out.some((o) => o.item === m.item && o.kind === "photo")) continue;
      const sc = -m.dist + (m.kind === "clip" ? 0.05 : 0) + (seed > 1 ? rand() * 0.25 : 0);
      if (sc > bestScore) { bestScore = sc; best = m; }
    }
    if (best) out.push(best);
  }
  return out;
}

// Split n panels into beats of 1–3 with a gentle rhythm. Aims for a beat
// every ~4 seconds; with few moments, more of them get a beat to themselves.
function groupSizes(n, maxPer, beats) {
  const B = Math.max(1, Math.min(n, beats));
  const sizes = Array(B).fill(1);
  let left = n - B;
  const order = [1, 4, 2, 6, 0, 3, 5, 7, 8, 9].filter((i) => i < B);
  while (left > 0) {
    let placed = false;
    for (const i of order.length ? order : [...Array(B).keys()]) {
      if (left > 0 && sizes[i] < maxPer) { sizes[i]++; left--; placed = true; }
    }
    if (!placed) { for (let i = 0; i < B && left > 0; i++) if (sizes[i] < maxPer) { sizes[i]++; left--; placed = true; } }
    if (!placed) break;
  }
  return sizes;
}

const clampAspect = (a) => Math.max(0.62, Math.min(1.85, a || 1.5));

// Panel rectangles for 1–3 items inside the frame. Returns [{x,y,w,h}] in px.
export function layoutRects(aspects, W, H, { margin = 0.06, gap = 0.018, maxH = 0.8 } = {}) {
  const m = W * margin, g = W * gap;
  const aw = W - 2 * m, ah = Math.min(H - 2 * m, H * maxH);
  const a = aspects.map(clampAspect);
  const center = (rects) => {
    const x0 = Math.min(...rects.map((r) => r.x)), x1 = Math.max(...rects.map((r) => r.x + r.w));
    const y0 = Math.min(...rects.map((r) => r.y)), y1 = Math.max(...rects.map((r) => r.y + r.h));
    const dx = (W - (x1 - x0)) / 2 - x0, dy = (H - (y1 - y0)) / 2 - y0;
    return rects.map((r) => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }));
  };
  const row = (as) => {
    const h = Math.min(ah, (aw - g * (as.length - 1)) / as.reduce((s, v) => s + v, 0));
    let x = 0;
    return as.map((v) => { const r = { x, y: 0, w: v * h, h }; x += r.w + g; return r; });
  };
  if (a.length === 1) return center(row(a));
  if (a.length === 2) return center(row(a));
  // Three: either a row, or one large panel with two stacked beside it.
  const rowR = row(a);
  const k = 1 / (1 / a[1] + 1 / a[2]);
  const hb = Math.min(ah, (aw - g + g * k) / (a[0] + k));
  const wb = a[0] * hb, wc = (hb - g) * k;
  const stack = [{ x: 0, y: 0, w: wb, h: hb }, { x: wb + g, y: 0, w: wc, h: wc / a[1] }, { x: wb + g, y: wc / a[1] + g, w: wc, h: wc / a[2] }];
  const area = (rs) => rs.reduce((s, r) => s + r.w * r.h, 0);
  return center(area(stack) > area(rowR) * 1.05 ? stack : rowR);
}

// Build timed beats for a style.
//   style.maxPerLayout: 1 = one moment per beat (full screen), up to 3.
export function buildTimeline(moments, style, { W, H, title = true }) {
  const titleDur = title ? (style.titleDur ?? 3.2) : 0;
  const overlap = style.overlap ?? 0.6;
  const beatsWanted = Math.round((TOTAL - titleDur) / (style.beatLength ?? 4.2));
  const sizes = groupSizes(moments.length, style.maxPerLayout ?? 3, beatsWanted);
  moments = moments.slice(0, sizes.reduce((a, b) => a + b, 0));
  const n = sizes.length || 1;
  const beatDur = (TOTAL - titleDur + overlap * (n - 1) + (title ? overlap : 0)) / n;
  const beats = [];
  let t = titleDur - (title ? overlap : 0), k = 0;
  sizes.forEach((size, bi) => {
    const group = moments.slice(k, k + size); k += size;
    const rects = style.fullBleed ? group.map(() => ({ x: 0, y: 0, w: W, h: H }))
      : layoutRects(group.map((m) => m.aspect), W, H, style.layout);
    const years = group.map(yearOf).filter(Boolean);
    beats.push({
      index: bi, t0: t, t1: t + beatDur, dur: beatDur,
      year: years.length ? Math.min(...years) : null,
      panels: group.map((m, i) => ({ moment: m, rect: rects[i], i, clip: m.kind === "clip" ? clipWindow(m, beatDur + overlap) : null })),
    });
    t += beatDur - overlap;
  });
  return { beats, titleDur, total: TOTAL };
}

// Pick a window of a clip segment centred on its best frame.
function clipWindow(m, want) {
  const d = m.item.duration || m.end;
  let len = Math.min(want, Math.max(2, m.end - m.start + 1));
  let s = Math.max(0, m.peak - len / 2);
  if (s + len > d) s = Math.max(0, d - len);
  if (s < m.start - 1 && m.end - m.start >= len) s = m.start;
  return { start: s, end: Math.min(d, s + len), len };
}
