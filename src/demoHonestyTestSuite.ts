/**
 * Demo honesty + client credential gate.
 * Reads source so unlabeled "live" copy and SPA test-coach secrets cannot return.
 * Run: npx tsx src/demoHonestyTestSuite.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

if (failures > 0) {
  console.error(`demo honesty suite failed: ${failures}`);
  process.exit(1);
}

console.log("demo honesty suite passed");
