import { initGoogle, pickFromDrive, pickFromPhotos } from "./google.js";
import { loadModels, detectAll, loadImage, toCanvas, cropFace, scanPhoto, scanVideo, segmentsFor, similarity } from "./faces.js";
import { pickMoments, TOTAL } from "./plan.js";
import { LOOKS } from "./looks.js";
import { Player, exportVideo } from "./player.js";

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); kids.forEach((k) => k && e.append(k)); return e; };

const state = {
  items: [],
  refFaces: [],          // {descriptor, canvas, chosen, from}
  refTapped: new Set(),
  photoResults: [],
  videoScans: [],
  excluded: new Set(),
  thr: 0.5,
  seed: 1,
  players: [],
  scanned: false,
};

// ---------- Navigation ----------
let maxStep = 1;
function go(n) {
  n = Number(n);
  if (n > maxStep) maxStep = n;
  document.querySelectorAll(".step").forEach((s) => (s.hidden = s.id !== `step-${n}`));
  document.querySelectorAll(".step-link").forEach((b) => {
    const k = Number(b.dataset.step);
    b.disabled = k > maxStep;
    if (k === n) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
  });
  if (n !== 5) state.players.forEach((p) => p.pause());
  if (n === 3) enterRefStep();
  if (n === 5) buildPreviews();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document.addEventListener("click", (e) => {
  const g = e.target.closest("[data-goto]");
  if (g && !g.disabled) go(g.dataset.goto);
  const s = e.target.closest(".step-link");
  if (s && !s.disabled) go(s.dataset.step);
});

const meta = () => {
  const born = $("#f-born").value.trim(), died = $("#f-died").value.trim();
  return { name: $("#f-name").value.trim(), tagline: $("#f-tagline").value.trim(), years: born || died ? `${born}${born && died ? " – " : ""}${died}` : "" };
};

// ---------- Step 2: library ----------
const status = (html, isHtml = false) => { const s = $("#google-status"); isHtml ? (s.innerHTML = html) : (s.textContent = html); };

function addItems(items) {
  const seen = new Set(state.items.map((i) => i.id));
  for (const it of items) if (!seen.has(it.id)) { state.items.push(it); seen.add(it.id); }
  state.scanned = false;
  renderLibrary();
}

function thumbFor(it) {
  if (it.kind === "photo") return el("img", { src: it.thumbUrl || it.displayUrl || it.url, loading: "lazy", alt: "" });
  if (it.thumbUrl) return el("img", { src: it.thumbUrl, loading: "lazy", alt: "" });
  return el("video", { src: it.url + (it.source === "local" ? "#t=1" : ""), muted: true, preload: "metadata", playsInline: true });
}

function renderLibrary() {
  const lib = $("#library");
  lib.replaceChildren();
  const photos = state.items.filter((i) => i.kind === "photo").length, videos = state.items.length - photos;
  $("#lib-count").textContent = state.items.length ? `${photos} photo${photos === 1 ? "" : "s"} and ${videos} video${videos === 1 ? "" : "s"}` : "No memories added yet";
  $("#to-3").disabled = !photos;
  for (const it of state.items.slice(0, 400)) {
    const t = el("div", { className: "tile" }, thumbFor(it));
    t.append(el("span", { className: "src", textContent: { drive: "Drive", photos: "Photos", local: "Local" }[it.source] }));
    if (it.kind === "video") t.append(el("span", { className: "badge", textContent: "▶ video" }));
    lib.append(t);
  }
  if (state.items.length > 400) lib.append(el("div", { className: "tile placeholder", textContent: `+${state.items.length - 400} more` }));
}

const yearFromName = (n) => { const m = /(?:^|[^\d])(19[2-9]\d|20[0-4]\d)(?:[^\d]|$)/.exec(n); return m ? Number(m[1]) : null; };
function addLocalFiles(files) {
  const items = [];
  let skipped = 0;
  for (const f of files) {
    const isV = f.type.startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(f.name);
    const isP = /^image\/(jpeg|png|webp|gif|avif)$/.test(f.type) || /\.(jpe?g|png|webp|gif)$/i.test(f.name);
    if (!isV && !isP) { if (!f.name.startsWith(".")) skipped++; continue; }
    const y = yearFromName(f.webkitRelativePath || f.name);
    items.push({
      id: `local:${f.webkitRelativePath || f.name}:${f.size}`, source: "local", kind: isV ? "video" : "photo",
      name: f.name, url: URL.createObjectURL(f), date: y ? new Date(y, 6, 1) : new Date(f.lastModified), dateGuessed: !y,
    });
  }
  addItems(items);
  status(skipped ? `${items.length} added. ${skipped} file${skipped === 1 ? " was" : "s were"} skipped (unsupported type, such as HEIC or AVI).` : `${items.length} added from this computer.`);
}
$("#in-files").addEventListener("change", (e) => { addLocalFiles(e.target.files); e.target.value = ""; });
$("#in-folder").addEventListener("change", (e) => { addLocalFiles(e.target.files); e.target.value = ""; });
$("#btn-clear").addEventListener("click", () => { state.items = []; state.refFaces = []; state.refTapped.clear(); state.scanned = false; renderLibrary(); });

let dragDepth = 0;
addEventListener("dragenter", (e) => { if (e.dataTransfer?.types.includes("Files")) { dragDepth++; document.body.classList.add("dragging"); } });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", async (e) => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging");
  const files = [];
  const walk = async (entry) => {
    if (entry.isFile) files.push(await new Promise((r) => entry.file(r)));
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do { batch = await new Promise((r) => reader.readEntries(r)); for (const en of batch) await walk(en); } while (batch.length);
    }
  };
  const entries = [...(e.dataTransfer.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) for (const en of entries) await walk(en); else files.push(...e.dataTransfer.files);
  if (files.length) { if ($("#step-2").hidden) go(2); addLocalFiles(files); }
});

