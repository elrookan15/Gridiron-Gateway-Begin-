/**
 * Behavioral Express checks. Starts the app in-process and calls routes.
 * Run: tsx src/spaExpressBehaviorTestSuite.ts
 */
process.env.GRIDIRON_NO_LISTEN = "1";
process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_ANON_KEY = "anon-test-key";
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setAccessTokenVerifierForTests } from "./serverSecurity";
import { STRIPE_DEMO_WEBHOOK_SECRET } from "./lib/stripeWebhookSecret";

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

  const artifactPath = path.join(process.cwd(), "data", "ingestion", "output", "schools_csv_import.json");
  if (fs.existsSync(artifactPath)) fs.unlinkSync(artifactPath);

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
  check(
    "CSV import stays closed when trusted locks cannot be read",
    foreign.status === 503 && foreignBody.error === "TRUSTED_LOCK_UNAVAILABLE",
    `${foreign.status} ${foreignBody.error ?? ""}`,
  );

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

  const webhookPayload = {
    id: "evt_replay_1",
    type: "payment_intent.succeeded",
    data: { object: { metadata: { campaignId: "esc-cleared" } } },
  };
  const webhookBody = JSON.stringify(webhookPayload);
  const webhookTimestamp = Math.floor(Date.now() / 1000).toString();
  const webhookSignature = `t=${webhookTimestamp},v1=${crypto.createHmac("sha256", STRIPE_DEMO_WEBHOOK_SECRET).update(`${webhookTimestamp}.${webhookBody}`).digest("hex")}`;
  const webhook = await fetch(`${base}/api/v1/rallysafe/webhooks/stripe`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": webhookSignature },
    body: webhookBody,
  });
  const webhookRetry = await fetch(`${base}/api/v1/rallysafe/webhooks/stripe`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": webhookSignature },
    body: webhookBody,
  });
  const webhookRetryBody = (await webhookRetry.json()) as { outcome?: string };
  check(
    "webhook without persistence stays retryable and does not ignore the Stripe retry",
    webhook.status === 503 && webhookRetry.status === 503 && webhookRetryBody.outcome !== "REPLAY_IGNORED",
    `${webhook.status} retry=${webhookRetry.status} ${webhookRetryBody.outcome ?? ""}`,
  );

  const rejectedArtifact = fs.existsSync(artifactPath) ? fs.readFileSync(artifactPath, "utf8") : "";
  check(
    "rejected CSV does not write coach email or phone to disk",
    !rejectedArtifact.includes("attacker@example.invalid") && !rejectedArtifact.includes("555-0100"),
    rejectedArtifact.slice(0, 180),
  );

  const audit = await fetch(`${base}/api/v1/rallysafe/escrow/audit-log`, {
    headers: { authorization: "Bearer officer-a" },
  });
  const auditBody = (await audit.json()) as { source?: string; campaigns?: unknown[] };
  check(
    "escrow audit endpoint does not serve the in-memory campaign list",
    audit.status === 503 && auditBody.source !== "memory" && !auditBody.campaigns,
    `${audit.status} ${JSON.stringify(auditBody)}`,
  );

  const laser = await fetch(`${base}/api/v1/combines/laser-readings`, {
    method: "POST",
    headers: { authorization: "Bearer coach-a", "content-type": "application/json" },
    body: JSON.stringify({
      athleteName: "Caller Athlete",
      athleteId: "athlete-1",
      laserFortyTime: 4.4,
      badge: "⚡ Laser Verified",
    }),
  });
  const laserBody = (await laser.json()) as { badge?: string };
  check(
    "caller laser post cannot mint a verified badge without persistence",
    laser.status !== 201 && laserBody.badge !== "⚡ Laser Verified",
    `${laser.status} ${laserBody.badge ?? ""}`,
  );

  const officerClaim = await fetch(`${base}/api/v1/compliance/parent-consent`, {
    method: "POST",
    headers: { authorization: "Bearer officer-a", "content-type": "application/json" },
    body: JSON.stringify({
      athleteId: "athlete-unbound",
      parentName: "Pat Parent",
      parentEmail: "parent@example.invalid",
      nilEscrowDisclosureAcknowledged: true,
      athleteAge: 16,
    }),
  });
  const officerClaimBody = (await officerClaim.json()) as { error?: string };
  check(
    "officer cannot claim an unbound athlete school",
    officerClaim.status === 403 && officerClaimBody.error === "ATHLETE_UNBOUND",
    `${officerClaim.status} ${officerClaimBody.error ?? ""}`,
  );

  const unboundMessage = await fetch(`${base}/api/messages/send`, {
    method: "POST",
    headers: { authorization: "Bearer coach-a", "content-type": "application/json" },
    body: JSON.stringify({
      coach_id: "coach-user-a",
      recruit_id: "fixture-recruit",
      contact_method: "electronic",
      message_text: "hello",
    }),
  });
  check("message send rejects a recipient that is not a bound athlete", unboundMessage.status === 403, `${unboundMessage.status}`);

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
