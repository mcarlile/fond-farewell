// The five preview looks. Each look decides layout, how panels arrive and
// leave, colour grade, texture and titles. "Gentle film" is the look designed
// for Barbara's tribute (v2): black stage, soft rounded panels that fade in
// with a short drift, slow zoom, light grain, faint flicker and dust.
import { grain, flicker, vignette, dust, lightLeak, weave } from "./effects.js";

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const easeInOut = (x) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const SERIF = `"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;
const SANS = `"Lato", "Helvetica Neue", -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;

function titleAlpha(t, dur) { return clamp01(t / 0.9) * clamp01((dur - t) / 0.8); }

function spacedCaps(ctx, text, x, y, size, spacing, color, align = "center", font = SERIF) {
  ctx.font = `${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = align; ctx.textBaseline = "alphabetic";
  if ("letterSpacing" in ctx) { ctx.letterSpacing = `${spacing}px`; ctx.fillText(text.toUpperCase(), x + (align === "center" ? spacing / 2 : 0), y); ctx.letterSpacing = "0px"; }
  else ctx.fillText(text.toUpperCase().split("").join(" "), x, y);
}

function centeredTitle(ctx, W, H, meta, a, { color = "#f4efe6", sub = "rgba(244,239,230,.78)", rise = 0 } = {}) {
  ctx.save();
  ctx.globalAlpha = a;
  const s = W / 1280;
  spacedCaps(ctx, meta.tagline || "In loving memory", W / 2, H * 0.4 - rise, 17 * s, 5 * s, sub);
  ctx.font = `${54 * s}px ${SERIF}`; ctx.fillStyle = color; ctx.textAlign = "center";
  ctx.fillText(meta.name || "", W / 2, H * 0.4 + 70 * s - rise);
  if (meta.years) { ctx.font = `italic ${22 * s}px ${SERIF}`; ctx.fillStyle = sub; ctx.fillText(meta.years, W / 2, H * 0.4 + 115 * s - rise); }
  ctx.restore();
}

export const LOOKS = [
  {
    id: "gentle",
    name: "Gentle film",
    tag: "Our design",
    description: "The look we designed: soft panels that fade in with a short drift, a slow push-in, light grain and a faint flicker.",
    background: "#000",
    maxPerLayout: 3,
    layout: { margin: 0.05, gap: 0.016, maxH: 0.84 },
    radius: 0.006,
    overlap: 0.7,
    grade: "contrast(1.04) saturate(0.92) sepia(0.08)",
    panel(lt, dur, i) {
      const a = lt - i * 0.22;
      const fadeIn = easeOut(a / 0.85), fadeOut = easeInOut((dur - lt) / 0.7);
      const dir = i % 2 ? 1 : -1;
      return {
        alpha: Math.min(fadeIn, fadeOut),
        dx: dir * 0.012 * (1 - fadeIn) - 0.004 * (1 - fadeOut) * dir,
        dy: 0.006 * (1 - fadeIn) - 0.006 * (1 - fadeOut),
        zoom: 1.0 + 0.035 * clamp01(lt / dur),
      };
    },
    title(ctx, W, H, meta, t, dur) { centeredTitle(ctx, W, H, meta, titleAlpha(t, dur), { rise: (1 - easeOut(t / 1.5)) * -6 }); },
    overlay(ctx, W, H, t) {
      vignette(ctx, W, H, 0.38);
      grain(ctx, W, H, t, 0.07);
      flicker(ctx, W, H, t, 0.015);
      dust(ctx, W, H, t, 0.05, { scratches: 0.03 });
    },
  },
  {
    id: "vintage",
    name: "Vintage film",
    tag: "Bolder",
    description: "Our first, stronger film look: panels slide in, with warmer tones, heavier grain, flicker, dust and scratches.",
    background: "#050403",
    maxPerLayout: 3,
    layout: { margin: 0.045, gap: 0.014, maxH: 0.86 },
    radius: 0.005,
    overlap: 0.45,
    grade: "sepia(0.3) contrast(1.12) saturate(0.85) brightness(0.96)",
    weave: 1.6,
    panel(lt, dur, i) {
      const a = lt - i * 0.14;
      const inn = easeOut(a / 0.55), out = clamp01((dur - lt) / 0.45);
      const dir = [-1, 1, 1][i] ?? 1;
      return { alpha: Math.min(clamp01(a / 0.25), out), dx: dir * 0.09 * (1 - inn), dy: 0, zoom: 1.02 + 0.03 * clamp01(lt / dur) };
    },
    title(ctx, W, H, meta, t, dur) { centeredTitle(ctx, W, H, meta, titleAlpha(t, dur), { color: "#f1e4cc", sub: "rgba(241,228,204,.75)" }); },
    overlay(ctx, W, H, t) {
      vignette(ctx, W, H, 0.6, "12,6,0");
      grain(ctx, W, H, t, 0.16);
      flicker(ctx, W, H, t, 0.05);
      dust(ctx, W, H, t, 0.35, { scratches: 0.35 });
    },
  },
  {
    id: "projector",
    name: "Home projector",
    tag: "Warm",
    description: "Like an old slide projector on the living-room wall: one or two pictures at a time, warm light, gentle gate wobble and a soft glow.",
    background: "#0b0805",
    maxPerLayout: 2,
    layout: { margin: 0.08, gap: 0.03, maxH: 0.78 },
    radius: 0.012,
    overlap: 0.35,
    grade: "sepia(0.38) saturate(1.2) contrast(1.06) brightness(1.06)",
    weave: 2.4,
    panel(lt, dur, i) {
      const inn = clamp01((lt - i * 0.08) / 0.35), out = clamp01((dur - lt) / 0.3);
      return { alpha: Math.min(inn, out), dx: 0, dy: 0, zoom: 1.0, blur: (1 - inn) * 6 };
    },
    title(ctx, W, H, meta, t, dur) {
      const a = titleAlpha(t, dur), s = W / 1280;
      ctx.save(); ctx.globalAlpha = a;
      ctx.fillStyle = "#f6e7c8"; ctx.textAlign = "center";
      ctx.font = `${20 * s}px "American Typewriter", "Courier New", monospace`;
      ctx.fillText((meta.tagline || "In loving memory"), W / 2, H * 0.42);
      ctx.font = `${50 * s}px ${SERIF}`; ctx.fillText(meta.name || "", W / 2, H * 0.42 + 66 * s);
      if (meta.years) { ctx.font = `${22 * s}px "American Typewriter", "Courier New", monospace`; ctx.fillText(meta.years, W / 2, H * 0.42 + 108 * s); }
      ctx.restore();
    },
    beatEdge(ctx, W, H, edgeT) { // a brief dark slide-change at each beat boundary
      const d = Math.abs(edgeT);
      if (d < 0.18) { ctx.save(); ctx.fillStyle = `rgba(0,0,0,${(1 - d / 0.18) * 0.55})`; ctx.fillRect(0, 0, W, H); ctx.restore(); }
    },
    overlay(ctx, W, H, t) {
      lightLeak(ctx, W, H, t, 0.12);
      vignette(ctx, W, H, 0.72, "8,4,0");
      grain(ctx, W, H, t, 0.1);
      flicker(ctx, W, H, t, 0.06);
      dust(ctx, W, H, t, 0.18, { scratches: 0.08 });
    },
  },
  {
    id: "timeline",
    name: "Through the years",
    tag: "Clean",
    description: "A clean navy layout that marks each year as the story moves through their life. No film texture.",
    background: "#0e1c46",
    maxPerLayout: 3,
    layout: { margin: 0.07, gap: 0.014, maxH: 0.66 },
    radius: 0.005,
    overlap: 0.5,
    grade: "none",
    titleDur: 3.4,
    panel(lt, dur, i) {
      const a = lt - i * 0.12;
      const inn = easeOut(a / 0.6), out = easeInOut((dur - lt) / 0.5);
      return { alpha: Math.min(inn, out), dx: 0, dy: 0.02 * (1 - inn), zoom: 1 };
    },
    caption(ctx, W, H, beat, lt) {
      if (!beat.year) return;
      const s = W / 1280;
      const a = Math.min(easeOut((lt - 0.25) / 0.6), easeInOut((beat.dur - lt) / 0.5));
      const x = Math.min(...beat.panels.map((q) => q.rect.x)), y = Math.max(...beat.panels.map((q) => q.rect.y + q.rect.h)) + 22 * s;
      ctx.save(); ctx.globalAlpha = a;
      ctx.strokeStyle = "#e0c27a"; ctx.lineWidth = 1.5 * s;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 28 * s * easeOut(a), y); ctx.lineTo(x + 24 * s * easeOut(a), y - 3 * s); ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.font = `700 ${30 * s}px ${SANS}`;
      ctx.fillText(String(beat.year), x, y + 34 * s);
      ctx.restore();
    },
    title(ctx, W, H, meta, t, dur) {
      const a = titleAlpha(t, dur), s = W / 1280, x = W * 0.08, y = H * 0.4;
      ctx.save(); ctx.globalAlpha = a;
      ctx.strokeStyle = "#e0c27a"; ctx.lineWidth = 1.5 * s;
      const L = 34 * s * easeOut(t / 1.2);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + L, y); ctx.lineTo(x + L - 5 * s, y - 4 * s); ctx.stroke();
      ctx.textAlign = "left"; ctx.fillStyle = "#d7d2c8"; ctx.font = `${15 * s}px ${SANS}`;
      ctx.fillText(meta.tagline || "In loving memory", x, y + 24 * s);
      ctx.fillStyle = "#fff"; ctx.font = `700 ${46 * s}px ${SANS}`; ctx.fillText(meta.name || "", x, y + 74 * s);
      if (meta.years) { ctx.fillStyle = "#d7d2c8"; ctx.font = `${20 * s}px ${SANS}`; ctx.fillText(meta.years, x, y + 106 * s); }
      ctx.restore();
    },
    overlay() {},
  },
  {
    id: "classic",
    name: "Classic slideshow",
    tag: "Full screen",
    description: "One memory at a time, full screen, with slow pan-and-zoom toward their face and long cross-dissolves.",
    background: "#000",
    maxPerLayout: 1,
    fullBleed: true,
    beatLength: 3.8,
    radius: 0,
    overlap: 1.0,
    grade: "contrast(1.03) saturate(0.95)",
    panel(lt, dur) {
      const inn = easeInOut(lt / 1.0), out = easeInOut((dur - lt) / 1.0);
      return { alpha: Math.min(inn, out), dx: 0, dy: 0, zoom: 1.04 + 0.1 * clamp01(lt / dur), pan: clamp01(lt / dur) };
    },
    caption(ctx, W, H, beat, lt) {
      if (!beat.year) return;
      const s = W / 1280, a = Math.min(easeOut((lt - 0.8) / 0.8), easeInOut((beat.dur - lt) / 0.8));
      ctx.save(); ctx.globalAlpha = a * 0.92;
      const g = ctx.createLinearGradient(0, H * 0.7, 0, H); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.55)");
      ctx.fillStyle = g; ctx.fillRect(0, H * 0.7, W, H * 0.3);
      ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.font = `italic ${30 * s}px ${SERIF}`;
      ctx.fillText(String(beat.year), 48 * s, H - 44 * s);
      ctx.restore();
    },
    title(ctx, W, H, meta, t, dur) { centeredTitle(ctx, W, H, meta, titleAlpha(t, dur)); },
    overlay(ctx, W, H) { vignette(ctx, W, H, 0.25); },
  },
];

export { weave };
