// Real-time canvas player for one look. Draws photos and live video clips into
// timed layouts, so previews play instantly without rendering a file.
import { buildTimeline, TOTAL } from "./plan.js";
import { weave } from "./effects.js";

const imageCache = new Map();
function fullImage(url) {
  if (!imageCache.has(url)) {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    imageCache.set(url, img);
  }
  return imageCache.get(url);
}

export class Player {
  constructor(canvas, { look, moments, meta, title = true, width = 1280, height = 720 }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.W = canvas.width = width;
    this.H = canvas.height = height;
    this.look = look; this.meta = meta; this.title = title;
    this.videos = new Map();
    this.t = 0; this.playing = false; this.loop = true;
    this.listeners = new Set();
    this.setMoments(moments);
    this._tick = this._tick.bind(this);
    this.draw();
  }

  setMoments(moments) {
    this.moments = moments;
    for (const v of this.videos.values()) { v.pause(); v.removeAttribute("src"); v.load(); }
    this.videos.clear();
    this.timeline = buildTimeline(moments, this.look, { W: this.W, H: this.H, title: this.title });
    for (const b of this.timeline.beats) for (const p of b.panels) if (p.moment.kind === "photo") fullImage(p.moment.item.displayUrl || p.moment.item.url);
    this.draw();
  }
  setTitle(on) { this.title = on; this.setMoments(this.moments); }
  onTime(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  play() {
    if (this.playing) return;
    this.playing = true;
    this._start = performance.now() - this.t * 1000;
    this._raf = requestAnimationFrame(this._tick);
  }
  pause() {
    this.playing = false;
    cancelAnimationFrame(this._raf);
    for (const v of this.videos.values()) v.pause();
  }
  toggle() { this.playing ? this.pause() : this.play(); }
  seek(t) {
    this.t = Math.max(0, Math.min(TOTAL, t));
    this._start = performance.now() - this.t * 1000;
    for (const v of this.videos.values()) v._armed = false;
    this.draw();
  }
  destroy() {
    this.pause();
    for (const v of this.videos.values()) { v.removeAttribute("src"); v.load(); }
    this.videos.clear();
  }

  _tick(now) {
    if (!this.playing) return;
    this.t = (now - this._start) / 1000;
    if (this.t >= TOTAL) {
      if (this.loop) { this.seek(0); this.t = 0; }
      else { this.t = TOTAL; this.draw(); this.pause(); this.listeners.forEach((f) => f(this.t, true)); return; }
    }
    this.draw();
    this.listeners.forEach((f) => f(this.t, false));
    this._raf = requestAnimationFrame(this._tick);
  }

  _video(key, panel) {
    let v = this.videos.get(key);
    if (!v) {
      v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.crossOrigin = "anonymous";
      v.src = panel.moment.item.url;
      this.videos.set(key, v);
    }
    return v;
  }

  // Keep each clip's <video> cued up shortly before its beat, playing during it.
  _syncVideos(t) {
    for (const b of this.timeline.beats) {
      for (const p of b.panels) {
        if (!p.clip) continue;
        const key = `${b.index}:${p.i}`;
        const near = t >= b.t0 - 1.2 && t <= b.t1 + 0.2;
        if (!near) {
          const v = this.videos.get(key);
          if (v) { if (!v.paused) v.pause(); v._armed = false; }
          continue;
        }
        const v = this._video(key, p);
        const want = p.clip.start + Math.max(0, t - b.t0);
        if (!v._armed && v.readyState >= 1) { v.currentTime = want; v._armed = true; }
        if (this.playing && t >= b.t0 - 0.05) {
          if (v.paused && v._armed) v.play().catch(() => {});
          if (v.currentTime >= p.clip.end - 0.05) v.currentTime = p.clip.start;
        } else if (!this.playing && v._armed && Math.abs(v.currentTime - want) > 0.3) {
          v.currentTime = want; // keep scrubbing in sync
        }
      }
    }
  }

  draw() {
    const { ctx, W, H, look } = this;
    const t = this.t;
    this._syncVideos(t);
    ctx.save();
    ctx.fillStyle = look.background; ctx.fillRect(0, 0, W, H);
    if (look.weave) { const w = weave(t, look.weave * (W / 1280)); ctx.translate(w.x, w.y); }

    if (this.title && t < this.timeline.titleDur) look.title(ctx, W, H, this.meta, t, this.timeline.titleDur);

    for (const b of this.timeline.beats) {
      if (t < b.t0 || t > b.t1) continue;
      const lt = t - b.t0;
      for (const p of b.panels) this._drawPanel(b, p, lt);
      look.caption?.(ctx, W, H, b, lt);
    }
    if (look.beatEdge) for (const b of this.timeline.beats) look.beatEdge(ctx, W, H, t - b.t0);
    ctx.restore();
    ctx.save();
    try { look.overlay(ctx, W, H, t); } catch (e) { console.warn("overlay", e); }
    ctx.restore();
  }

  _source(b, p) {
    const m = p.moment;
    if (p.clip) {
      const v = this.videos.get(`${b.index}:${p.i}`);
      if (v && v.readyState >= 2 && v._armed) return { src: v, w: v.videoWidth, h: v.videoHeight };
      if (m.thumb) return { src: m.thumb, w: m.thumb.width, h: m.thumb.height };
      return null;
    }
    const img = fullImage(m.item.displayUrl || m.item.url);
    if (img.complete && img.naturalWidth) return { src: img, w: img.naturalWidth, h: img.naturalHeight };
    if (m.thumb) return { src: m.thumb, w: m.thumb.width, h: m.thumb.height };
    return null;
  }

  _drawPanel(b, p, lt) {
    const { ctx, W, H, look } = this;
    const st = look.panel(lt, b.dur, p.i, b.index);
    if (st.alpha <= 0.001) return;
    const s = this._source(b, p);
    if (!s) return;
    const r = p.rect;
    const x = r.x + (st.dx || 0) * W, y = r.y + (st.dy || 0) * H;
    const box = p.moment.box;
    const fx = box ? box.x + box.w / 2 : 0.5, fy = box ? box.y + box.h / 2 : 0.42;

    ctx.save();
    ctx.globalAlpha = st.alpha;
    const rad = (look.radius || 0) * W;
    ctx.beginPath();
    rad ? ctx.roundRect(x, y, r.w, r.h, rad) : ctx.rect(x, y, r.w, r.h);
    ctx.clip();

    const srcAspect = s.w / s.h, boxAspect = r.w / r.h;
    // Full-screen portrait: blurred fill behind, whole picture in front.
    if (look.fullBleed && srcAspect < boxAspect * 0.8) {
      ctx.filter = "blur(24px) brightness(0.45)";
      this._cover(s, x, y, r.w, r.h, 0.5, 0.5, 1.1);
      ctx.filter = look.grade || "none";
      const h = r.h * (st.zoom || 1) * 0.98, w = h * srcAspect;
      const cx = x + r.w / 2 + (fx - 0.5) * w * 0.15 * (st.pan || 0);
      ctx.drawImage(s.src, cx - w / 2, y + (r.h - h) / 2, w, h);
    } else {
      ctx.filter = [look.grade && look.grade !== "none" ? look.grade : "", st.blur ? `blur(${st.blur}px)` : ""].join(" ").trim() || "none";
      const pan = st.pan ?? 1;
      this._cover(s, x, y, r.w, r.h, 0.5 + (fx - 0.5) * pan, 0.5 + (fy - 0.5) * pan, st.zoom || 1);
    }
    ctx.restore();
  }

  // Cover-fit, cropping toward the focus point (their face).
  _cover(s, x, y, w, h, fx, fy, zoom) {
    const scale = Math.max(w / s.w, h / s.h) * zoom;
    const cw = w / scale, ch = h / scale;
    const sx = Math.max(0, Math.min(s.w - cw, fx * s.w - cw / 2));
    const sy = Math.max(0, Math.min(s.h - ch, fy * s.h - ch / 2));
    this.ctx.drawImage(s.src, sx, sy, cw, ch, x, y, w, h);
  }
}

// Record a 30-second video of a player in real time.
export async function exportVideo(player, { audio, onProgress } = {}) {
  const fps = 30;
  const stream = player.canvas.captureStream(fps);
  if (audio) for (const tr of audio.getAudioTracks()) stream.addTrack(tr);
  // Prefer H.264 MP4 (opens everywhere, including QuickTime and Final Cut); fall back to WebM.
  const types = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1.4D401F,mp4a.40.2", "video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/webm;codecs=vp9,opus", "video/webm"];
  const mimeType = types.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
  if (!mimeType) throw new Error("This browser can’t record video. Try Chrome or Edge.");
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((r) => (rec.onstop = r));
  player.pause(); player.loop = false; player.seek(0);
  // Let the first clips cue up before recording.
  await new Promise((r) => setTimeout(r, 800));
  const off = player.onTime((t, ended) => { onProgress?.(t / TOTAL); if (ended) rec.stop(); });
  rec.start(500);
  player.play();
  await done;
  off(); player.loop = true;
  stream.getVideoTracks().forEach((tr) => tr.stop());
  return { blob: new Blob(chunks, { type: mimeType.split(";")[0] }), ext: mimeType.startsWith("video/mp4") ? "mp4" : "webm" };
}
