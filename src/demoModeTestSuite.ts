/**
 * Demo-mode gate — labeled fixtures serve every wired tab with zero secrets,
 * and demo data can never masquerade as real recruiting data.
 * Run: VITE_DEMO_MODE=true npx tsx src/demoModeTestSuite.ts
 * (package script `test:demo-mode` sets the flag.)
 */
import assert from "node:assert/strict";
import { DEMO_SCHOOL_ID, isDemoMode } from "./lib/demoMode";
import {
  DEMO_ATHLETES,
  DEMO_COACHES,
  DEMO_COMPLIANCE_LOGS,
  DEMO_PIPELINE_OFFERS,
  DEMO_SCHOOLS,
  DEMO_TRANSFERS,
} from "./data/demoFixtures";
import {
  fetchAthleteProfiles,
  fetchCoaches,
  fetchLeaderboardRecruits,
  fetchSchools,
  getPipelineOffers,
} from "./services/schoolsApi";
import { getTransferPortalAthletes } from "./services/transferPortalApi";
import { submitParentalConsent } from "./services/parentalConsentApi";

let failures = 0;

async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`[FAIL] ${name}`);
    console.error(err);
  }
}

async function main(): Promise<void> {
  await check("demo flag is on for this suite", () => {
    assert.equal(isDemoMode(), true, "run with VITE_DEMO_MODE=true");
  });

  await check("every fixture record is labeled demo", () => {
    for (const s of DEMO_SCHOOLS) {
      assert.ok(s.schoolId.startsWith("demo-"), s.schoolId);
      assert.ok(s.institutionName.includes("(Demo)"), s.institutionName);
    }
    for (const c of DEMO_COACHES) {
      assert.ok(c.coachId.startsWith("demo-"), c.coachId);
      assert.equal(c.email, null, "demo coach contacts must stay null");
      assert.equal(c.officePhone, null, "demo coach contacts must stay null");
    }
    for (const a of DEMO_ATHLETES) assert.ok(a.athleteId.startsWith("demo-"));
    for (const t of DEMO_TRANSFERS) assert.ok(t.id.startsWith("demo-"));
    for (const o of DEMO_PIPELINE_OFFERS) assert.ok(o.id.startsWith("demo-"));
    for (const l of DEMO_COMPLIANCE_LOGS) {
      assert.ok(l.notes.includes("DEMO DATA"), l.notes);
    }
  });

  await check("schools/coaches/athletes serve fixtures without Supabase", async () => {
    assert.equal((await fetchSchools()).length, DEMO_SCHOOLS.length);
    assert.equal((await fetchSchools({ tier: "JUCO" })).length, 1);
    assert.equal((await fetchCoaches()).length, DEMO_COACHES.length);
    assert.equal(
      (await fetchCoaches({ schoolId: DEMO_SCHOOL_ID })).length,
      3,
    );
    assert.equal((await fetchAthleteProfiles()).length, DEMO_ATHLETES.length);
  });

  await check("leaderboard ranks demo athletes", async () => {
    const board = await fetchLeaderboardRecruits({ limit: 250 });
    assert.equal(board.length, DEMO_ATHLETES.length);
    assert.equal(board[0].rank, 1);
    assert.ok(board.every((r) => r.id.startsWith("demo-")));
  });

  await check("transfer portal + pipeline serve fixtures", async () => {
    assert.equal((await getTransferPortalAthletes()).length, DEMO_TRANSFERS.length);
    const offers = await getPipelineOffers(DEMO_SCHOOL_ID);
    assert.equal(offers.length, DEMO_PIPELINE_OFFERS.length);
    const stages = new Set(offers.map((o) => o.stage));
    assert.deepEqual(
      [...stages].sort(),
      ["Committed", "Evaluating", "Offered", "Official Visit"],
    );
    assert.equal((await getPipelineOffers("demo-fbs-texas")).length, 0);
  });

  await check("demo consent validates but records nothing", async () => {
    const record = await submitParentalConsent({
      athleteId: "demo-athlete-1",
      parentName: "Demo Guardian",
      parentEmail: "demo-guardian@example.invalid",
      relationship: "LEGAL_GUARDIAN",
      coppaConsent: true,
      messagingConsent: true,
      biometricConsent: true,
      digitalSignature: "Demo Guardian",
    });
    assert.equal(record.consentId, "demo-consent-not-recorded");
  });

  if (failures > 0) {
    console.error(`demoModeTestSuite: ${failures} failure(s)`);
    process.exitCode = 1;
  } else {
    console.log("demoModeTestSuite: all checks passed");
  }
}

void main();
