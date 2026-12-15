/**
 * Headless Chrome smoke against a running local server.
 * Uses the system Chrome binary. Does not add Playwright.
 * Run: SMOKE_URL=http://127.0.0.1:3000 npm run test:chrome-smoke
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";

const url = process.env.SMOKE_URL ?? "http://127.0.0.1:3000/";
const chromeCandidates = [
  process.env.CHROME_PATH,
  "/usr/local/bin/google-chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((candidate): candidate is string => typeof candidate === "string" && candidate.length > 0);

const chrome = chromeCandidates.find((candidate) => fs.existsSync(candidate));
if (!chrome) {
  console.error("[FAIL] no Chrome binary found for smoke");
  process.exit(1);
}

const result = spawnSync(
  "timeout",
  [
    "25",
    chrome,
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--virtual-time-budget=8000",
    "--dump-dom",
    url,
  ],
  { encoding: "utf8", maxBuffer: 8_000_000 },
);

if (result.error) {
  console.error(`[FAIL] chrome smoke spawn: ${result.error.message}`);
  process.exit(1);
}

const html = result.stdout ?? "";
const hasTitle = html.includes("<title>");
const hasRoot = html.includes('id="root"') || html.includes("Gridiron");
// Vite keeps a websocket open, so headless Chrome can outlive --dump-dom.
// timeout exits 124 after the DOM has already been written.
const dumped = result.status === 0 || result.status === 124;
if (!dumped || !hasTitle || !hasRoot) {
  console.error(`[FAIL] chrome smoke status=${result.status ?? "null"} title=${hasTitle} root=${hasRoot}`);
  console.error((result.stderr ?? "").slice(0, 500));
  process.exit(1);
}

console.log(`[PASS] chrome smoke rendered ${url} (${html.length} bytes)`);
