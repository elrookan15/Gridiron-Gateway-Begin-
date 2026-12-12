/**
 * DEMO DATA — fictional sample records for VITE_DEMO_MODE only.
 *
 * Every record is labeled (ids prefixed `demo-`, names carry "(Demo)").
 * Coach emails/phones are null on purpose: never invent contacts.
 * Mirrors supabase/seed.sql so demo mode and a seeded database agree.
 */
import type {
  ComplianceAuditLog,
  DatabaseAthleteProfile,
  DatabaseSchool,
  PipelineOffer,
  TransferPortalAthlete,
} from "../types";
import type { DirectoryCoachJoined } from "../lib/directoryMappers";
import { DEMO_SCHOOL_ID } from "../lib/demoMode";

const SYNCED = "2026-01-01T00:00:00.000Z";

export const DEMO_SCHOOLS: DatabaseSchool[] = [
  { schoolId: DEMO_SCHOOL_ID, institutionName: "Alabama (Demo)", mascot: "Crimson Tide", abbreviation: "ALA", tier: "FBS_POWER_4", conference: "SEC (Demo)", city: "Tuscaloosa", state: "AL", primaryColor: "#9E1B32", secondaryColor: "#FFFFFF", stadiumCapacity: 100077, lastSyncedAt: SYNCED },
  { schoolId: "demo-fbs-texas", institutionName: "Texas (Demo)", mascot: "Longhorns", abbreviation: "TEX", tier: "FBS_POWER_4", conference: "SEC (Demo)", city: "Austin", state: "TX", primaryColor: "#BF5700", secondaryColor: "#FFFFFF", stadiumCapacity: 100119, lastSyncedAt: SYNCED },
  { schoolId: "demo-fbs-georgia", institutionName: "Georgia (Demo)", mascot: "Bulldogs", abbreviation: "UGA", tier: "FBS_POWER_4", conference: "SEC (Demo)", city: "Athens", state: "GA", primaryColor: "#BA0C2F", secondaryColor: "#000000", stadiumCapacity: 92746, lastSyncedAt: SYNCED },
  { schoolId: "demo-fbs-ohio-state", institutionName: "Ohio State (Demo)", mascot: "Buckeyes", abbreviation: "OSU", tier: "FBS_POWER_4", conference: "Big Ten (Demo)", city: "Columbus", state: "OH", primaryColor: "#BB0000", secondaryColor: "#666666", stadiumCapacity: 102780, lastSyncedAt: SYNCED },
  { schoolId: "demo-g5-boise-state", institutionName: "Boise State (Demo)", mascot: "Broncos", abbreviation: "BSU", tier: "FBS_GROUP_OF_5", conference: "Mountain West (Demo)", city: "Boise", state: "ID", primaryColor: "#0033A0", secondaryColor: "#D64309", stadiumCapacity: 36387, lastSyncedAt: SYNCED },
  { schoolId: "demo-fcs-north-dakota-state", institutionName: "North Dakota State (Demo)", mascot: "Bison", abbreviation: "NDSU", tier: "FCS", conference: "MVFC (Demo)", city: "Fargo", state: "ND", primaryColor: "#0A5640", secondaryColor: "#FFC72C", stadiumCapacity: 18700, lastSyncedAt: SYNCED },
  { schoolId: "demo-d2-valdosta-state", institutionName: "Valdosta State (Demo)", mascot: "Blazers", abbreviation: "VSU", tier: "D2", conference: "GSC (Demo)", city: "Valdosta", state: "GA", primaryColor: "#BA0C2F", secondaryColor: "#000000", stadiumCapacity: 11000, lastSyncedAt: SYNCED },
  { schoolId: "demo-juco-hutchinson", institutionName: "Hutchinson CC (Demo)", mascot: "Blue Dragons", abbreviation: "HCC", tier: "JUCO", conference: "KJCCC (Demo)", city: "Hutchinson", state: "KS", primaryColor: "#003087", secondaryColor: "#C8102E", stadiumCapacity: 6000, lastSyncedAt: SYNCED },
];

