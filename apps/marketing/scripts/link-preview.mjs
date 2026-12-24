#!/usr/bin/env node
// Renders the home page's link-preview image, public/og-0.6.png: the headline over the hero video's
// Quick Add frame. Run it after `pnpm --filter @pikos/desktop record:hero`, whose dark take it reads.
//
//   node apps/marketing/scripts/link-preview.mjs

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const DESKTOP = join(import.meta.dirname, "../../desktop");
const RECORDINGS = join(DESKTOP, "recordings");
const OUT = join(import.meta.dirname, "../public/og-0.6.png");
const { chromium } = createRequire(join(DESKTOP, "package.json"))("@playwright/test");

const posterAt = readFileSync(join(RECORDINGS, "hero-dark/poster-at"), "utf8").trim();
const frame = execFileSync(
  "ffmpeg",
  ["-v", "error", "-ss", posterAt, "-i", join(RECORDINGS, "pikos-hero-dark.mp4")].concat([
    "-frames:v",
    "1",
    "-f",
    "image2pipe",
    "-c:v",
    "png",
    "-",
  ]),
  { maxBuffer: 64 * 1024 * 1024 }
).toString("base64");

const html = `<!doctype html><html><head><meta charset="utf-8" />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@700&display=swap" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { position: relative; width: 1200px; height: 630px; overflow: hidden; background: #161613;
    font-family: Inter, system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
  .glow { position: absolute; left: 50%; top: 250px; width: 1100px; height: 520px; translate: -50% 0; filter: blur(60px);
    background: radial-gradient(60% 70% at 30% 40%, rgb(45 212 168 / 0.16), transparent 70%),
                radial-gradient(55% 65% at 75% 55%, rgb(192 106 88 / 0.24), transparent 70%); }
  h1 { position: absolute; top: 52px; left: 0; right: 0; text-align: center; color: #f8f8f6; font-weight: 700;
    font-size: 58px; letter-spacing: -0.025em; line-height: 1.08; }
  h1 span { color: #c06a58; }
  .window { position: absolute; left: 50%; top: 184px; width: 1000px; translate: -50% 0; border-radius: 12px; overflow: hidden;
    border: 1px solid rgb(255 255 255 / 0.12); box-shadow: 0 30px 80px rgb(0 0 0 / 0.55); }
  .window img { display: block; width: 100%; }
  .dots { position: absolute; left: 13.3px; top: 16.25px; display: flex; gap: 6.7px; }
  .dots i { width: 10px; height: 10px; border-radius: 50%; background: rgb(255 255 255 / 0.2); }
</style></head><body>
  <div class="glow"></div>
  <h1>Notes, tasks, and calendar. <span>One app.</span></h1>
  <div class="window"><img src="data:image/png;base64,${frame}" /><span class="dots"><i></i><i></i><i></i></span></div>
</body></html>`;

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({
  deviceScaleFactor: 2,
  viewport: { height: 630, width: 1200 },
});
await page.setContent(html, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: OUT });
await browser.close();
console.log(OUT);
