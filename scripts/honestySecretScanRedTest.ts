/**
 * Red test for the retired-secret byte scan.
 * Requires HONESTY_RETIRED_SECRET. Never prints the secret.
 * Each planted fixture must make demoHonestyTestSuite exit non-zero.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const secret = process.env.HONESTY_RETIRED_SECRET;

if (typeof secret !== "string" || secret.length === 0) {
  console.error("[FAIL] honesty secret red test requires HONESTY_RETIRED_SECRET");
  process.exit(1);
}

function runSuite(extraPath: string): number {
  const result = spawnSync("npx", ["tsx", "src/demoHonestyTestSuite.ts"], {
    cwd: root,
    env: {
      ...process.env,
      HONESTY_RETIRED_SECRET: secret,
      HONESTY_REQUIRE_SECRET_SCAN: "1",
      HONESTY_SCAN_EXTRA: extraPath,
    },
    encoding: "utf8",
  });
  return result.status ?? 1;
}

function plant(name: string, contents: string): string {
  const file = path.join(os.tmpdir(), `honesty-red-${process.pid}-${name}.ts`);
  fs.writeFileSync(file, contents, "utf8");
  return file;
}

const fragments = [...secret].map((char) => JSON.stringify(char)).join(" + ");
const cases: Array<{ name: string; contents: string }> = [
  { name: "raw-fixture", contents: `export const fixtureCoachPassword = ${JSON.stringify(secret)};\n` },
  {
    name: "thirteen-literals",
    contents: `export const fixtureCoachPassword = ${fragments};\n`,
  },
  {
    name: "base64url",
    contents: `export const fixtureCoachPassword = ${JSON.stringify(Buffer.from(secret, "utf8").toString("base64url"))};\n`,
  },
  {
    name: "hex",
    contents: `export const fixtureCoachPassword = ${JSON.stringify(Buffer.from(secret, "utf8").toString("hex"))};\n`,
  },
  {
    name: "comment-fragments",
    contents: `// ${secret.slice(0, Math.ceil(secret.length / 2))}\n// ${secret.slice(Math.ceil(secret.length / 2))}\nexport const fixtureCoachPassword = "planted";\n`,
  },
];

let failures = 0;
for (const item of cases) {
  const file = plant(item.name, item.contents);
  const status = runSuite(file);
  fs.unlinkSync(file);
  if (status === 0) {
    failures += 1;
    console.error(`[FAIL] planted ${item.name} fixture was not detected`);
    continue;
  }
  console.log(`[PASS] planted ${item.name} fixture failed the secret scan`);
}

if (failures > 0) {
  console.error(`honesty secret red test failed: ${failures}`);
  process.exit(1);
}

console.log("honesty secret red test passed");
