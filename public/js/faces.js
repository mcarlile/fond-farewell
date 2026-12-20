// Face finding, the browser version of build_ref.py / scan4.py / segs.py:
// reference faces -> embeddings, scan photos and sampled video frames,
// merge per-frame hits into segments with a best frame per segment.
import * as faceapi from "../vendor/face-api.esm.js";

let ready = null;
export function loadModels() {
  if (!ready) {
    ready = (async () => {
      await faceapi.tf.ready();
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri("models"),
        faceapi.nets.faceLandmark68Net.loadFromUri("models"),
        faceapi.nets.faceRecognitionNet.loadFromUri("models"),
      ]);
      return faceapi.tf.getBackend();
    })();
  }
  return ready;
}

const OPTS = () => new faceapi.SsdMobilenetv1Options({ minConfidence: 0.45, maxResults: 8 });

export async function detectAll(input) {
  const res = await faceapi.detectAllFaces(input, OPTS()).withFaceLandmarks().withFaceDescriptors();
  return res.map((r) => ({ box: r.detection.box, score: r.detection.score, descriptor: r.descriptor }));
}

export function bestDistance(refs, descriptor) {
  let best = Infinity;
  for (const r of refs) best = Math.min(best, faceapi.euclideanDistance(r, descriptor));
  return best;
}

export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn’t open image"));
    img.src = url;
  });
}

// Downscale a drawable into a canvas no larger than max px on its long side.
export function toCanvas(src, w, h, max = 960) {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export function cropFace(canvas, box, size = 160, pad = 0.35) {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const s = Math.max(box.width, box.height) * (1 + pad * 2);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  c.getContext("2d").drawImage(canvas, cx - s / 2, cy - s / 2, s, s, 0, 0, size, size);
  return c;
}

const normBox = (box, w, h) => ({ x: box.x / w, y: box.y / h, w: box.width / w, h: box.height / h });

// --- Photos ---
export async function scanPhoto(item, refs) {
  const img = await loadImage(item.displayUrl || item.url);
  const W = img.naturalWidth, H = img.naturalHeight;
  item.width = W; item.height = H;
  const c = toCanvas(img, W, H, 1024);
  const faces = await detectAll(c);
  let best = { dist: Infinity };
  for (const f of faces) {
    const d = bestDistance(refs, f.descriptor);
    if (d < best.dist) best = { dist: d, box: normBox(f.box, c.width, c.height), face: f };
  }
  const thumb = toCanvas(c, c.width, c.height, 360);
  return {
    kind: "photo", item, dist: best.dist, box: best.box || null, faceCount: faces.length,
    thumb, faceThumb: best.face ? cropFace(c, best.face.box, 200, 0.5) : null, aspect: W / H,
  };
}

// --- Videos ---
function openVideo(url) {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.crossOrigin = "anonymous";
    v.onloadedmetadata = () => resolve(v);
    v.onerror = () => reject(new Error("This video format can’t be played in the browser"));
    v.src = url;
  });
}
function seek(v, t) {
  return new Promise((resolve) => {
    const done = () => { v.removeEventListener("seeked", done); clearTimeout(to); resolve(); };
    const to = setTimeout(done, 8000);
    v.addEventListener("seeked", done);
    v.currentTime = t;
  });
}

// Returns per-frame samples; segments are derived later so the strictness
// slider can change without rescanning.
export async function scanVideo(item, refs, { onFrame, shouldStop } = {}) {
  const v = await openVideo(item.url);
  const dur = v.duration;
  if (!isFinite(dur) || dur <= 0) throw new Error("Video has no duration");
  item.duration = dur; item.width = v.videoWidth; item.height = v.videoHeight;
  const step = dur <= 90 ? 1 : Math.max(1.5, dur / 180);
  const samples = [];
  for (let t = Math.min(0.3, dur / 2); t < dur; t += step) {
    if (shouldStop?.()) break;
    await seek(v, t);
    const c = toCanvas(v, v.videoWidth, v.videoHeight, 640);
    const faces = await detectAll(c);
    let best = { dist: Infinity };
    for (const f of faces) {
      const d = bestDistance(refs, f.descriptor);
      if (d < best.dist) best = { dist: d, box: f.box };
    }
    const s = { t, dist: best.dist, box: best.box ? normBox(best.box, c.width, c.height) : null };
    if (best.dist < 0.66) { s.frame = toCanvas(c, c.width, c.height, 480); s.faceThumb = cropFace(c, best.box, 200, 0.5); }
    samples.push(s);
    onFrame?.(t / dur);
  }
  v.removeAttribute("src"); v.load();
  return { kind: "videoScan", item, step, duration: dur, samples, aspect: item.width / item.height };
}

// Merge samples into segments (like segs.py: hits within ~1.6 steps join).
export function segmentsFor(scan, thr) {
  const gap = scan.step * 1.6 + 0.01;
  const segs = [];
  for (const s of scan.samples) {
    if (s.dist > thr) continue;
    const last = segs[segs.length - 1];
    if (last && s.t - last.end <= gap) {
      last.end = s.t; last.n++;
      if (s.dist < last.dist) Object.assign(last, { dist: s.dist, peak: s.t, box: s.box, frame: s.frame, faceThumb: s.faceThumb });
    } else {
      segs.push({ start: s.t, end: s.t, n: 1, dist: s.dist, peak: s.t, box: s.box, frame: s.frame, faceThumb: s.faceThumb });
    }
  }
  const pad = Math.min(1.5, scan.step);
  return segs.map((g, i) => ({
    kind: "clip",
    id: `${scan.item.id}#${i}@${g.start.toFixed(1)}`,
    item: scan.item,
    start: Math.max(0, g.start - pad),
    end: Math.min(scan.duration, g.end + pad),
    peak: g.peak, dist: g.dist, box: g.box, thumb: g.frame, faceThumb: g.faceThumb, aspect: scan.aspect,
  }));
}

export const similarity = (dist) => Math.round(Math.max(0, Math.min(1, (0.72 - dist) / 0.36)) * 100);
