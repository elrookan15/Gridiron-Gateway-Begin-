/**
 * Demo honesty + client credential gate.
 * Reads source so unlabeled "live" copy and SPA test-coach secrets cannot return.
 * Run: npx tsx src/demoHonestyTestSuite.ts
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The retired coach password is not stored here, and neither is a digest of it.
 * A digest plus a known length is an offline cracking oracle while hosted
 * rotation is unverified. Byte detection runs only when an operator supplies
 * the secret in HONESTY_RETIRED_SECRET, which must never be committed.
 */
function operatorRetiredSecret(): string | null {
  const raw = process.env.HONESTY_RETIRED_SECRET;
  if (typeof raw !== "string" || raw.length === 0) return null;
  return raw;
}

function decodeEscapes(source: string): string {
  return source
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)));
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function stringLiterals(source: string): string[] {
  return [...source.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)].map((match) => decodeEscapes(match[2] ?? ""));
}

function joinedLiterals(literals: string[]): string {
  return literals.join("");
}

function commentBodies(source: string): string[] {
  const bodies: string[] = [];
  for (const match of source.matchAll(/\/\*([\s\S]*?)\*\//g)) {
    bodies.push(decodeEscapes(match[1] ?? "").trim());
  }
  for (const match of source.matchAll(/(^|[^:])\/\/(.*)$/gm)) {
    bodies.push(decodeEscapes(match[2] ?? "").trim());
  }
  return bodies;
}

function hexStrings(source: string): string[] {
  const decoded: string[] = [];
  for (const match of source.matchAll(/(?:0x)?([0-9a-fA-F]{8,})/g)) {
    const hex = match[1] ?? "";
    if (hex.length % 2 !== 0) continue;
    const text = Buffer.from(hex, "hex").toString("utf8");
    if (text.length > 0 && !text.includes("\uFFFD")) decoded.push(text);
  }
  return decoded;
}

function charCodeStrings(source: string): string[] {
  const decoded: string[] = [];
  const fromCharCode = [...source.matchAll(/String\.fromCharCode\(([^)]*)\)/g)];
  for (const match of fromCharCode) {
    const codes = (match[1] ?? "")
      .split(",")
      .map((part) => Number.parseInt(part.trim(), 10))
      .filter((code) => Number.isInteger(code) && code >= 0 && code <= 0x10ffff);
    if (codes.length > 0) decoded.push(String.fromCharCode(...codes));
  }
  const arrays = [...source.matchAll(/\[((?:\s*\d+\s*,){3,}\s*\d+\s*)\]/g)];
  for (const match of arrays) {
    const codes = (match[1] ?? "")
      .split(",")
      .map((part) => Number.parseInt(part.trim(), 10))
      .filter((code) => Number.isInteger(code) && code >= 0 && code <= 0x10ffff);
    if (codes.length >= 4) decoded.push(String.fromCharCode(...codes));
  }
  return decoded;
}

function base64Strings(source: string): string[] {
  const decoded: string[] = [];
  const patterns: Array<{ re: RegExp; encoding: BufferEncoding }> = [
    { re: /[A-Za-z0-9+/]{8,}={0,2}/g, encoding: "base64" },
    { re: /[A-Za-z0-9_-]{8,}={0,2}/g, encoding: "base64url" },
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern.re)) {
      try {
        const text = Buffer.from(match[0], pattern.encoding).toString("utf8");
        if (text.length > 0 && !text.includes("\uFFFD")) decoded.push(text);
      } catch {
        // Ignore tokens that are not valid base64 or base64url.
      }
    }
  }
  return decoded;
}

function secretHaystack(bytes: Buffer): string {
  const raw = bytes.toString("utf8");
  const comments = commentBodies(raw);
  const withoutComments = decodeEscapes(stripComments(raw));
  const withComments = decodeEscapes(raw);
  const literals = stringLiterals(withoutComments);
  const commentJoin = comments.join("");
  return [
    raw,
    withoutComments,
    withComments,
    withoutComments.split("").reverse().join(""),
    joinedLiterals(literals),
    commentJoin,
    comments.join("\n"),
    `${joinedLiterals(literals)}${commentJoin}`,
    ...comments,
    ...charCodeStrings(withoutComments),
    ...charCodeStrings(withComments),
    ...base64Strings(raw),
    ...base64Strings(withoutComments),
    ...base64Strings(commentJoin),
    ...hexStrings(raw),
    ...hexStrings(withoutComments),
    ...hexStrings(commentJoin),
  ].join("\n");
}

function bufferContainsOperatorSecret(bytes: Buffer, secret: string): boolean {
  const haystack = secretHaystack(bytes);
  if (haystack.includes(secret)) return true;
  const reversed = secret.split("").reverse().join("");
  if (haystack.includes(reversed)) return true;
  const encoded = Buffer.from(secret, "utf8").toString("base64");
  if (bytes.toString("utf8").includes(encoded)) return true;
  const codes = [...secret].map((char) => char.charCodeAt(0)).join(",");
  return haystack.includes(codes);
}