initGoogle().then((ok) => {
  if (!ok) {
    $("#btn-drive").disabled = $("#btn-photos").disabled = true;
    status("Google sign-in isn’t set up on this copy of the site yet, so only local files work. See the README to add a Google client ID.");
  }
});
$("#btn-drive").addEventListener("click", async () => {
  try { status("Opening Google Drive…"); const items = await pickFromDrive(); addItems(items); status(items.length ? `${items.length} added from Google Drive.` : "Nothing chosen from Drive."); }
  catch (e) { status(e.message); }
});
$("#btn-photos").addEventListener("click", async () => {
  try {
    const items = await pickFromPhotos(status);
    addItems(items);
    const proc = items.filter((i) => i.processing).length;
    status(`${items.length} added from Google Photos.${proc ? ` ${proc} video${proc === 1 ? " is" : "s are"} still processing at Google and may not play yet.` : ""}`);
  } catch (e) { status(e.message); }
});

// ---------- Step 3: reference faces ----------
async function enterRefStep() {
  const grid = $("#ref-pick");
  grid.replaceChildren();
  const photos = state.items.filter((i) => i.kind === "photo").slice(0, 300);
  for (const it of photos) {
    const t = el("div", { className: "tile" + (state.refTapped.has(it.id) ? " selected" : ""), tabIndex: 0, role: "button" }, el("img", { src: it.thumbUrl || it.displayUrl || it.url, loading: "lazy", alt: it.name }));
    t.addEventListener("click", () => tapRefPhoto(it, t));
    grid.append(t);
  }
  renderRefFaces();
  try {
    const backend = await loadModels();
    $("#model-status").textContent = `Face recognition ready (${backend === "webgl" ? "using your graphics card" : "using the processor, so scanning will be slower"}).`;
  } catch (e) { $("#model-status").textContent = "Couldn’t load face recognition: " + e.message; }
}

