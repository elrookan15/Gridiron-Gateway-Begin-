import { execSync } from "child_process";
import fs from "node:fs";
import path from "node:path";

console.log("⚡ ==================================================");
console.log("⚡ GRIDIRON GATEWAY, CAPGM & RALLYSAFE PRE-COMMIT SUITE");
console.log("⚡ ==================================================\n");

try {
  console.log("1️⃣ Executing TypeScript Strict Compilation Check (tsc --noEmit)...");
  execSync("npx tsc --noEmit", { stdio: "inherit" });
  console.log("✅ TypeScript Compilation Passed (0 Errors).\n");

  console.log("2️⃣ Executing NCAA Statutory Compliance Test Suite (10/10 Fail-Closed)...");
  execSync("npx tsx scripts/runComplianceTests.ts", { stdio: "inherit" });
  console.log("");

  console.log("3️⃣ Executing RallySafe NIL Escrow Clearinghouse Test Suite (6/6 Fail-Closed)...");
  execSync("npx tsx src/rallySafeClearinghouseTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("4️⃣ Executing CapGM $20.5M Integer-Cents Salary Cap Test Suite (11/11 Math Audit)...");
  execSync("npx tsx src/capGmTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("5️⃣ Executing Parental Consent & COPPA Minor Protection Suite (13/13 Fail-Closed)...");
  execSync("npx tsx src/parentalConsentTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("6️⃣ Executing Autonomous Scouting AI Scheme Fit Suite (7/7 Metric Audit)...");
  execSync("npx tsx src/autonomousScoutingTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("7️⃣ Executing Combine Laser Hardware Ingestion Suite (8/8 Metric Audit)...");
  execSync("npx tsx src/combineLaserTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("8️⃣ Executing Gemini AI School Generator & Database Suite (11/11 Schema Audit)...");
  execSync("npx tsx src/geminiSchoolGeneratorTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("9️⃣ Executing GCS V4 Signed URL & COPPA Minor Gate (10/10 Metric Audit)...");
  execSync("npx tsx src/gcsSignedUrlTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("🔟 Executing Directory Mapper Gate (live schools/coaches adapters)...");
  execSync("npx tsx src/directoryMappersTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("1️⃣1️⃣ Executing Directory Persist Fail-Closed Gate...");
  execSync("npx tsx src/directoryPersistTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("1️⃣2️⃣ Executing Telemetry Persist + JWT RBAC Gate...");
  execSync("npx tsx src/telemetryRbacTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("1️⃣3️⃣ Executing Federov Correction Kernel Toolkit Gate...");
  execSync("npx tsx scripts/federov/runFederovKernelTests.ts", { stdio: "inherit" });
  console.log("");

  console.log("1️⃣4️⃣ Executing Stripe Webhook Secret Fail-Closed Gate...");
  execSync("npx tsx src/stripeWebhookSecretTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("1️⃣5️⃣ Executing schema.sql Schools DDL Integrity Gate...");
  execSync("npx tsx src/schemaSqlIntegrityTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("1️⃣6️⃣ Executing demo mode, NIL valuation, NCAA clearance, ASP, and orphan gates...");
  execSync("npm run test:demo-mode", { stdio: "inherit" });
  execSync("npm run test:nil-valuation", { stdio: "inherit" });
  execSync("npm run test:ncaa-clearance", { stdio: "inherit" });
  const aspVitest = path.join(process.cwd(), "packages/ncaa-recruiting-auditor/node_modules/vitest");
  if (!fs.existsSync(aspVitest)) {
    execSync("npm ci --prefix packages/ncaa-recruiting-auditor", { stdio: "inherit" });
  }
  execSync("npm run test:ncaa-auditor-asp", { stdio: "inherit" });
  execSync("npm run test:ci-orphans", { stdio: "inherit" });
  console.log("");

  console.log("1️⃣7️⃣ Executing No Retired Host Pin Gate...");
  execSync("npx tsx src/noHostPinTestSuite.ts", { stdio: "inherit" });
  console.log("");

  console.log("1️⃣8️⃣ Executing SPA Express JWT and route authorization gate...");
  execSync("npm run test:spa-express-auth", { stdio: "inherit" });
  console.log("");

  console.log("⚡ ==================================================");
  console.log("🟢 ALL PRE-COMMIT STATUTORY, DIRECTORY, TELEMETRY, FEDEROV & TYPE CHECKS PASSED");
  console.log("⚡ ==================================================");
  process.exit(0);
} catch (error) {
  console.error("\n🚨 PRE-COMMIT SUITE FAILURE: One or more quality gates failed. Aborting commit.");
  process.exit(1);
}
