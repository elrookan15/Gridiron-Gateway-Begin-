/**
 * Behavioral Express checks. Starts the app in-process and calls routes.
 * Run: tsx src/spaExpressBehaviorTestSuite.ts
 */
process.env.GRIDIRON_NO_LISTEN = "1";
process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_ANON_KEY = "anon-test-key";
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

import http from "node:http";
import { setAccessTokenVerifierForTests } from "./serverSecurity";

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
  const { app } = await import("../server");
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    check("behavior server bound a port", false);
    process.exit(1);
  }
  const base = `http://127.0.0.1:${address.port}`;

  setAccessTokenVerifierForTests(async (token) => {
    if (token === "coach-a") {
      return { ok: true, userId: "coach-user-a", gatewayRole: "HEAD_COACH_GM", schoolId: "cfbd-1" };
    }
    if (token === "officer-a") {
      return { ok: true, userId: "officer-a", gatewayRole: "COMPLIANCE_OFFICER", schoolId: "cfbd-1" };
    }
    return { ok: false, reason: "invalid" };
  });

  const foreignCsv = [
    "schoolName,tier,headCoachName,coachEmail,coachPhone",
    "Other College,juco,Pat Other,attacker@example.invalid,555-0100",
  ].join("\n");
  const foreign = await fetch(`${base}/api/v1/admin/import-schools-csv`, {
    method: "POST",
    headers: { authorization: "Bearer coach-a", "content-type": "application/json" },
    body: JSON.stringify({ csvText: foreignCsv }),
  });
  const foreignBody = (await foreign.json()) as { error?: string };
  check("foreign CSV rows are rejected", foreign.status === 403 && foreignBody.error === "TENANT_MISMATCH", `${foreign.status} ${foreignBody.error ?? ""}`);

  const snapshot = await fetch(`${base}/api/v1/admin/directory-snapshot`, {
    headers: { authorization: "Bearer coach-a" },
  });
  const snapshotBody = (await snapshot.json()) as { coaches?: { email?: string | null }[]; programs?: unknown[] };
  check(
    "rejected CSV does not publish an invented coach",
    snapshot.status === 200 && (snapshotBody.coaches ?? []).length === 0 && (snapshotBody.programs ?? []).length === 0,
    JSON.stringify(snapshotBody),
  );

  const created = await fetch(`${base}/api/v1/rallysafe/campaigns`, {
    method: "POST",
    headers: { authorization: "Bearer officer-a", "content-type": "application/json" },
    body: JSON.stringify({ sponsorId: "spn-1", athleteId: "athlete-1", amountUsd: 250000 }),
  });
  const createdBody = (await created.json()) as { error?: string };
  check("escrow create fails when persistence is unavailable", created.status === 503 && createdBody.error === "ESCROW_NOT_PERSISTED", `${created.status}`);

  const released = await fetch(`${base}/api/v1/rallysafe/campaigns/esc-cleared/release`, {
    method: "POST",
    headers: { authorization: "Bearer officer-a", "content-type": "application/json" },
    body: JSON.stringify({
      milestoneId: "esc-cleared-pending",
      verificationProofUrl: "https://example.invalid/proof",
      complianceOfficerId: "officer-a",
    }),
  });
  const releasedBody = (await released.json()) as { status?: string; error?: string };
  check(
    "escrow release does not synthesize RELEASED without persistence",
    released.status !== 200 && releasedBody.status !== "RELEASED",
    `${released.status} ${releasedBody.error ?? releasedBody.status ?? ""}`,
  );

  const webhook = await fetch(`${base}/api/v1/rallysafe/webhooks/stripe`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: "evt_replay_1",
      type: "payment_intent.succeeded",
      data: { object: { metadata: { campaignId: "esc-cleared" } } },
    }),
  });
  check("webhook without persistence does not return a funded success", webhook.status === 503 || webhook.status === 401 || webhook.status === 400, `${webhook.status}`);

  const clearance = await fetch(`${base}/api/v1/compliance/messaging-clearance`, {
    method: "POST",
    headers: { authorization: "Bearer coach-a", "content-type": "application/json" },
    body: JSON.stringify({
      coachId: "someone-else",
      athleteId: "athlete-1",
      actionType: "DIRECT_MESSAGE",
      messagePayload: "hello",
    }),
  });
  check("coach clearance cannot attribute another coach id", clearance.status === 403, `${clearance.status}`);

  server.close();
  setAccessTokenVerifierForTests(null);
  if (failures > 0) {
    console.error(`spa express behavior suite failed: ${failures}`);
    process.exit(1);
  }
  console.log("spa express behavior suite passed");
}

void main();