async function tapRefPhoto(it, tile) {
  if (state.refTapped.has(it.id)) {
    state.refTapped.delete(it.id); tile.classList.remove("selected");
    state.refFaces = state.refFaces.filter((f) => f.from !== it.id);
    return renderRefFaces();
  }
  state.refTapped.add(it.id); tile.classList.add("selected");
  $("#model-status").textContent = "Looking for faces…";
  try {
    await loadModels();
    const img = await loadImage(it.displayUrl || it.url);
    const c = toCanvas(img, img.naturalWidth, img.naturalHeight, 1280);
    const faces = await detectAll(c);
    faces.sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
    faces.forEach((f) => state.refFaces.push({ descriptor: f.descriptor, canvas: cropFace(c, f.box, 168, 0.3), chosen: faces.length === 1, from: it.id }));
    $("#model-status").textContent = faces.length ? `Found ${faces.length} face${faces.length === 1 ? "" : "s"}. ${faces.length > 1 ? "Tap theirs below." : ""}` : "No faces found in that photo. Try a clearer one.";
  } catch (e) { $("#model-status").textContent = e.message; }
  renderRefFaces();
}

function renderRefFaces() {
  const box = $("#ref-faces");
  box.replaceChildren();
  if (!state.refFaces.length) box.append(el("p", { className: "muted", textContent: "Faces found in the photos you tap appear here." }));
  for (const f of state.refFaces) {
    const b = el("button", { className: "face" + (f.chosen ? " chosen" : ""), title: f.chosen ? "Chosen" : "Tap if this is them" }, f.canvas);
    b.addEventListener("click", () => { f.chosen = !f.chosen; renderRefFaces(); });
    box.append(b);
  }
  const n = state.refFaces.filter((f) => f.chosen).length;
  $("#ref-count").textContent = n ? `· ${n} chosen` : "";
  $("#btn-scan").disabled = !n;
}

// ---------- Step 4: scan + review ----------
let stopScan = false;
$("#btn-stop-scan").addEventListener("click", () => (stopScan = true));
$("#btn-scan").addEventListener("click", runScan);

async function runScan() {
  const refs = state.refFaces.filter((f) => f.chosen).map((f) => f.descriptor);
  state.photoResults = []; state.videoScans = []; state.excluded.clear(); stopScan = false;
  go(4);
  $("#scan-progress").hidden = false;
  const queue = [...state.items.filter((i) => i.kind === "photo"), ...state.items.filter((i) => i.kind === "video")];
  let failed = 0, lastRender = 0;
  for (let k = 0; k < queue.length && !stopScan; k++) {
    const it = queue[k];
    const label = `Scanning ${k + 1} of ${queue.length}: ${it.name}`;
    $("#scan-text").textContent = label;
    const setP = (f) => ($("#scan-fill").style.width = `${((k + f) / queue.length) * 100}%`);
    setP(0);
    try {
      if (it.kind === "photo") state.photoResults.push(await scanPhoto(it, refs));
      else state.videoScans.push(await scanVideo(it, refs, { onFrame: setP, shouldStop: () => stopScan }));
    } catch (e) { failed++; console.warn(it.name, e); }
    if (performance.now() - lastRender > 1500) { renderReview(); lastRender = performance.now(); }
  }
  $("#scan-fill").style.width = "100%";
  $("#scan-text").textContent = `Done. Looked through ${queue.length - failed} file${queue.length - failed === 1 ? "" : "s"}` + (failed ? `; ${failed} couldn’t be opened in the browser (often AVI, MPEG or HEIC files).` : ".");
  $("#btn-stop-scan").hidden = true;
  state.scanned = true;
  renderReview();
}

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function currentMoments(includeExcluded = false) {
  const thr = state.thr;
  const photos = state.photoResults.filter((r) => r.dist <= thr).map((r) => ({ ...r, id: r.item.id }));
  const clips = state.videoScans.flatMap((s) => segmentsFor(s, thr));
  const all = [...clips, ...photos];
  return includeExcluded ? all : all.filter((m) => !state.excluded.has(m.id));
}

