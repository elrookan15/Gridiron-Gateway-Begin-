/**
 * Demo honesty + client credential gate.
 * Reads source so unlabeled "live" copy and SPA test-coach secrets cannot return.
 * Run: npx tsx src/demoHonestyTestSuite.ts
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** SHA-256 of the retired coach password. The plaintext is not stored here. */
const RETIRED_SECRET_SHA256 = "25dfc862281142d4592d7d58554889a3380cccf4cf32df6fd2a21ba34a956e12";
const RETIRED_SECRET_BYTES = 13;

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function bufferContainsRetiredSecret(bytes: Buffer): boolean {
  if (bytes.length < RETIRED_SECRET_BYTES) return false;
  for (let index = 0; index <= bytes.length - RETIRED_SECRET_BYTES; index += 1) {
    if (sha256(bytes.subarray(index, index + RETIRED_SECRET_BYTES)) === RETIRED_SECRET_SHA256) {
      return true;
    }
  }
  return false;
}

function reconstructedSecret(source: string): boolean {
  const literals = [...source.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)].map((match) => match[2] ?? "");
  for (let start = 0; start < literals.length; start += 1) {
    let joined = "";
    for (let end = start; end < Math.min(literals.length, start + 6); end += 1) {
      joined += literals[end];
      if (joined.length === RETIRED_SECRET_BYTES && sha256(Buffer.from(joined, "utf8")) === RETIRED_SECRET_SHA256) {
        return true;
      }
    }
  }
  return false;
}

function walkFiles(dir: string, found: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(abs, found);
      continue;
    }
    if (entry.isFile()) found.push(abs);
  }
}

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

