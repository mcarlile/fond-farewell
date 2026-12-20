// Google sign-in (Google Identity Services), Google Drive Picker and the
// Google Photos Picker API. Media bytes are streamed through our own server
// (/api/media) so <video> can seek with Range requests and canvases stay
// same-origin.
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const PHOTOS_SCOPE = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly";

let config = null;
let tokenClient = null;
let token = null;
let tokenExpiry = 0;
let grantedScopes = new Set();

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src; s.async = true; s.onload = resolve; s.onerror = () => reject(new Error("Could not load " + src));
    document.head.appendChild(s);
  });
}

export async function initGoogle() {
  config = await fetch("/config.json").then((r) => r.json()).catch(() => ({}));
  return Boolean(config.clientId);
}

async function ensureToken(scope) {
  if (!config?.clientId) throw new Error("Google isn’t set up on this site yet (no client ID).");
  await loadScript("https://accounts.google.com/gsi/client");
  if (token && Date.now() < tokenExpiry - 60000 && grantedScopes.has(scope)) return token;
  return new Promise((resolve, reject) => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: config.clientId,
      scope: [...new Set([...grantedScopes, scope])].join(" "),
      include_granted_scopes: true,
      callback: async (resp) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        token = resp.access_token;
        tokenExpiry = Date.now() + Number(resp.expires_in || 3600) * 1000;
        (resp.scope || "").split(" ").forEach((s) => grantedScopes.add(s));
        if (!grantedScopes.has(scope)) return reject(new Error("Permission wasn’t granted."));
        // Hand the token to our server so it can stream media for <video>/<img>.
        await fetch("/api/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
        resolve(token);
      },
      error_callback: (e) => reject(new Error(e?.message || "Sign-in was closed.")),
    });
    tokenClient.requestAccessToken({ prompt: grantedScopes.size ? "" : "consent" });
  });
}

const yearFromName = (name) => {
  const m = /(?:^|[^\d])(19[2-9]\d|20[0-4]\d)(?:[^\d]|$)/.exec(name || "");
  return m ? Number(m[1]) : null;
};

// ---------- Google Drive ----------
export async function pickFromDrive() {
  const tk = await ensureToken(DRIVE_SCOPE);
  await loadScript("https://apis.google.com/js/api.js");
  await new Promise((r) => gapi.load("picker", r));
  const docs = await new Promise((resolve) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setIncludeFolders(true)
      .setMimeTypes("video/mp4,video/quicktime,video/x-m4v,video/webm,video/mpeg,video/avi,image/jpeg,image/png,image/heic,image/webp,image/gif")
      .setMode(google.picker.DocsViewMode.GRID);
    const b = new google.picker.PickerBuilder()
      .addView(view)
      .enableFeature(google.picker.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(tk)
      .setTitle("Choose photos and home videos")
      .setCallback((data) => {
        if (data.action === google.picker.Action.PICKED) resolve(data.docs || []);
        else if (data.action === google.picker.Action.CANCEL) resolve([]);
      });
    if (config.apiKey) b.setDeveloperKey(config.apiKey);
    if (config.appId) b.setAppId(config.appId);
    b.build().setVisible(true);
  });
  const items = [];
  for (const d of docs) {
    const isVideo = (d.mimeType || "").startsWith("video/");
    const isImage = (d.mimeType || "").startsWith("image/");
    if (!isVideo && !isImage) continue;
    let meta = {};
    try {
      meta = await fetch(`https://www.googleapis.com/drive/v3/files/${d.id}?fields=createdTime,modifiedTime,imageMediaMetadata(time,width,height),videoMediaMetadata(width,height,durationMillis)`, {
        headers: { Authorization: `Bearer ${tk}` },
      }).then((r) => r.json());
    } catch { /* fall back to name */ }
    const exif = meta.imageMediaMetadata?.time; // "2004:07:18 13:22:01"
    let date = exif ? new Date(exif.replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3")) : null;
    const y = yearFromName(d.name);
    if (y) date = date && date.getFullYear() === y ? date : new Date(y, 6, 1);
    items.push({
      id: "drive:" + d.id,
      source: "drive",
      kind: isVideo ? "video" : "photo",
      name: d.name,
      url: `/api/media?src=drive&id=${encodeURIComponent(d.id)}`,
      // HEIC can't be decoded by most browsers; use Drive's rendered thumbnail instead.
      displayUrl: /heic/i.test(d.mimeType) ? `/api/media?src=drivethumb&id=${encodeURIComponent(d.id)}` : null,
      date: date || (meta.createdTime ? new Date(meta.createdTime) : null),
      dateGuessed: !exif && !y,
    });
  }
  return items;
}

// ---------- Google Photos (Picker API) ----------
export async function pickFromPhotos(onStatus = () => {}) {
  const tk = await ensureToken(PHOTOS_SCOPE);
  const api = (path, opts = {}) =>
    fetch("https://photospicker.googleapis.com/v1/" + path, { ...opts, headers: { Authorization: `Bearer ${tk}`, ...(opts.headers || {}) } })
      .then(async (r) => { if (!r.ok) throw new Error(`Google Photos: ${r.status} ${await r.text()}`); return r.status === 204 ? {} : r.json(); });

  const session = await api("sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const win = window.open(session.pickerUri + "/autoclose", "gphotos-picker", "width=1100,height=800");
  if (!win) onStatus(`Your browser blocked the Google Photos window. <a href="${session.pickerUri}" target="_blank" rel="noopener">Open it here</a>.`, true);
  else onStatus("Choose photos and videos in the Google Photos window, then press Done.");

  const pollMs = Math.max(1000, parseFloat(session.pollingConfig?.pollInterval || "3") * 1000);
  const deadline = Date.now() + Math.min(30 * 60 * 1000, parseFloat(session.pollingConfig?.timeoutIn || "1800") * 1000);
  let s = session;
  while (!s.mediaItemsSet) {
    if (Date.now() > deadline) throw new Error("Google Photos selection timed out.");
    await new Promise((r) => setTimeout(r, pollMs));
    s = await api("sessions/" + session.id);
  }
  onStatus("Bringing in your selection…");
  const items = [];
  let pageToken = "";
  do {
    const page = await api(`mediaItems?sessionId=${encodeURIComponent(session.id)}&pageSize=100${pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : ""}`);
    for (const m of page.mediaItems || []) {
      const f = m.mediaFile || {};
      const isVideo = m.type === "VIDEO";
      const base = encodeURIComponent(f.baseUrl);
      items.push({
        id: "photos:" + m.id,
        source: "photos",
        kind: isVideo ? "video" : "photo",
        name: f.filename || m.id,
        url: `/api/media?src=photos&url=${base}&p=${encodeURIComponent(isVideo ? "=dv" : "=w2048-h2048")}`,
        thumbUrl: `/api/media?src=photos&url=${base}&p=${encodeURIComponent("=w480-h480-no")}`,
        date: m.createTime ? new Date(m.createTime) : null,
        width: f.mediaFileMetadata?.width, height: f.mediaFileMetadata?.height,
        processing: isVideo && f.mediaFileMetadata?.videoMetadata?.processingStatus !== "READY",
      });
    }
    pageToken = page.nextPageToken || "";
  } while (pageToken);
  api("sessions/" + session.id, { method: "DELETE" }).catch(() => {});
  return items;
}