function reviewTile(m) {
  // 4:5 crop of the frame, centred on their face.
  const img = m.thumb || m.faceThumb;
  const c = el("canvas"); c.width = 240; c.height = 300;
  const k = Math.min(img.width / 240, img.height / 300);
  const cw = 240 * k, ch = 300 * k;
  const fx = m.box ? (m.box.x + m.box.w / 2) * img.width : img.width / 2, fy = m.box ? (m.box.y + m.box.h / 2) * img.height : img.height / 2;
  const sx = Math.max(0, Math.min(img.width - cw, fx - cw / 2)), sy = Math.max(0, Math.min(img.height - ch, fy - ch * 0.45));
  c.getContext("2d").drawImage(img, sx, sy, cw, ch, 0, 0, 240, 300);
  const off = state.excluded.has(m.id);
  const year = m.item.date ? new Date(m.item.date).getFullYear() : "";
  const t = el("div", { className: "tile" + (off ? " off" : ""), role: "checkbox", tabIndex: 0, title: m.item.name }, c,
    el("span", { className: "tick", textContent: "✓" }),
    el("div", { className: "meta", textContent: `${m.kind === "clip" ? `${fmt(m.start)}–${fmt(m.end)} · ` : ""}${year ? year + " · " : ""}${similarity(m.dist)}% match` }));
  t.setAttribute("aria-checked", String(!off));
  const toggle = () => { state.excluded.has(m.id) ? state.excluded.delete(m.id) : state.excluded.add(m.id); renderReview(); };
  t.addEventListener("click", toggle);
  t.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), toggle()));
  return t;
}

function renderReview() {
  $("#thr-label").textContent = state.thr <= 0.42 ? "Very strict" : state.thr <= 0.48 ? "Strict" : state.thr <= 0.54 ? "Balanced" : "Loose";
  const all = currentMoments(true);
  const byDate = (a, b) => (a.item.date ? +new Date(a.item.date) : 9e15) - (b.item.date ? +new Date(b.item.date) : 9e15);
  const clips = all.filter((m) => m.kind === "clip").sort(byDate), photos = all.filter((m) => m.kind === "photo").sort(byDate);
  $("#review-clips").replaceChildren(...clips.map(reviewTile));
  $("#review-photos").replaceChildren(...photos.map(reviewTile));
  const on = (arr) => arr.filter((m) => !state.excluded.has(m.id)).length;
  $("#clip-count").textContent = `· ${on(clips)} of ${clips.length} kept`;
  $("#photo-count").textContent = `· ${on(photos)} of ${photos.length} kept`;
  if (!clips.length && state.scanned) $("#review-clips").replaceChildren(el("p", { className: "muted", textContent: state.videoScans.length ? "No video moments at this strictness." : "No videos were added." }));
  $("#btn-previews").disabled = on(clips) + on(photos) < 2;
}
$("#thr").addEventListener("input", (e) => { state.thr = Number(e.target.value); renderReview(); });
$("#btn-previews").addEventListener("click", () => { state.seed = 1; go(5); });

// ---------- Step 5: previews ----------
let music = null, audioCtx = null, musicDest = null;
$("#in-music").addEventListener("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  if (!music) { music = new Audio(); music.loop = false; }
  music.src = URL.createObjectURL(f);
  $("#music-name").textContent = `Music: ${f.name} (plays in the large view and is saved with the video)`;
});
function musicStream() {
  if (!music?.src) return null;
  if (!audioCtx) {
    audioCtx = new AudioContext();
    const srcNode = audioCtx.createMediaElementSource(music);
    musicDest = audioCtx.createMediaStreamDestination();
    srcNode.connect(musicDest); srcNode.connect(audioCtx.destination);
  }
  return musicDest.stream;
}

