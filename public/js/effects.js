// Film-texture helpers shared by the looks. All cheap enough to run several
// previews at once.

const NOISE = [];
function noiseTiles() {
  if (NOISE.length) return NOISE;
  for (let k = 0; k < 8; k++) {
    const c = document.createElement("canvas");
    c.width = c.height = 192;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(192, 192);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (Math.random() - 0.5) * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    NOISE.push(c);
  }
  return NOISE;
}

// Deterministic pseudo-random from an integer (so a frame looks the same when re-rendered).
export function hash(n) {
  n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); n = n ^ (n >>> 15);
  return (n >>> 0) / 4294967296;
}
export const frameOf = (t, fps = 24) => Math.floor(t * fps);

export function grain(ctx, W, H, t, amount) {
  if (amount <= 0) return;
  const tiles = noiseTiles();
  const f = frameOf(t);
  const tile = tiles[(((f % tiles.length) + tiles.length) % tiles.length) || 0];
  ctx.save();
  ctx.globalAlpha = amount;
  ctx.globalCompositeOperation = "overlay";
  const pat = ctx.createPattern(tile, "repeat");
  const scale = Math.max(1, W / 960);
  pat.setTransform(new DOMMatrix().translateSelf(hash(f) * 192, hash(f + 7) * 192).scaleSelf(scale, scale));
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

export function flicker(ctx, W, H, t, amount) {
  if (amount <= 0) return;
  const f = frameOf(t);
  const v = (hash(f * 3 + 1) - 0.5) * 2 * amount + Math.sin(t * 9.1) * amount * 0.4;
  ctx.save();
  if (v > 0) { ctx.fillStyle = `rgba(0,0,0,${v})`; }
  else { ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = `rgba(255,240,220,${-v * 0.5})`; }
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

const vigCache = new Map();
export function vignette(ctx, W, H, strength, color = "0,0,0") {
  if (strength <= 0) return;
  const key = `${W}x${H}:${strength}:${color}`;
  let g = vigCache.get(key);
  if (!g) {
    g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.56);
    g.addColorStop(0, `rgba(${color},0)`);
    g.addColorStop(1, `rgba(${color},${strength})`);
    vigCache.set(key, g);
  }
  ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
}

// Specks of dust, hairs and the occasional vertical scratch.
export function dust(ctx, W, H, t, rate, { scratches = 0 } = {}) {
  const f = frameOf(t);
  ctx.save();
  const n = Math.floor(rate * 6 + hash(f * 11) * rate * 6);
  for (let i = 0; i < n; i++) {
    if (hash(f * 97 + i) > rate) continue;
    const x = hash(f * 13 + i * 7) * W, y = hash(f * 17 + i * 5) * H;
    const r = (0.6 + hash(f + i * 3) * 2.2) * (W / 1280);
    ctx.fillStyle = hash(f + i) > 0.35 ? "rgba(10,8,6,0.55)" : "rgba(255,250,235,0.45)";
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    if (hash(f * 5 + i) > 0.85) { // a hair
      ctx.strokeStyle = "rgba(10,8,6,0.35)"; ctx.lineWidth = W / 1400;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 12, y + 8, x + 6, y + 22); ctx.stroke();
    }
  }
  if (scratches > 0) {
    // Scratches persist for a few frames and drift.
    const block = Math.floor(f / 6);
    if (hash(block * 31) < scratches) {
      const x = (hash(block * 37) * 0.9 + 0.05) * W + Math.sin(t * 3) * 4;
      ctx.strokeStyle = hash(block) > 0.5 ? "rgba(255,255,240,0.22)" : "rgba(0,0,0,0.3)";
      ctx.lineWidth = Math.max(1, W / 1600);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + (hash(block * 3) - 0.5) * 10, H); ctx.stroke();
    }
  }
  ctx.restore();
}

export function lightLeak(ctx, W, H, t, amount, hue = "255,150,70") {
  if (amount <= 0) return;
  const x = W * (0.85 + Math.sin(t * 0.37) * 0.15), y = H * (0.2 + Math.cos(t * 0.23) * 0.2);
  const g = ctx.createRadialGradient(x, y, 0, x, y, W * 0.6);
  g.addColorStop(0, `rgba(${hue},${amount})`);
  g.addColorStop(1, `rgba(${hue},0)`);
  ctx.save(); ctx.globalCompositeOperation = "screen"; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
}

// Small frame-to-frame jitter, like film moving through a gate.
export function weave(t, px) {
  const f = frameOf(t);
  return { x: (hash(f * 7) - 0.5) * px, y: (hash(f * 19) - 0.5) * px * 1.4 };
}
