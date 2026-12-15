/**
 * Headless Chrome smoke against the production bundle.
 * Uses the system Chrome binary. Does not add Playwright.
 * Chrome is stopped after the dumped DOM contains the hydrated app.
 * A blank page that never hydrates is a failure.
 * Run: SMOKE_URL=http://127.0.0.1:3000 npm run test:chrome-smoke
 */
import { spawn } from "node:child_process";
import fs from "node:fs";

const url = process.env.SMOKE_URL ?? "http://127.0.0.1:3000/";
const APP_CONTENT = "Gridiron Gateway Recruiting Network";
const DEADLINE_MS = 20_000;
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

function rendered(html: string): boolean {
  const blankRoot = /id="root">\s*<\/div>/.test(html);
  const hasAppContent = html.includes(APP_CONTENT);
  const hasBuiltAsset = /\/assets\/[^"' ]+\.js/.test(html);
  const isDevBundle = html.includes("/src/main.tsx") || html.includes("/@vite/");
  return !blankRoot && hasAppContent && hasBuiltAsset && !isDevBundle;
}

const child = spawn(
  chrome,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--virtual-time-budget=8000",
    "--dump-dom",
    url,
  ],
  { stdio: ["ignore", "pipe", "pipe"] },
);

let html = "";
let stderr = "";
let settled = false;

function finish(ok: boolean, reason: string): void {
  if (settled) return;
  settled = true;
  clearTimeout(deadline);
  if (!child.killed) child.kill("SIGTERM");
  if (!ok) {
    console.error(`[FAIL] chrome smoke ${reason}`);
    console.error(stderr.slice(0, 500));
    process.exit(1);
  }
  console.log(`[PASS] chrome smoke rendered production app at ${url} (${html.length} bytes)`);
  process.exit(0);
}

child.stdout.setEncoding("utf8");
child.stderr.setEncoding("utf8");
child.stdout.on("data", (chunk: string) => {
  html += chunk;
  if (rendered(html)) finish(true, "rendered");
});
child.stderr.on("data", (chunk: string) => {
  stderr += chunk;
});
child.on("error", (error) => {
  finish(false, `spawn: ${error.message}`);
});
child.on("close", (code) => {
  if (rendered(html)) {
    finish(true, "rendered");
    return;
  }
  finish(false, `exited ${code ?? "null"} before the production app rendered`);
});

const deadline = setTimeout(() => {
  finish(false, "deadline reached before the production app rendered");
}, DEADLINE_MS);