function buildPreviews() {
  state.players.forEach((p) => p.destroy());
  state.players = [];
  const moments = pickMoments(currentMoments(), 14, state.seed);
  state.previewMoments = moments;
  const wrap = $("#previews");
  wrap.replaceChildren();
  for (const look of LOOKS) {
    const canvas = el("canvas");
    const bar = el("div", { className: "timebar" });
    const stage = el("div", { className: "stage", title: "Open large" }, canvas, bar, el("div", { className: "playhint", textContent: "⤢" }));
    const card = el("article", { className: "pcard" }, stage,
      el("div", { className: "body" }, el("div", {}, (() => { const h = el("h3", { textContent: look.name }); if (look.tag) h.append(el("span", { className: "tag", textContent: look.tag })); return h; })(), el("p", { textContent: look.description }))));
    wrap.append(card);
    const player = new Player(canvas, { look, moments, meta: meta(), title: $("#opt-title").checked, width: 960, height: 540 });
    player.onTime((t) => (bar.style.width = `${(t / TOTAL) * 100}%`));
    stage.addEventListener("click", () => openTheater(look));
    state.players.push(player);
  }
  $("#btn-play-all").textContent = "Play all";
}
$("#btn-play-all").addEventListener("click", (e) => {
  const anyPlaying = state.players.some((p) => p.playing);
  state.players.forEach((p) => (anyPlaying ? p.pause() : (p.seek(0), p.play())));
  e.target.textContent = anyPlaying ? "Play all" : "Pause all";
});
$("#btn-reshuffle").addEventListener("click", () => { state.seed++; buildPreviews(); });
$("#opt-title").addEventListener("change", (e) => state.players.forEach((p) => p.setTitle(e.target.checked)));

// Theater view
let theater = null, theaterLook = null;
function openTheater(look) {
  state.players.forEach((p) => p.pause());
  $("#btn-play-all").textContent = "Play all";
  theaterLook = look;
  $("#theater-title").textContent = look.name;
  $("#theater-desc").textContent = look.description;
  $("#export-status").textContent = "";
  const canvas = el("canvas");
  $("#theater-stage").replaceChildren(canvas);
  theater = new Player(canvas, { look, moments: state.previewMoments, meta: meta(), title: $("#opt-title").checked, width: 1280, height: 720 });
  theater.onTime((t) => { $("#theater-seek").value = t; $("#theater-time").textContent = fmt(t); if (t < 0.05 && music?.src) music.currentTime = 0; });
  $("#theater").showModal();
  theater.play(); $("#theater-play").textContent = "Pause";
  if (music?.src) { musicStream(); audioCtx.resume(); music.currentTime = 0; music.play().catch(() => {}); }
}
function closeTheater() { theater?.destroy(); theater = null; music?.pause(); }
$("#theater").addEventListener("close", closeTheater);
$("#theater-close").addEventListener("click", () => $("#theater").close());
$("#theater-play").addEventListener("click", () => {
  theater.toggle();
  $("#theater-play").textContent = theater.playing ? "Pause" : "Play";
  if (music?.src) { if (theater.playing) { music.currentTime = theater.t; music.play().catch(() => {}); } else music.pause(); }
});
$("#theater-seek").addEventListener("input", (e) => { theater.seek(Number(e.target.value)); if (music?.src) music.currentTime = theater.t; });
$("#theater-export").addEventListener("click", async () => {
  const btn = $("#theater-export"); btn.disabled = true;
  try {
    const audio = musicStream();
    if (audio) { await audioCtx.resume(); music.currentTime = 0; music.play().catch(() => {}); }
    const { blob, ext } = await exportVideo(theater, { audio, onProgress: (p) => ($("#export-status").textContent = `Recording… ${Math.round(p * 100)}% (it records in real time, about 30 seconds)`) });
    music?.pause();
    const name = `${(meta().name || "Tribute").replace(/[^\w\s-]/g, "")} - ${theaterLook.name} preview.${ext}`;
    const a = el("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    $("#export-status").textContent = `Saved “${name}” to your downloads.`;
    theater.play(); $("#theater-play").textContent = "Pause";
  } catch (e) { $("#export-status").textContent = e.message; }
  btn.disabled = false;
});

go(1);
// Expose for automated testing.
window.__ff = { state, go, addLocalFiles };
