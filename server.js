// Fond Farewell — tiny zero-dependency server.
// Serves the static site, exposes Google config, and proxies Google Drive /
// Google Photos media so <video>/<img> can stream it same-origin (with Range
// support) without exposing the OAuth token in URLs.
//
//   GOOGLE_CLIENT_ID=... GOOGLE_API_KEY=... GOOGLE_APP_ID=... node server.js
//
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 8787);
const PUBLIC = path.join(__dirname, "public");
const CONFIG = {
  clientId: process.env.GOOGLE_CLIENT_ID || "",
  apiKey: process.env.GOOGLE_API_KEY || "",
  appId: process.env.GOOGLE_APP_ID || "", // Cloud project number (for Drive Picker)
};

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".bin": "application/octet-stream",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".mp4": "video/mp4",
};

// sid -> { token, expires }
const sessions = new Map();
const SESSION_TTL = 60 * 60 * 1000;

function getSid(req) {
  const m = /(?:^|;\s*)ff_sid=([a-f0-9]{48})/.exec(req.headers.cookie || "");
  return m ? m[1] : null;
}
function tokenFor(req) {
  const s = sessions.get(getSid(req));
  if (!s || s.expires < Date.now()) return null;
  return s.token;
}

function send(res, code, body, headers = {}) {
  res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8", ...headers });
  res.end(body);
}

function readBody(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > limit) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

// Only these upstreams may be proxied.
function upstreamFor(u) {
  const src = u.searchParams.get("src");
  if (src === "drive") {
    const id = u.searchParams.get("id") || "";
    if (!/^[\w-]{10,200}$/.test(id)) return null;
    return `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`;
  }
  if (src === "drivethumb") {
    const id = u.searchParams.get("id") || "";
    if (!/^[\w-]{10,200}$/.test(id)) return null;
    return `https://www.googleapis.com/drive/v3/files/${id}?fields=thumbnailLink`; // resolved below
  }
  if (src === "photos") {
    let target;
    try { target = new URL(u.searchParams.get("url") || ""); } catch { return null; }
    if (target.protocol !== "https:" || !/(^|\.)googleusercontent\.com$/.test(target.hostname)) return null;
    const suffix = u.searchParams.get("p") || "=d";
    if (!/^=(d|dv|w\d{1,4}-h\d{1,4}(-c)?(-no)?)$/.test(suffix)) return null;
    return target.toString() + suffix;
  }
  return null;
}

function proxy(req, res, target, token, redirects = 0) {
  const headers = { Authorization: `Bearer ${token}` };
  if (req.headers.range) headers.Range = req.headers.range;
  const up = https.get(target, { headers }, (r) => {
    if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && redirects < 4) {
      r.resume();
      const next = new URL(r.headers.location, target);
      if (!/(^|\.)(googleusercontent|googleapis)\.com$/.test(next.hostname)) return send(res, 502, "bad redirect");
      return proxy(req, res, next.toString(), token, redirects + 1);
    }
    const out = { "Cache-Control": "private, max-age=3000" };
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) if (r.headers[h]) out[h] = r.headers[h];
    if (!out["accept-ranges"] && r.statusCode === 200) out["accept-ranges"] = "bytes";
    res.writeHead(r.statusCode, out);
    r.pipe(res);
  });
  up.on("error", (e) => send(res, 502, "upstream error: " + e.message));
  req.on("close", () => up.destroy());
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://localhost");

  if (u.pathname === "/config.json") {
    return send(res, 200, JSON.stringify(CONFIG), { "Content-Type": "application/json", "Cache-Control": "no-store" });
  }

  if (u.pathname === "/api/session" && req.method === "POST") {
    if (req.headers["content-type"] !== "application/json") return send(res, 415, "json only");
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, "bad json"); }
    if (typeof body.token !== "string" || body.token.length > 4096) return send(res, 400, "bad token");
    const sid = getSid(req) || crypto.randomBytes(24).toString("hex");
    sessions.set(sid, { token: body.token, expires: Date.now() + SESSION_TTL });
    return send(res, 204, "", { "Set-Cookie": `ff_sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600` });
  }

  if (u.pathname === "/api/media") {
    const token = tokenFor(req);
    if (!token) return send(res, 401, "not signed in");
    const target = upstreamFor(u);
    if (!target) return send(res, 400, "bad media request");
    if (u.searchParams.get("src") === "drivethumb") {
      // Look up the thumbnail link, then proxy it at a useful size.
      https.get(target, { headers: { Authorization: `Bearer ${token}` } }, (r) => {
        let d = ""; r.on("data", (c) => (d += c)); r.on("end", () => {
          try {
            const link = JSON.parse(d).thumbnailLink;
            if (!link) return send(res, 404, "no thumbnail");
            proxy(req, res, link.replace(/=s\d+$/, "=s1600"), token);
          } catch { send(res, 502, "bad upstream"); }
        });
      }).on("error", () => send(res, 502, "upstream error"));
      return;
    }
    return proxy(req, res, target, token);
  }

  // Static files
  let p = decodeURIComponent(u.pathname);
  if (p.endsWith("/")) p += "index.html";
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) return send(res, 403, "forbidden");
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "not found");
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
      "Content-Length": st.size,
      "Cache-Control": file.includes(`${path.sep}models${path.sep}`) || file.includes(`${path.sep}vendor${path.sep}`) ? "public, max-age=86400" : "no-cache",
    });
    fs.createReadStream(file).pipe(res);
  });
});

setInterval(() => { const now = Date.now(); for (const [k, v] of sessions) if (v.expires < now) sessions.delete(k); }, 60000).unref();

server.listen(PORT, () => {
  console.log(`Fond Farewell running at http://localhost:${PORT}`);
  if (!CONFIG.clientId) console.log("No GOOGLE_CLIENT_ID set: Google buttons are disabled; local files still work.");
});
