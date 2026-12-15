/**
 * Fails if the repo still pins a retired host.
 * The needle is assembled so this file is not itself a match.
 * Run: npx tsx src/noHostPinTestSuite.ts
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const needle = ["ver", "cel"].join("");

let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`[PASS] ${name}`);
    return;
  }
  failures += 1;
  console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
}

check("retired host manifest is absent", !fs.existsSync(path.join(root, `${needle}.json`)));

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const depNames = [
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.devDependencies ?? {}),
];
check(
  "package.json has no retired host dependency",
  depNames.every((name) => !name.toLowerCase().includes(needle)),
);

let grepOut = "";
try {
  grepOut = execFileSync("git", ["grep", "-n", "-i", needle, "--", ".", ":!node_modules", ":!packages/ncaa-recruiting-auditor/node_modules"], {
    cwd: root,
    encoding: "utf8",
  });
} catch (error) {
  const err = error as { status?: number; stdout?: string };
  if (err.status !== 1) {
    console.error("[FAIL] git grep could not scan the repo");
    process.exit(1);
  }
  grepOut = err.stdout ?? "";
}

const hits = grepOut
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.length > 0);
check("tracked files contain no retired host references", hits.length === 0, hits.slice(0, 8).join(" | "));

const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
check(
  "README states deployment target TBD",
  readme.includes("Deployment target is **TBD**") &&
    readme.includes("Cloud Run") &&
    readme.includes("Firebase Hosting"),
);

if (failures > 0) {
  console.error(`host pin suite failed: ${failures}`);
  process.exit(1);
}

console.log("host pin suite passed");