function demoCoach(
  n: number,
  school: DatabaseSchool,
  fullName: string,
  title: string,
): DirectoryCoachJoined {
  return {
    coachId: `demo-coach-${n}`,
    schoolId: school.schoolId,
    fullName: `${fullName} (Demo)`,
    title,
    email: null,
    officePhone: null,
    twitterHandle: null,
    sourceUrl: null,
    lastVerifiedAt: SYNCED,
    institutionName: school.institutionName,
    conference: school.conference,
    tier: school.tier,
    city: school.city,
    state: school.state,
  };
}

export const DEMO_COACHES: DirectoryCoachJoined[] = [
  demoCoach(1, DEMO_SCHOOLS[0], "Demo Head Coach", "Head Coach"),
  demoCoach(2, DEMO_SCHOOLS[0], "Demo Recruiting Coordinator", "Recruiting Coordinator"),
  demoCoach(3, DEMO_SCHOOLS[0], "Demo Wide Receivers Coach", "Wide Receivers Coach"),
  demoCoach(4, DEMO_SCHOOLS[1], "Demo Head Coach", "Head Coach"),
  demoCoach(5, DEMO_SCHOOLS[1], "Demo Quarterbacks Coach", "Quarterbacks Coach"),
  demoCoach(6, DEMO_SCHOOLS[2], "Demo Head Coach", "Head Coach"),
  demoCoach(7, DEMO_SCHOOLS[2], "Demo Defensive Coordinator", "Defensive Coordinator"),
  demoCoach(8, DEMO_SCHOOLS[3], "Demo Head Coach", "Head Coach"),
  demoCoach(9, DEMO_SCHOOLS[4], "Demo Head Coach", "Head Coach"),
  demoCoach(10, DEMO_SCHOOLS[5], "Demo Head Coach", "Head Coach"),
  demoCoach(11, DEMO_SCHOOLS[6], "Demo Head Coach", "Head Coach"),
  demoCoach(12, DEMO_SCHOOLS[7], "Demo Head Coach", "Head Coach"),
];

const DEMO_ATHLETE_SEED: Array<
  [string, string, number, string, string, number, number, number]
> = [
  ["Demo", "Quarterback One", 2027, "QB", "TX", 5, 21.4, 92],
  ["Demo", "Wideout Two", 2027, "WR", "FL", 5, 22.8, 88],
  ["Demo", "Edge Three", 2026, "EDGE", "GA", 5, 21.9, 85],
  ["Demo", "Tackle Four", 2027, "OT", "OH", 4, 17.2, 90],
  ["Demo", "Corner Five", 2026, "CB", "CA", 4, 22.1, 84],
  ["Demo", "Runner Six", 2028, "RB", "AL", 4, 22.5, 80],
  ["Demo", "Linebacker Seven", 2027, "LB", "LA", 4, 20.6, 87],
  ["Demo", "Safety Eight", 2026, "S", "TX", 4, 21.7, 89],
  ["Demo", "Tightend Nine", 2027, "TE", "PA", 4, 20.1, 91],
  ["Demo", "Tackle Ten", 2028, "DT", "GA", 4, 18.4, 82],
  ["Demo", "Receiver Eleven", 2026, "WR", "AZ", 3, 21.2, 79],
  ["Demo", "Quarterback Twelve", 2028, "QB", "TN", 3, 20.8, 86],
];

export const DEMO_ATHLETES: DatabaseAthleteProfile[] = DEMO_ATHLETE_SEED.map(
  ([firstName, lastName, gradYear, primaryPosition, state, starRating, trueSpeedMph, cognitionScore], i) => ({
    athleteId: `demo-athlete-${i + 1}`,
    firstName,
    lastName,
    gradYear,
    primaryPosition,
    state,
    starRating,
    trueSpeedMph,
    cognitionScore,
  }),
);