function exportBlock(source: string, exportName: string, nextExport: string): string {
  const start = source.indexOf(`export const ${exportName}`);
  const end = source.indexOf(`export const ${nextExport}`);
  if (start < 0 || end < 0 || end <= start) return "";
  return source.slice(start, end);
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

const suiteSource = read("src/demoHonestyTestSuite.ts");
const cryptoModule = ["node", "crypto"].join(":");
const hashCall = ["create", "Hash"].join("") + "(";
const digestConst = ["const", "RETIRED", "SECRET"].join("_");
check(
  "honesty suite does not store a crackable retired-secret digest",
  !suiteSource.includes(`from "${cryptoModule}"`) &&
    !suiteSource.includes(hashCall) &&
    !suiteSource.includes(digestConst) &&
    !/=\s*"[0-9a-f]{64}"/.test(suiteSource),
);

const operatorSecret = operatorRetiredSecret();
const requireSecretScan = process.env.HONESTY_REQUIRE_SECRET_SCAN === "1";
const requireDist = process.env.HONESTY_REQUIRE_DIST === "1";
console.log(
  "Secret scan limit: does not execute source, does not decrypt ciphertext, and does not follow network fetches. It does scan raw bytes, joined literals with no fragment cap, comment bodies, hex, base64, and base64url.",
);
if (requireSecretScan || requireDist) {
  check("operator retired secret is supplied for the byte scan", operatorSecret !== null);
}

if (!operatorSecret) {
  console.log("[SKIP] tracked secret scan did not run: HONESTY_RETIRED_SECRET unset");
  console.log("[SKIP] dist secret scan did not run: HONESTY_RETIRED_SECRET unset");
} else {
  const passwordHits: string[] = [];
  for (const file of tracked) {
    const abs = path.join(root, file);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    if (bufferContainsOperatorSecret(fs.readFileSync(abs), operatorSecret)) {
      passwordHits.push(file);
    }
  }
  const extra = process.env.HONESTY_SCAN_EXTRA;
  if (extra && fs.existsSync(extra) && fs.statSync(extra).isFile()) {
    if (bufferContainsOperatorSecret(fs.readFileSync(extra), operatorSecret)) {
      passwordHits.push(path.basename(extra));
    }
  }
  check(
    "tracked files do not contain the operator-supplied retired coach password",
    passwordHits.length === 0,
    passwordHits.join(", "),
  );

  const distRoot = path.join(root, "dist");
  const distFiles: string[] = [];
  walkFiles(distRoot, distFiles);
  if (requireDist) {
    check("built dist is present for the secret scan", distFiles.length > 0);
  }
  if (distFiles.length === 0) {
    console.log("[SKIP] dist secret scan did not run: dist is absent");
    if (requireDist) {
      check("built dist was scanned for the retired coach password", false, "dist absent");
    }
  } else {
    const distHits = distFiles.filter((abs) =>
      bufferContainsOperatorSecret(fs.readFileSync(abs), operatorSecret),
    );
    check(
      "built dist does not contain the retired coach password",
      distHits.length === 0,
      distHits.map((abs) => path.relative(root, abs)).join(", "),
    );
  }
}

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
const schoolsApi = read("src/services/schoolsApi.ts");
check(
  "athlete profile modal labels fixture data from row provenance",
  profileModal.includes('profile?.provenance === "fixture"') &&
    !profileModal.includes("isDemoMode") &&
    profileModal.includes('fixtureView ? <FixtureHonestyBanner surface="athlete profile modal" /> : null') &&
    profileModal.includes('fixtureView ? "Fixture Media" : "Athlete Media"') &&
    profileModal.includes('fixtureView ? "No fixture offers reported yet." : "No offers reported yet."') &&
    profileModal.includes('fixtureView ? "Fixture offer" : "Official"') &&
    !profileModal.includes("Verified Media") &&
    !profileModal.includes("Syncing verified profile") &&
    !profileModal.includes("No verified offers"),
);
check(
  "athlete profile fetch marks Supabase rows as supabase provenance",
  schoolsApi.includes('provenance: "supabase"') && schoolsApi.includes('.from("athlete_profiles")'),
);

const roleSelector = read("src/components/MultiTenantRoleSelector.tsx");
check(
  "role selector does not badge fixture personas as verified",
  roleSelector.includes("FixtureHonestyBanner") && !roleSelector.includes("Verified Recruiter Dossier"),
);

const roundBlock = read("src/components/RoundBlockTradeEscrowModule.tsx");
check(
  "RoundBlock fixture escrow labels local toasts and does not claim an on-chain signature",
  roundBlock.includes("FixtureHonestyBanner") &&
    roundBlock.includes("Fixture simulation:") &&
    !roundBlock.includes("accept_trade signed on-chain") &&
    !roundBlock.includes("via CPI") &&
    !roundBlock.includes("Instruction Executed"),
);

const social = read("src/components/SocialMediaShowcase.tsx");
check("social hub does not badge posts as Verified Scout Visible", !social.includes("Verified Scout Visible"));
check(
  "social showcase does not self-verify new posts",
  !social.includes("verified: true") && social.includes("post.verified ?"),
);
const mockData = read("src/data/mockData.ts");
const seedSocial = exportBlock(mockData, "MOCK_SOCIAL_POSTS", "INITIAL_COACH_ENDORSEMENTS");
const seedEndorsements = exportBlock(mockData, "INITIAL_COACH_ENDORSEMENTS", "INITIAL_TOP_HIGHLIGHTS");
check(
  "seed social posts are not marked verified",
  seedSocial.length > 0 && !seedSocial.includes("verified: true"),
);
check(
  "seed endorsements are not marked verified",
  seedEndorsements.length > 0 && !seedEndorsements.includes("verified: true"),
);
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
