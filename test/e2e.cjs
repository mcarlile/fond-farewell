// End-to-end smoke test with local files: add media, pick a reference face,
// scan, review, play previews, record one export. Screenshots go to OUT.
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const path = require("path");
const MEDIA = process.argv[2];
const OUT = process.argv[3] || "/tmp/e2e";
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/google-chrome", headless: "new", protocolTimeout: 900000,
    args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required", "--window-size=1400,1000"],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  page.on("console", (m) => !/willReadFrequently/.test(m.text()) && console.log("[page]", m.type(), m.text().slice(0, 300)));
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await page.goto("http://localhost:8787/", { waitUntil: "networkidle0" });
  await page.type("#f-name", "Barbara Pettit Holman");
  await page.type("#f-born", "1936"); await page.type("#f-died", "2026");
  await page.screenshot({ path: `${OUT}/1-about.png` });
  await page.click('[data-goto="2"]');
  const files = fs.readdirSync(MEDIA).map((f) => path.join(MEDIA, f));
  const input = await page.$("#in-files");
  await input.uploadFile(...files);
  await page.waitForFunction(() => window.__ff.state.items.length > 0);
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: `${OUT}/2-library.png` });
  await page.click("#to-3");
  await page.waitForFunction(() => /ready|Couldn/.test(document.querySelector("#model-status").textContent), { timeout: 120000 });
  console.log("model:", await page.$eval("#model-status", (e) => e.textContent));
  // tap the reference portrait
  const idx = await page.evaluate(() => window.__ff.state.items.filter((i) => i.kind === "photo").findIndex((i) => i.name.startsWith("ref_")));
  const tiles = await page.$$("#ref-pick .tile");
  await tiles[idx].click();
  await page.waitForFunction(() => window.__ff.state.refFaces.length > 0 || /No faces/.test(document.querySelector("#model-status").textContent), { timeout: 60000 });
  console.log("ref faces:", await page.evaluate(() => window.__ff.state.refFaces.length));
  await page.evaluate(() => { const f = window.__ff.state.refFaces; if (!f.some((x) => x.chosen)) document.querySelector("#ref-faces .face").click(); });
  await page.screenshot({ path: `${OUT}/3-ref.png` });
  const t0 = Date.now();
  await page.click("#btn-scan");
  await page.waitForFunction(() => window.__ff.state.scanned, { timeout: 800000, polling: 3000 });
  console.log("scan secs:", (Date.now() - t0) / 1000);
  console.log("scan text:", await page.$eval("#scan-text", (e) => e.textContent));
  console.log("counts:", await page.$eval("#clip-count", (e) => e.textContent), await page.$eval("#photo-count", (e) => e.textContent));
  await page.screenshot({ path: `${OUT}/4-review.png`, fullPage: true });
  await page.click("#btn-previews");
  await new Promise((r) => setTimeout(r, 1500));
  await page.click("#btn-play-all");
  for (const t of [2, 6, 12, 20]) {
    await new Promise((r) => setTimeout(r, (t - (t === 2 ? 0 : [2, 6, 12, 20][[2, 6, 12, 20].indexOf(t) - 1])) * 1000));
    await page.screenshot({ path: `${OUT}/5-previews-${t}s.png`, fullPage: true });
    // also grab each canvas at full res
    const imgs = await page.$$eval("#previews canvas", (cs) => cs.map((c) => c.toDataURL("image/jpeg", 0.85)));
    imgs.forEach((d, i) => fs.writeFileSync(`${OUT}/look${i}-${t}s.jpg`, Buffer.from(d.split(",")[1], "base64")));
  }
  if (process.env.EXPORT) {
    await page.click("#btn-play-all");
    const stages = await page.$$("#previews .stage");
    await stages[0].click();
    await new Promise((r) => setTimeout(r, 2000));
    await page.screenshot({ path: `${OUT}/6-theater.png` });
    const cdp = await page.createCDPSession();
    await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: OUT });
    await page.click("#theater-export");
    await page.waitForFunction(() => /Saved|can’t/.test(document.querySelector("#export-status").textContent), { timeout: 90000 });
    console.log("export:", await page.$eval("#export-status", (e) => e.textContent));
    await new Promise((r) => setTimeout(r, 2000));
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