export const DEMO_TRANSFERS: TransferPortalAthlete[] = [
  {
    id: "demo-transfer-1",
    athleteId: "demo-athlete-3",
    athleteName: "Demo Edge Three",
    position: "EDGE",
    starRating: 5,
    transferType: "UNDERGRADUATE",
    eligibilityRemaining: 2,
    originSchool: { id: "demo-fbs-georgia", name: "Georgia (Demo)", primaryColor: "#BA0C2F" },
    destinationSchool: null,
    entryDate: "2026-01-02T00:00:00.000Z",
    status: "ACTIVE",
  },
  {
    id: "demo-transfer-2",
    athleteId: "demo-athlete-5",
    athleteName: "Demo Corner Five",
    position: "CB",
    starRating: 4,
    transferType: "GRADUATE",
    eligibilityRemaining: 1,
    originSchool: { id: "demo-g5-boise-state", name: "Boise State (Demo)", primaryColor: "#0033A0" },
    destinationSchool: { id: DEMO_SCHOOL_ID, name: "Alabama (Demo)", primaryColor: "#9E1B32" },
    entryDate: "2026-01-03T00:00:00.000Z",
    status: "MATRICULATED",
  },
  {
    id: "demo-transfer-3",
    athleteId: "demo-athlete-8",
    athleteName: "Demo Safety Eight",
    position: "S",
    starRating: 4,
    transferType: "UNDERGRADUATE",
    eligibilityRemaining: 3,
    originSchool: { id: "demo-fbs-texas", name: "Texas (Demo)", primaryColor: "#BF5700" },
    destinationSchool: null,
    entryDate: "2026-01-04T00:00:00.000Z",
    status: "WITHDRAWN",
  },
];

export const DEMO_PIPELINE_OFFERS: PipelineOffer[] = DEMO_ATHLETES.slice(0, 8).map(
  (athlete, i) => ({
    id: `demo-offer-${i + 1}`,
    schoolId: DEMO_SCHOOL_ID,
    athleteId: athlete.athleteId,
    isOfficial: i >= 2,
    offerDate: `2026-01-${String(i + 5).padStart(2, "0")}`,
    commitmentStatus: i === 7 ? "Committed" : "Uncommitted",
    stage:
      i < 2
        ? "Evaluating"
        : i < 5
          ? "Offered"
          : i < 7
            ? "Official Visit"
            : "Committed",
    athleteName: `${athlete.firstName} ${athlete.lastName}`,
    position: athlete.primaryPosition,
    starRating: athlete.starRating,
  }),
);

export const DEMO_COMPLIANCE_LOGS: ComplianceAuditLog[] = [
  {
    id: "demo-audit-1",
    schoolId: DEMO_SCHOOL_ID,
    coachId: "demo-coach-1",
    athleteId: "demo-athlete-1",
    actionType: "DIRECT_MESSAGE",
    clearanceStatus: "CLEARED",
    notes: "DEMO DATA — sample cleared contact-period message.",
    flaggedKeywords: [],
    createdAt: "2026-01-05T12:00:00.000Z",
  },
  {
    id: "demo-audit-2",
    schoolId: DEMO_SCHOOL_ID,
    coachId: "demo-coach-2",
    athleteId: "demo-athlete-6",
    actionType: "DIRECT_MESSAGE",
    clearanceStatus: "BLOCKED_MINOR_CONSENT",
    notes: "DEMO DATA — sample block: parental consent not on file.",
    flaggedKeywords: [],
    createdAt: "2026-01-05T13:00:00.000Z",
  },
  {
    id: "demo-audit-3",
    schoolId: "demo-fbs-texas",
    coachId: "demo-coach-4",
    athleteId: "demo-athlete-2",
    actionType: "OFFER_EXTENSION",
    clearanceStatus: "BLOCKED_CALENDAR",
    notes: "DEMO DATA — sample block: dead period.",
    flaggedKeywords: [],
    createdAt: "2026-01-05T14:00:00.000Z",
  },
];
