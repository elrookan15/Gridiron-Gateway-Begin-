/**
 * SPA-to-Express auth gate.
 * Run: npx tsx src/spaExpressAuthTestSuite.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextFunction, Request, Response } from "express";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`[PASS] ${name}`);
    return;
  }
  failures += 1;
  console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
}

async function main(): Promise<void> {
  const security = read("src/serverSecurity.ts");
  check("requireApiAuth verifies a Supabase user JWT", security.includes("verifySupabaseAccessToken"));
  check("SPA callers do not read API_ACCESS_TOKEN", !read("src/services/complianceGateApi.ts").includes("API_ACCESS_TOKEN"));
  check("compliance gate sends the user session token", read("src/services/complianceGateApi.ts").includes("spaApiAuthHeaders"));
  check("CSV import sends the user session token", read("src/components/SchoolsCsvImporter.tsx").includes("spaApiAuthHeaders"));
  check("laser SPA no longer posts the device webhook", !read("src/components/CombineLaserApiModule.tsx").includes("/api/v1/combines/webhooks/laser"));
  check("laser SPA posts the JWT reading route", read("src/components/CombineLaserApiModule.tsx").includes("/api/v1/combines/laser-readings"));
  check(
    "laser SPA renders the server badge",
    read("src/components/CombineLaserApiModule.tsx").includes("data.badge") &&
      !read("src/components/CombineLaserApiModule.tsx").includes("Laser Verified Hardware Ingress") &&
      !read("src/components/CombineLaserApiModule.tsx").includes("⚡ Laser Verified —"),
  );
  check("BioScan client does not send the shared API token", !read("src/components/BioScanTelemetryModule.tsx").includes("API_ACCESS_TOKEN"));
  check("BioScan client opens the socket with the user JWT", read("src/components/BioScanTelemetryModule.tsx").includes("access_token"));
  check("server BioScan upgrade verifies the user JWT", read("server.ts").includes("verifySupabaseAccessToken"));
  const serverSource = read("server.ts");
  check("message send ignores body parental consent", !serverSource.includes("has_parental_consent === true"));
  check("clearance ignores body evalDate", !serverSource.includes("body.evalDate"));
  check("telemetry broadcast is recipient-scoped", serverSource.includes("telemetryRecipientAllowed"));
  check("escrow persist writes school_id", read("src/lib/escrowPersist.ts").includes("school_id: c.schoolId"));
  const helper = read("src/lib/spaApiAuth.ts");
  check(
    "client bundle helper never reads a shared API secret",
    !helper.includes("process.env") && !helper.includes("import.meta.env"),
  );

  const { requireApiAuth, setAccessTokenVerifierForTests } = await import("./serverSecurity");

  const previousNodeEnv = process.env.NODE_ENV;
  const previousToken = process.env.API_ACCESS_TOKEN;
  const previousUrl = process.env.SUPABASE_URL;
  const previousAnon = process.env.SUPABASE_ANON_KEY;

  process.env.NODE_ENV = "production";
  delete process.env.API_ACCESS_TOKEN;
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_ANON_KEY = "anon-test-key";

  setAccessTokenVerifierForTests(async (token: string) => {
    if (token === "valid-user-jwt") {
      return { ok: true, userId: "user-1", gatewayRole: "HEAD_COACH_GM", schoolId: "cfbd-1" };
    }
    return { ok: false, reason: "invalid" };
  });

  async function invoke(authorization?: string): Promise<{ status: number; nextCalled: boolean }> {
    let status = 200;
    let nextCalled = false;
    const req = { headers: authorization ? { authorization } : {} } as Request;
    const res = {
      status(code: number) {
        status = code;
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Response;
    const next: NextFunction = () => {
      nextCalled = true;
    };
    await requireApiAuth(req, res, next);
    return { status, nextCalled };
  }

  const missing = await invoke();
  check("production rejects a missing Bearer token", missing.status === 401 && !missing.nextCalled);

  const invalid = await invoke("Bearer not-a-user");
  check("production rejects an invalid user JWT", invalid.status === 401 && !invalid.nextCalled);

  const valid = await invoke("Bearer valid-user-jwt");
  check("production accepts a verified user JWT", valid.nextCalled && valid.status === 200);

  setAccessTokenVerifierForTests(null);
  process.env.NODE_ENV = previousNodeEnv;
  if (previousToken === undefined) delete process.env.API_ACCESS_TOKEN;
  else process.env.API_ACCESS_TOKEN = previousToken;
  if (previousUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = previousUrl;
  if (previousAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
  else process.env.SUPABASE_ANON_KEY = previousAnon;

  if (failures > 0) {
    console.error(`spa express auth suite failed: ${failures}`);
    process.exit(1);
  }
  console.log("spa express auth suite passed");
}

void main();
