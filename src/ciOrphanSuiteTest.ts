/**
 * Asserts CI runs the orphan suites that package.json already defines.
 * Run: npx tsx src/ciOrphanSuiteTest.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
const pkg = fs.readFileSync(path.join(root, "package.json"), "utf8");

const required = [
  "test:demo-mode",
  "test:nil-valuation",
  "test:ncaa-clearance",
  "test:ncaa-auditor-asp",
  "test:rls-policy",
  "test:chrome-smoke",
] as const;

let failures = 0;

for (const script of required) {
  const inPackage = pkg.includes(`"${script}"`);
  const inCi = ci.includes(`npm run ${script}`);
  if (inPackage && inCi) {
    console.log(`[PASS] CI runs ${script}`);
  } else {
    failures += 1;
    console.error(`[FAIL] CI runs ${script} (package=${inPackage} ci=${inCi})`);
  }
}

if (!/"strict"\s*:\s*true/.test(fs.readFileSync(path.join(root, "tsconfig.json"), "utf8"))) {
  failures += 1;
  console.error("[FAIL] tsconfig strict is enabled");
} else {
  console.log("[PASS] tsconfig strict is enabled");
}

if (failures > 0) {
  console.error(`ci orphan suite failed: ${failures}`);
  process.exit(1);
}

console.log("ci orphan suite passed");