const auth = read("src/components/AuthManager.tsx");
check("AuthManager has no test-credential fill handler", !auth.includes("handleFillCredential"));
check("AuthManager has no Test Credentials panel", !auth.includes("Test Credentials"));
check("AuthManager does not embed coach mailbox secrets", !/password:\s*["']/.test(auth));
check("AuthManager points operators at ops test-user script", auth.includes("ops:create-test-users"));

const banner = read("src/components/DemoDataBanner.tsx");
check("Demo banner is sticky", banner.includes("sticky") && banner.includes("top-0"));

const navbar = read("src/components/Navbar.tsx");
check("Navbar ticker is demo-aware", navbar.includes("isDemoMode") && navbar.includes("Demo Recruiting Feed"));

const coaches = read("src/components/CoachesDirectory.tsx");
check("Coaches directory switches demo copy", coaches.includes("Demo College Coaches Directory"));
check("Coaches directory does not claim a dispatched message", !coaches.includes("Direct Message Dispatched"));

const schools = read("src/components/SchoolsDirectory.tsx");
check("Schools directory switches demo copy", schools.includes("Demo Program Directory"));
check(
  "hub directory does not call demo schools live",
  hubDirectoryIncludesDemoCopy(),
);

function hubDirectoryIncludesDemoCopy(): boolean {
  const hub = read("src/components/GridironGatewayDashboard.tsx");
  return hub.includes("FIXTURE DATA — demo program directory") && hub.includes("isDemoMode()");
}

const leaderboard = read("src/components/LeaderboardTop250.tsx");
check("Top 250 demo copy is not live rankings", leaderboard.includes("Demo rankings from labeled fixture"));

const portal = read("src/components/TransferPortalModule.tsx");
check("Transfer portal demo copy is not live tracking", portal.includes("Demo tracking of labeled fixture transfers"));

const fixtureBanner = read("src/components/FixtureHonestyBanner.tsx");
check("Fixture banner states mock data is not live", fixtureBanner.includes("FIXTURE DATA") && fixtureBanner.includes("not live"));

const fixtureSurfaces = [
  "src/components/CoachWorkspace.tsx",
  "src/components/CoachMessagingFeed.tsx",
  "src/components/TopWeeklyHighlights.tsx",
  "src/components/CampSearchEngine.tsx",
  "src/components/NcaaEligibilityTracker.tsx",
  "src/components/CapGMRosterSimulator.tsx",
  "src/components/AthleteProfileCard.tsx",
];

for (const file of fixtureSurfaces) {
  const source = read(file);
  check(`${file} renders FixtureHonestyBanner`, source.includes("FixtureHonestyBanner"));
}

const workspace = read("src/components/CoachWorkspace.tsx");
check("Coach workspace does not badge fixture rows as Live Scouting", !workspace.includes("Live Scouting"));

const messaging = read("src/components/CoachMessagingFeed.tsx");
check("Messaging feed does not badge fixture coaches as Verified Staff", !messaging.includes("Verified Staff"));

const highlights = read("src/components/TopWeeklyHighlights.tsx");
check("Highlights do not badge fixture reels as Verified Reel", !highlights.includes("Verified Reel"));

const camps = read("src/components/CampSearchEngine.tsx");
check("Camps do not claim a Verified Combine Record Hall", !camps.includes("Verified Combine Record Hall"));

const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
  .split("\0")
  .filter((file) => file.length > 0);
check("source dump with coach passwords is not tracked", !tracked.includes("gridiron_latest_code.txt"));

const passwordHits: string[] = [];
for (const file of tracked) {
  const abs = path.join(root, file);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
  const bytes = fs.readFileSync(abs);
  if (bufferContainsRetiredSecret(bytes) || reconstructedSecret(bytes.toString("utf8"))) {
    passwordHits.push(file);
  }
}
check(
  "tracked files do not contain the retired coach password",
  passwordHits.length === 0,
  passwordHits.join(", "),
);

const distRoot = path.join(root, "dist");
const distFiles: string[] = [];
walkFiles(distRoot, distFiles);
if (process.env.HONESTY_REQUIRE_DIST === "1") {
  check("built dist is present for the secret scan", distFiles.length > 0);
}
const distHits = distFiles.filter((abs) => {
  const bytes = fs.readFileSync(abs);
  return bufferContainsRetiredSecret(bytes) || reconstructedSecret(bytes.toString("utf8"));
});
check(
  "built dist does not contain the retired coach password",
  distHits.length === 0,
  distHits.map((abs) => path.relative(root, abs)).join(", "),
);

const mountedFixtureSurfaces = [
  "src/components/AthleteDossier.tsx",
  "src/components/AthleteProfileCard.tsx",
  "src/components/AutonomousScoutingAgent.tsx",
  "src/components/AiFilmTaggingStudio.tsx",
  "src/components/AiGameplanGeneratorModule.tsx",
  "src/components/BioScanTelemetryModule.tsx",
  "src/components/CampSearchEngine.tsx",
  "src/components/CapGMRosterSimulator.tsx",
  "src/components/CoachMessagingFeed.tsx",
  "src/components/CoachPipelineBoard.tsx",
  "src/components/CoachWorkspace.tsx",
  "src/components/CognitiveSchemeMatcher.tsx",
  "src/components/CombineLaserApiModule.tsx",
  "src/components/ComplianceDashboard.tsx",
  "src/components/EndorsementSection.tsx",
  "src/components/GridironGatewayDashboard.tsx",
  "src/components/NcaaEligibilityTracker.tsx",
  "src/components/OnboardingWizard.tsx",
  "src/components/RecruitComparisonModal.tsx",
  "src/components/SocialMediaShowcase.tsx",
  "src/components/SourceControlPanel.tsx",
  "src/components/UnifiedRecruitingTimeline.tsx",
  "src/components/TopWeeklyHighlights.tsx",
  "src/components/AthleteProfileModal.tsx",
  "src/components/MultiTenantRoleSelector.tsx",
  "src/components/RoundBlockTradeEscrowModule.tsx",
];

for (const file of mountedFixtureSurfaces) {
  const source = read(file);
  check(`${file} labels fixture data`, source.includes("FixtureHonestyBanner") || source.includes("FIXTURE DATA"));
}

const dossier = read("src/components/AthleteDossier.tsx");
check("standalone dossier does not export as Verified Recruiting Dossier", !dossier.includes("Verified Recruiting Dossier"));
check("standalone copy package is fixture-labeled", dossier.includes("FIXTURE SCOUT PACKAGE"));
check("standalone dossier print footer is fixture-labeled", dossier.includes("FIXTURE DATA") && !dossier.includes("Verified Student-Athlete Scouting Dossier"));

const hub = read("src/components/GridironGatewayDashboard.tsx");
check("hub dossier action bar is fixture-labeled", hub.includes("Fixture Scout Dossier") && !hub.includes("Verified Scout Dossier") && !hub.includes("Verified Combine Metrics") && !hub.includes("Verified Athlete Dossier"));
check("hub copy package is fixture-labeled", hub.includes("FIXTURE SCOUT PACKAGE") && !hub.includes("GRIDIRON GATEWAY VERIFIED SCOUT DOSSIER"));
check("hub offer badges render as fixture offers", hub.includes('"Fixture Written"') && !hub.includes("{offer.offerType} Offer"));

const profileCard = read("src/components/AthleteProfileCard.tsx");
check("profile print header is fixture-labeled", profileCard.includes("FIXTURE RECRUIT DOSSIER") && !profileCard.includes("OFFICIAL NCAA RECRUIT DOSSIER"));
check("profile print footer is fixture-labeled", profileCard.includes("FIXTURE RECRUIT REPORT") && !profileCard.includes("VERIFIED RECRUIT REPORT"));
check("profile film copy is fixture-labeled", !profileCard.includes("Official game film verified") && !profileCard.includes("Open Official Hudl Player"));

const profileModal = read("src/components/AthleteProfileModal.tsx");
check(
  "athlete profile modal labels fixture media and offers",
  profileModal.includes("FixtureHonestyBanner") &&
    !profileModal.includes("Verified Media") &&
    !profileModal.includes("Official") &&
    !profileModal.includes("No verified offers"),
);

const roleSelector = read("src/components/MultiTenantRoleSelector.tsx");
check(
  "role selector does not badge fixture personas as verified",
  roleSelector.includes("FixtureHonestyBanner") && !roleSelector.includes("Verified Recruiter Dossier"),
);

const roundBlock = read("src/components/RoundBlockTradeEscrowModule.tsx");
check("RoundBlock fixture escrow is labeled", roundBlock.includes("FixtureHonestyBanner"));

const social = read("src/components/SocialMediaShowcase.tsx");
check("social hub does not badge posts as Verified Scout Visible", !social.includes("Verified Scout Visible"));
const endorsements = read("src/components/EndorsementSection.tsx");
check(
  "endorsements are not self-verified",
  !endorsements.includes("Verified Scout Evaluations") &&
    !endorsements.includes("Official character") &&
    !endorsements.includes("} Verified") &&
    !endorsements.includes("Verified Scout / Coach") &&
    !endorsements.includes("Add Verified Coach Endorsement") &&
    !endorsements.includes("Endorsement Verified & Saved") &&
    !endorsements.includes("verified: true"),
);
check("profile milestones are not labeled Verified", !profileCard.includes("Milestones Verified") && !profileCard.includes("Verified game film"));
const timeline = read("src/components/UnifiedRecruitingTimeline.tsx");
check("activity feed is fixture-labeled", timeline.includes("Fixture events") && !timeline.includes("5 Verified Events"));

if (failures > 0) {
  console.error(`demo honesty suite failed: ${failures}`);
  process.exit(1);
}

console.log("demo honesty suite passed");
