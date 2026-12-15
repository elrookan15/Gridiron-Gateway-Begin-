/**
 * Executes the suites CI previously left as package scripts only.
 * A script name in ci.yml is not a pass. Each suite must exit 0 and print its result.
 * Run: npx tsx src/ciOrphanSuiteTest.ts
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
const pkg = fs.readFileSync(path.join(root, "package.json"), "utf8");
const smoke = fs.readFileSync(path.join(root, "scripts/chromeSmoke.ts"), "utf8");

interface SuiteRun {
  script: string;
  resultMarker: string;
}

const suites: SuiteRun[] = [
  { script: "test:demo-mode", resultMarker: "demoModeTestSuite: all checks passed" },
  { script: "test:nil-valuation", resultMarker: "RESULTS:" },
  { script: "test:ncaa-clearance", resultMarker: "RESULTS:" },
  { script: "test:ncaa-auditor-asp", resultMarker: "Test Files" },
];

let failures = 0;

function fail(message: string): void {
  failures += 1;
  console.error(`[FAIL] ${message}`);
}

for (const suite of suites) {
  if (!pkg.includes(`"${suite.script}"`)) {
    fail(`${suite.script} is missing from package.json`);
    continue;
  }
  if (!ci.includes(`npm run ${suite.script}`)) {
    fail(`CI does not run ${suite.script}`);
    continue;
  }
  const run = spawnSync("npm", ["run", suite.script], {
    cwd: root,
    encoding: "utf8",
    env: process.env,
  });
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  if (run.status !== 0) {
    fail(`${suite.script} exited ${run.status ?? "null"}`);
    console.error(output.slice(-800));
    continue;
  }
  if (!output.includes(suite.resultMarker)) {
    fail(`${suite.script} exited 0 without ${suite.resultMarker}`);
    continue;
  }
  if (suite.script !== "test:ncaa-auditor-asp" && !output.includes("PASSED") && !output.includes("passed")) {
    fail(`${suite.script} printed no passing assertion`);
    continue;
  }
  console.log(`[PASS] ${suite.script} exited 0 with ${suite.resultMarker}`);
}

if (!/"strict"\s*:\s*true/.test(fs.readFileSync(path.join(root, "tsconfig.json"), "utf8"))) {
  fail("tsconfig strict is enabled");
} else {
  console.log("[PASS] tsconfig strict is enabled");
}

if (!ci.includes("NODE_ENV=production") || !ci.includes("npm start") || ci.includes("npm run dev")) {
  fail("CI smoke must start the production bundle, not the dev server");
} else {
  console.log("[PASS] CI smoke starts the production bundle");
}

if (
  smoke.includes("spawnSync") ||
  smoke.includes("124") ||
  !smoke.includes("Gridiron Gateway Recruiting Network") ||
  !smoke.includes("assets") ||
  !smoke.includes("/src/main.tsx") ||
  !smoke.includes("deadline reached before the production app rendered")
) {
  fail("chrome smoke must fail a blank page, require the built bundle, and not treat a timeout as success");
} else {
  console.log("[PASS] chrome smoke rejects blank pages, dev bundles, and timeouts");
}

const rlsSuitePath = path.join(root, "src/rlsPolicyTestSuite.ts");
const rlsSuitePresent = fs.existsSync(rlsSuitePath);
const rlsScriptPresent = pkg.includes('"test:rls-policy"');
if (rlsSuitePresent !== rlsScriptPresent) {
  fail("RLS policy suite file and test:rls-policy script must land together");
} else if (rlsSuitePresent) {
  const rlsRun = spawnSync("npm", ["run", "test:rls-policy"], {
    cwd: root,
    encoding: "utf8",
    env: process.env,
  });
  const rlsOutput = `${rlsRun.stdout ?? ""}${rlsRun.stderr ?? ""}`;
  if (rlsRun.status !== 0 || !rlsOutput.includes("rls policy suite passed")) {
    fail("landed RLS policy suite must exit 0 and print its result");
    const failLines = rlsOutput
      .split("\n")
      .filter((line) => line.includes("[FAIL]") || line.includes("rls policy suite"));
    console.error(failLines.length > 0 ? failLines.join("\n") : rlsOutput.slice(-800));
  } else {
    console.log("[PASS] landed RLS policy suite exited 0");
  }
} else {
  console.log("[PASS] RLS policy suite is absent on this branch and is not banned");
}

if (failures > 0) {
  console.error(`ci orphan suite failed: ${failures}`);
  process.exit(1);
}

console.log("ci orphan suite passed");
