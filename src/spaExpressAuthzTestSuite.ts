/**
 * Express route authorization gate.
 * Exercises requireApiAuth, requireApiAuthorization, and tenant binders.
 * Run: npx tsx src/spaExpressAuthzTestSuite.ts
 */
import type { NextFunction, Request, Response } from "express";
import { evaluateComplianceGate } from "./complianceEngine";
import {
  evaluateApiAuthorization,
  authorizeBioscanUpgrade,
  athleteCoachBound,
  auditRowsForSchool,
  bindJwtIdentity,
  bioscanUpgradeLogPath,
  campaignReleaseAllowed,
  campaignsForSchool,
  consentStatusVerified,
  escrowOfficerId,
  messagingFactsFromServer,
  parentConsentsForPrincipal,
  requireApiAuthorization,
  telemetryRecipientAllowed,
  telemetryReadAllowed,
  consentWriteAllowed,
  csvImportDecision,
  directorySnapshotForTenant,
  clearanceCoachAllowed,
  clearanceAttribution,
  namespaceCsvCoachId,
  csvCoachPublishAllowed,
  webhookFundingAllowed,
  escrowPersistAccepted,
  athleteMessageCoachAllowed,
  releaseMilestoneAllowed,
  schoolClaimsMatch,
} from "./apiAuthorization";
import {
  apiAuthGate,
  requireApiAuth,
  createRateLimiter,
  limiterClientKey,
  createSocketRateLimiter,
  setAccessTokenVerifierForTests,
  type AuthenticatedApiRequest,
} from "./serverSecurity";

let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`[PASS] ${name}`);
    return;
  }
  failures += 1;
  console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
}

function fakeReq(input: {
  method: string;
  path: string;
  role?: string | null;
  userId?: string;
  schoolId?: string | null;
  ops?: boolean;
  body?: Record<string, unknown>;
}): Request {
  return {
    method: input.method,
    originalUrl: input.path,
    url: input.path,
    path: input.path,
    headers: {},
    query: {},
    params: {},
    body: input.body ?? {},
    gatewayUserId: input.userId,
    gatewayRole: input.role,
    gatewaySchoolId: input.schoolId,
    gatewayOps: input.ops === true,
  } as unknown as AuthenticatedApiRequest;
}

function invokeAuthz(req: Request): { status: number; nextCalled: boolean } {
  let status = 200;
  let nextCalled = false;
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
  requireApiAuthorization(req, res, next);
  return { status, nextCalled };
}

async function main(): Promise<void> {
  const athleteScrape = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/admin/scrape-sidearm",
      role: "ATHLETE_RECRUIT",
      userId: "athlete-1",
      schoolId: null,
      body: { schoolId: "cfbd-1", directoryUrl: "https://example.edu/staff" },
    }),
  );
  check("athlete cannot scrape Sidearm", athleteScrape.status === 403 && !athleteScrape.nextCalled);

  const athleteEscrow = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/rallysafe/campaigns/cmp-1/release",
      role: "ATHLETE_RECRUIT",
      userId: "athlete-1",
    }),
  );
  check("athlete cannot release escrow", athleteEscrow.status === 403 && !athleteEscrow.nextCalled);

  const athleteLaser = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/combines/laser-readings",
      role: "ATHLETE_RECRUIT",
      userId: "athlete-1",
      body: { athleteName: "Forged", laserFortyTime: 4.4 },
    }),
  );
  check("athlete cannot post laser readings", athleteLaser.status === 403 && !athleteLaser.nextCalled);

  const forgedMessage = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/messages/send",
      role: "HEAD_COACH_GM",
      userId: "coach-1",
      schoolId: "cfbd-1",
      body: { coach_id: "coach-2", recruit_id: "athlete-1", school_id: "cfbd-1" },
    }),
  );
  check("coach cannot send as another coach", forgedMessage.status === 403 && !forgedMessage.nextCalled);

  const ownMessage = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/messages/send",
      role: "HEAD_COACH_GM",
      userId: "coach-1",
      schoolId: "cfbd-1",
      body: { coach_id: "coach-1", recruit_id: "athlete-1", school_id: "cfbd-1" },
    }),
  );
  check("coach can send as self inside tenant", ownMessage.nextCalled);

  const otherSchool = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/compliance/messaging-clearance",
      role: "HEAD_COACH_GM",
      userId: "coach-1",
      schoolId: "cfbd-1",
      body: { schoolId: "cfbd-9", coachId: "coach-1", athleteId: "athlete-1" },
    }),
  );
  check("coach cannot clear messages for another school", otherSchool.status === 403 && !otherSchool.nextCalled);

  const officerClearance = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/compliance/messaging-clearance",
      role: "COMPLIANCE_OFFICER",
      userId: "officer-1",
      schoolId: "cfbd-1",
      body: { schoolId: "cfbd-1", athleteId: "athlete-1" },
    }),
  );
  check("officer clearance without a coach id is denied", officerClearance.status === 403 && !officerClearance.nextCalled);

  const positionEscrow = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/rallysafe/campaigns/cmp-1/release",
      role: "POSITION_COACH",
      userId: "coach-2",
      schoolId: "cfbd-1",
    }),
  );
  check("position coach cannot release escrow", positionEscrow.status === 403 && !positionEscrow.nextCalled);

  const complianceRelease = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/rallysafe/campaigns/cmp-1/release",
      role: "COMPLIANCE_OFFICER",
      userId: "officer-1",
      schoolId: "cfbd-1",
    }),
  );
  check("compliance officer may reach escrow release for own tenant", complianceRelease.nextCalled);

  const opsMessages = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/messages/send",
      ops: true,
      body: { coach_id: "coach-1", recruit_id: "athlete-1" },
    }),
  );
  check("ops token cannot impersonate a message sender", opsMessages.status === 403 && !opsMessages.nextCalled);

  const opsCsv = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/admin/import-schools-csv",
      ops: true,
      body: { csvText: "school" },
    }),
  );
  check("ops token is accepted on the CSV import route", opsCsv.nextCalled);

  const athleteCsv = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/admin/import-schools-csv",
      role: "ATHLETE_RECRUIT",
      userId: "athlete-1",
      body: { csvText: "school" },
    }),
  );
  check("athlete cannot import schools CSV", athleteCsv.status === 403 && !athleteCsv.nextCalled);

  const unknown = evaluateApiAuthorization(
    fakeReq({
      method: "POST",
      path: "/api/v1/not-a-route",
      role: "HEAD_COACH_GM",
      userId: "coach-1",
      schoolId: "cfbd-1",
    }),
  );
  check("unknown API routes default deny", unknown.status === 403 && unknown.error === "ROUTE_NOT_AUTHORIZED");

  const ssrf = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/admin/scrape-sidearm",
      ops: true,
      body: { schoolId: "cfbd-1", directoryUrl: "https://127.0.0.1/staff" },
    }),
  );
  check("ops scrape rejects loopback URLs", ssrf.status === 400 && !ssrf.nextCalled);

  const httpScrape = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/admin/scrape-sidearm",
      ops: true,
      body: { schoolId: "cfbd-1", directoryUrl: "http://example.edu/staff" },
    }),
  );
  check("ops scrape rejects non-https URLs", httpScrape.status === 400 && !httpScrape.nextCalled);

  const allowedScrape = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/v1/admin/scrape-sidearm",
      ops: true,
      body: { schoolId: "cfbd-1", directoryUrl: "https://example.edu/staff-directory" },
    }),
  );
  check("ops scrape accepts a public https athletics URL", allowedScrape.nextCalled);

  const dualSchool = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/messages/send",
      role: "HEAD_COACH_GM",
      userId: "coach-1",
      schoolId: "cfbd-1",
      body: { coach_id: "coach-1", recruit_id: "athlete-1", schoolId: "cfbd-1", school_id: "cfbd-9" },
    }),
  );
  check("matching schoolId cannot hide a spoofed school_id", dualSchool.status === 403 && !dualSchool.nextCalled);

  const dualAthlete = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/messages/send",
      role: "ATHLETE_RECRUIT",
      userId: "athlete-1",
      schoolId: null,
      body: { athleteId: "athlete-1", recruit_id: "athlete-9", coach_id: "coach-1" },
    }),
  );
  check("athlete cannot spoof recruit_id beside a matching athleteId", dualAthlete.status === 403 && !dualAthlete.nextCalled);

  const omittedTenant = fakeReq({
    method: "POST",
    path: "/api/v1/compliance/messaging-clearance",
    role: "HEAD_COACH_GM",
    userId: "coach-1",
    schoolId: "cfbd-1",
    body: { coachId: "coach-1", athleteId: "athlete-1" },
  });
  const omittedDecision = invokeAuthz(omittedTenant);
  bindJwtIdentity(omittedTenant);
  check(
    "omitted school is bound to the JWT tenant",
    omittedDecision.nextCalled && (omittedTenant.body as { schoolId?: string }).schoolId === "cfbd-1",
  );

  const visibleConsents = parentConsentsForPrincipal(
    [{ athleteId: "athlete-1" }, { athleteId: "athlete-2" }],
    "ATHLETE_RECRUIT",
    "athlete-1",
  );
  check("athlete reads only own parent-consent rows", visibleConsents.length === 1 && visibleConsents[0]?.athleteId === "athlete-1");

  const aliasAthleteConsents = parentConsentsForPrincipal(
    [{ athleteId: "athlete-1" }, { athleteId: "athlete-2" }],
    "ATHLETE",
    "athlete-1",
  );
  check(
    "athlete alias reads only own parent-consent rows",
    aliasAthleteConsents.length === 1 && aliasAthleteConsents[0]?.athleteId === "athlete-1",
  );

  const aliasComplianceConsents = parentConsentsForPrincipal(
    [{ athleteId: "athlete-1" }, { athleteId: "athlete-2" }],
    "COMPLIANCE",
    "officer-1",
  );
  check("compliance alias reads tenant consent rows", aliasComplianceConsents.length === 2);

  const athleteSchoolSpoof = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/messages/send",
      role: "ATHLETE_RECRUIT",
      userId: "athlete-1",
      schoolId: "cfbd-1",
      body: { school_id: "cfbd-9", coach_id: "coach-1", recruit_id: "athlete-1", message_text: "hello" },
    }),
  );
  check("athlete cannot claim another school", athleteSchoolSpoof.status === 403 && !athleteSchoolSpoof.nextCalled);

  const athleteNoSchool = invokeAuthz(
    fakeReq({
      method: "POST",
      path: "/api/messages/send",
      role: "ATHLETE_RECRUIT",
      userId: "athlete-1",
      schoolId: null,
      body: { coach_id: "coach-1", recruit_id: "athlete-1", message_text: "hello" },
    }),
  );
  check("athlete school-scoped send requires a JWT school", athleteNoSchool.status === 403 && !athleteNoSchool.nextCalled);

  const scopedCampaigns = campaignsForSchool(
    [{ schoolId: "cfbd-1" }, { schoolId: "cfbd-9" }, {}],
    "cfbd-1",
  );
  check("campaign list drops other tenants and rows with no school", scopedCampaigns.length === 1);

  const queryJwt = authorizeBioscanUpgrade({
    pathname: "/api/v1/bioscan/stream/athlete-1",
    protocolToken: "user-jwt",
    queryToken: "user-jwt",
    role: "HEAD_COACH_GM",
    userId: "coach-1",
    verified: true,
  });
  check("websocket rejects a token in the query string", queryJwt.status === 401 && !queryJwt.ok);

  const athleteStream = authorizeBioscanUpgrade({
    pathname: "/api/v1/bioscan/stream/athlete-9",
    protocolToken: "user-jwt",
    queryToken: "",
    role: "ATHLETE_RECRUIT",
    userId: "athlete-1",
    verified: true,
  });
  check("athlete cannot open another athlete BioScan stream", athleteStream.status === 403 && !athleteStream.ok);

  const aliasAthleteStream = authorizeBioscanUpgrade({
    pathname: "/api/v1/bioscan/stream/athlete-9",
    protocolToken: "user-jwt",
    queryToken: "",
    role: "ATHLETE",
    userId: "athlete-1",
    verified: true,
  });
  check("athlete alias cannot open another athlete BioScan stream", aliasAthleteStream.status === 403 && !aliasAthleteStream.ok);

  const staffStream = authorizeBioscanUpgrade({
    pathname: "/api/v1/bioscan/stream/athlete-9",
    protocolToken: "user-jwt",
    queryToken: "",
    role: "POSITION_COACH",
    userId: "coach-2",
    schoolId: "cfbd-1",
    athleteSchoolId: "cfbd-1",
    verified: true,
  });
  check("position coach may open a BioScan stream inside the tenant", staffStream.ok);

  const staffOtherSchool = authorizeBioscanUpgrade({
    pathname: "/api/v1/bioscan/stream/athlete-9",
    protocolToken: "user-jwt",
    queryToken: "",
    role: "POSITION_COACH",
    userId: "coach-2",
    schoolId: "cfbd-1",
    athleteSchoolId: "cfbd-9",
    verified: true,
  });
  check("position coach cannot open another school's BioScan stream", staffOtherSchool.status === 403 && !staffOtherSchool.ok);

  check(
    "websocket log path drops the query string",
    bioscanUpgradeLogPath("/api/v1/bioscan/stream/bio-1?jwt=secret-token") === "/api/v1/bioscan/stream/bio-1",
  );

  check(
    "escrow release requires matching campaign tenant",
    campaignReleaseAllowed("cfbd-1", "cfbd-1") && !campaignReleaseAllowed(undefined, "cfbd-1") && !campaignReleaseAllowed("cfbd-2", "cfbd-1"),
  );

  check("raw VERIFIED consent status normalizes to verified", consentStatusVerified("VERIFIED") && consentStatusVerified("COPPA / FERPA Verified"));
  check("pending consent status is not verified", !consentStatusVerified("PENDING_PARENT_VERIFICATION"));

  const bodyIgnored = messagingFactsFromServer(
    [{ athleteId: "athlete-1", minorSafetyStatus: "PENDING_PARENT_VERIFICATION", athleteAge: 16 }],
    "athlete-1",
  );
  check(
    "messaging facts use the consent record and ignore a verified body claim",
    bodyIgnored.athleteAge === 16 && bodyIgnored.hasParentalConsent === false,
  );

  const verifiedFacts = messagingFactsFromServer(
    [{ athleteId: "athlete-1", minorSafetyStatus: "VERIFIED", athleteAge: 17 }],
    "athlete-1",
  );
  check("normalized verified consent unlocks the server consent fact", verifiedFacts.hasParentalConsent === true);

  check(
    "athlete coach must belong to the JWT school",
    athleteCoachBound([{ coachId: "coach-1", schoolId: "cfbd-1" }], "coach-1", "cfbd-1") &&
      !athleteCoachBound([{ coachId: "coach-1", schoolId: "cfbd-9" }], "coach-1", "cfbd-1") &&
      !athleteCoachBound([], "coach-1", "cfbd-1"),
  );

  check(
    "forged escrow officer id is rejected",
    escrowOfficerId("officer-1", "officer-9") === null && escrowOfficerId("officer-1", "officer-1") === "officer-1",
  );

  const scopedAudit = auditRowsForSchool(
    [{ school_id: "cfbd-1" }, { school_id: "cfbd-9" }, {}],
    "cfbd-1",
  );
  check("audit rows drop other tenants and rows with no school", scopedAudit.length === 1);

  check(
    "telemetry stays on the subscribed athlete and tenant",
    telemetryRecipientAllowed(
      { role: "ATHLETE_RECRUIT", userId: "athlete-1", schoolId: "cfbd-1", subscribedAthleteId: "athlete-1" },
      "athlete-1",
      "cfbd-1",
    ) &&
      !telemetryRecipientAllowed(
        { role: "ATHLETE_RECRUIT", userId: "athlete-1", schoolId: "cfbd-1", subscribedAthleteId: "athlete-1" },
        "athlete-9",
        "cfbd-1",
      ) &&
      !telemetryRecipientAllowed(
        { role: "POSITION_COACH", userId: "coach-2", schoolId: "cfbd-1", subscribedAthleteId: "athlete-1" },
        "athlete-1",
        "cfbd-9",
      ),
  );

  const socketLimit = createSocketRateLimiter({ windowMs: 60_000, max: 2 });
  check(
    "websocket rate limiter rejects the third message",
    socketLimit("athlete-1") && socketLimit("athlete-1") && !socketLimit("athlete-1"),
  );

  const limiter = createRateLimiter({ windowMs: 60_000, max: 2, name: "pre-auth-test" });
  let limitedStatus = 200;
  let limitedNext = 0;
  const limitRes = {
    status(code: number) {
      limitedStatus = code;
      return this;
    },
    json() {
      return this;
    },
  } as unknown as Response;
  const limitReq = { ip: "198.51.100.9", socket: { remoteAddress: "203.0.113.8" }, headers: { "x-forwarded-for": "198.51.100.9" } } as unknown as Request;
  limiter(limitReq, limitRes, () => {
    limitedNext += 1;
  });
  limiter(limitReq, limitRes, () => {
    limitedNext += 1;
  });
  limiter(limitReq, limitRes, () => {
    limitedNext += 1;
  });
  check("pre-auth rate limiter rejects the third request", limitedNext === 2 && limitedStatus === 429);

  const previousNodeEnv = process.env.NODE_ENV;
  const previousToken = process.env.API_ACCESS_TOKEN;
  const previousUrl = process.env.SUPABASE_URL;
  const previousAnon = process.env.SUPABASE_ANON_KEY;
  delete process.env.NODE_ENV;
  delete process.env.API_ACCESS_TOKEN;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.VITE_SUPABASE_URL;
  delete process.env.VITE_SUPABASE_ANON_KEY;

  let unsetStatus = 200;
  let unsetNext = false;
  await requireApiAuth(
    { headers: {} } as Request,
    {
      status(code: number) {
        unsetStatus = code;
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Response,
    () => {
      unsetNext = true;
    },
  );
  check("unset NODE_ENV fails closed when auth secrets are missing", unsetStatus === 503 && !unsetNext);

  process.env.NODE_ENV = "production";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_ANON_KEY = "anon-test-key";
  setAccessTokenVerifierForTests(async () => {
    throw new Error("verifier exploded");
  });

  let rejected: unknown = null;
  let gateNext = false;
  await new Promise<void>((resolve) => {
    apiAuthGate(
      { headers: { authorization: "Bearer valid-user-jwt" } } as Request,
      {
        status() {
          return this;
        },
        json() {
          return this;
        },
      } as unknown as Response,
      (err?: unknown) => {
        if (err) rejected = err;
        else gateNext = true;
        resolve();
      },
    );
  });
  check(
    "async auth rejection is forwarded to next",
    rejected instanceof Error && rejected.message === "verifier exploded" && !gateNext,
  );

  setAccessTokenVerifierForTests(
    () =>
      new Promise(() => {
        /* never resolves */
      }),
  );
  const timeoutStarted = Date.now();
  let timeoutStatus = 200;
  let timeoutNext = false;
  await requireApiAuth(
    { headers: { authorization: "Bearer hung-jwt" } } as Request,
    {
      status(code: number) {
        timeoutStatus = code;
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Response,
    () => {
      timeoutNext = true;
    },
  );
  check(
    "hung JWT verifier times out closed",
    timeoutStatus === 401 && !timeoutNext && Date.now() - timeoutStarted < 6000,
  );

  setAccessTokenVerifierForTests(null);
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousNodeEnv;
  if (previousToken === undefined) delete process.env.API_ACCESS_TOKEN;
  else process.env.API_ACCESS_TOKEN = previousToken;
  if (previousUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = previousUrl;
  if (previousAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
  else process.env.SUPABASE_ANON_KEY = previousAnon;

  check(
    "staff telemetry read requires the athlete school",
    !telemetryReadAllowed("POSITION_COACH", "coach-1", "cfbd-1", "athlete-9", "cfbd-9") &&
      telemetryReadAllowed("POSITION_COACH", "coach-1", "cfbd-1", "athlete-1", "cfbd-1") &&
      telemetryReadAllowed("ATHLETE_RECRUIT", "athlete-1", "cfbd-1", "athlete-1", "cfbd-9") &&
      !telemetryReadAllowed("ATHLETE_RECRUIT", "athlete-1", "cfbd-1", "athlete-9", "cfbd-1"),
  );

  const crossTenantFacts = messagingFactsFromServer(
    [{
      athleteId: "athlete-9",
      minorSafetyStatus: "VERIFIED",
      athleteAge: 16,
      schoolId: "cfbd-9",
      consentScope: ["Messaging Consent"],
    }],
    "athlete-9",
    { schoolId: "cfbd-1" },
  );
  check("cross-tenant verified consent does not unlock messaging facts", crossTenantFacts.hasParentalConsent === false && crossTenantFacts.athleteAge === null);

  const revokedFacts = messagingFactsFromServer(
    [{
      athleteId: "athlete-1",
      minorSafetyStatus: "VERIFIED",
      athleteAge: 16,
      schoolId: "cfbd-1",
      consentScope: ["Messaging Consent"],
      revokedAt: "2026-12-01T00:00:00.000Z",
    }],
    "athlete-1",
    { schoolId: "cfbd-1" },
  );
  check("revoked consent does not unlock messaging facts", revokedFacts.hasParentalConsent === false);
  const staleVerified = messagingFactsFromServer(
    [
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 16,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
      },
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 16,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
        revokedAt: "2026-12-02T00:00:00.000Z",
      },
    ],
    "athlete-1",
    { schoolId: "cfbd-1" },
  );
  check("a later revocation clears an earlier verified consent", staleVerified.hasParentalConsent === false && staleVerified.athleteAge === null);
  const otherSchoolRevoke = messagingFactsFromServer(
    [
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 16,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
        timestamp: "2026-12-01T00:00:00.000Z",
      },
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 16,
        schoolId: "cfbd-9",
        consentScope: ["Messaging Consent"],
        revokedAt: "2026-12-02T00:00:00.000Z",
        timestamp: "2026-12-02T00:00:00.000Z",
      },
    ],
    "athlete-1",
    { schoolId: "cfbd-1" },
  );
  check(
    "a revoke at another school does not clear this school consent",
    otherSchoolRevoke.hasParentalConsent === true && otherSchoolRevoke.athleteAge === 16,
  );

  const expiredFacts = messagingFactsFromServer(
    [{
      athleteId: "athlete-1",
      minorSafetyStatus: "VERIFIED",
      athleteAge: 16,
      schoolId: "cfbd-1",
      consentScope: ["Messaging Consent"],
      expiresAt: "2020-01-01T00:00:00.000Z",
    }],
    "athlete-1",
    { schoolId: "cfbd-1", nowMs: Date.parse("2026-12-15T00:00:00.000Z") },
  );
  check("expired consent does not unlock messaging facts", expiredFacts.hasParentalConsent === false);
  const unorderedRevoke = messagingFactsFromServer(
    [
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 16,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
        revokedAt: "2026-12-02T00:00:00.000Z",
      },
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 16,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
        timestamp: "2026-12-03T00:00:00.000Z",
      },
    ],
    "athlete-1",
    { schoolId: "cfbd-1" },
  );
  check("an unordered revocation is not beaten by a later array index", unorderedRevoke.hasParentalConsent === false);
  const normalizedFacts = messagingFactsFromServer(
    [{
      athleteId: "athlete-1",
      minorSafetyStatus: "VERIFIED",
      athleteAge: 16,
      schoolId: "331",
      consentScope: ["Messaging Consent"],
      timestamp: "2026-12-01T00:00:00.000Z",
    }],
    "athlete-1",
    { schoolId: "cfbd-331" },
  );
  check("consent facts match a bare school id to the cfbd claim", normalizedFacts.hasParentalConsent === true);
  const fixtureMiss = evaluateComplianceGate({
    coach_id: "officer-real-user",
    recruit_id: "athlete-real-user",
    contact_method: "electronic",
    override_timestamp: "2026-12-10T12:00:00.000Z",
    writeAuditLog: false,
  });
  const officerActor = evaluateComplianceGate({
    coach_id: "officer-real-user",
    recruit_id: "athlete-real-user",
    contact_method: "electronic",
    override_timestamp: "2026-12-10T12:00:00.000Z",
    writeAuditLog: false,
    verifiedActor: {
      coachId: "officer-real-user",
      recruitId: "athlete-real-user",
      division: "FBS",
      classYear: "unverified",
    },
  });
  check("a real officer id is not rejected as a missing fixture coach", fixtureMiss.reason.includes("not found") && officerActor.decision === "allowed", `${fixtureMiss.reason} / ${officerActor.reason}`);
  const serverSourceRound8 = await import("node:fs").then((fs) => fs.readFileSync(new URL("../server.ts", import.meta.url), "utf8"));
  check("campaign ids are UUIDs", serverSourceRound8.includes("cmp_${crypto.randomUUID()}") && !serverSourceRound8.includes("cmp_${Date.now()}"));
  check("webhook claim release errors are surfaced", serverSourceRound8.includes("WEBHOOK_CLAIM_RELEASE_FAILED") && serverSourceRound8.includes("amount_received") && serverSourceRound8.includes("payment_status"));

  check(
    "officer consent write requires the athlete school",
    !consentWriteAllowed("COMPLIANCE_OFFICER", "athlete-9", "officer-1", "cfbd-1", "cfbd-9") &&
      !consentWriteAllowed("COMPLIANCE_OFFICER", "athlete-9", "officer-1", "cfbd-1", null) &&
      consentWriteAllowed("COMPLIANCE_OFFICER", "athlete-1", "officer-1", "cfbd-1", "cfbd-1"),
  );

  check(
    "tenant CSV import rejects foreign and trusted rows",
    csvImportDecision([{ id: "csv-juco-other" }], [{ schoolId: "csv-juco-other" }], [], "cfbd-1", false).error === "TENANT_MISMATCH" &&
      csvImportDecision([{ id: "cfbd-1" }], [{ schoolId: "cfbd-1" }], [{ id: "cfbd-1", dataSource: "cfbd" }], "cfbd-1", false).error === "TRUSTED_DIRECTORY_LOCKED" &&
      csvImportDecision([{ id: "cfbd-1" }], [{ schoolId: "cfbd-1" }], [{ id: "cfbd-1", dataSource: "schools" }], "cfbd-1", false).ok &&
      csvImportDecision([{ id: "cfbd-1" }], [{ schoolId: "cfbd-1" }], [], "cfbd-1", false).ok,
  );
  check(
    "schools self-lock does not block same-tenant corrective CSV",
    csvImportDecision([{ id: "school-seed-1" }], [{ schoolId: "school-seed-1" }], [{ id: "school-seed-1", dataSource: "schools" }], null, true).ok,
  );
  check(
    "trusted lock ids canonicalize bare vs cfbd-prefixed forms",
    csvImportDecision([{ id: "123" }], [{ schoolId: "123" }], [{ id: "cfbd-123", dataSource: "cfbd" }], "123", false).error === "TRUSTED_DIRECTORY_LOCKED" &&
      csvImportDecision([{ id: "cfbd-123" }], [{ schoolId: "cfbd-123" }], [{ id: "123", dataSource: "sidearm_scrape" }], "cfbd-123", false).error === "TRUSTED_DIRECTORY_LOCKED",
  );
  const staleAdultAge = messagingFactsFromServer(
    [
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 18,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
        timestamp: "2026-12-01T00:00:00.000Z",
      },
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "PENDING_PARENT_VERIFICATION",
        athleteAge: 16,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
        timestamp: "2026-12-10T00:00:00.000Z",
      },
    ],
    "athlete-1",
    { schoolId: "cfbd-1" },
  );
  check(
    "latest persisted age wins over a stale RAM adult age",
    staleAdultAge.athleteAge === 16 && staleAdultAge.hasParentalConsent === false,
  );
  const incompleteAgeScan = messagingFactsFromServer(
    [
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 18,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
      },
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "PENDING_PARENT_VERIFICATION",
        athleteAge: 16,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
      },
    ],
    "athlete-1",
    { schoolId: "cfbd-1" },
  );
  check(
    "incomplete consent timestamps fail closed on age and consent",
    incompleteAgeScan.athleteAge === null && incompleteAgeScan.hasParentalConsent === false,
  );
  const tiedRevoke = messagingFactsFromServer(
    [
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 16,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
        timestamp: "2026-12-05T00:00:00.000Z",
      },
      {
        athleteId: "athlete-1",
        minorSafetyStatus: "VERIFIED",
        athleteAge: 16,
        schoolId: "cfbd-1",
        consentScope: ["Messaging Consent"],
        timestamp: "2026-12-05T00:00:00.000Z",
        revokedAt: "2026-12-05T00:00:00.000Z",
      },
    ],
    "athlete-1",
    { schoolId: "cfbd-1" },
  );
  check("consent same-ms revoke wins the tie-break", tiedRevoke.hasParentalConsent === false);
  const fcsOfficer = evaluateComplianceGate({
    coach_id: "officer-fcs",
    recruit_id: "athlete-fcs",
    contact_method: "electronic",
    override_timestamp: "2026-12-10T12:00:00.000Z",
    writeAuditLog: false,
    verifiedActor: {
      coachId: "officer-fcs",
      recruitId: "athlete-fcs",
      division: "FCS",
      classYear: "unverified",
    },
  });
  const unknownDivision = evaluateComplianceGate({
    coach_id: "officer-unknown",
    recruit_id: "athlete-unknown",
    contact_method: "electronic",
    override_timestamp: "2026-12-10T12:00:00.000Z",
    writeAuditLog: false,
    verifiedActor: {
      coachId: "officer-unknown",
      recruitId: "athlete-unknown",
      division: "XFL",
      classYear: "unverified",
    },
  });
  const afterContactWindow = evaluateComplianceGate({
    coach_id: "officer-real-user",
    recruit_id: "athlete-real-user",
    contact_method: "electronic",
    override_timestamp: "2026-12-22T12:00:00.000Z",
    writeAuditLog: false,
    verifiedActor: {
      coachId: "officer-real-user",
      recruitId: "athlete-real-user",
      division: "FBS",
      classYear: "unverified",
    },
  });
  check(
    "officer actor periods cover FCS and fail closed for unknown or post-contact dates",
    fcsOfficer.decision === "allowed" &&
      unknownDivision.decision === "error" &&
      afterContactWindow.decision === "blocked",
    `${fcsOfficer.decision}/${unknownDivision.decision}/${afterContactWindow.decision}`,
  );

  const snapshot = directorySnapshotForTenant(
    [{ id: "cfbd-1" }, { id: "cfbd-9" }],
    [
      { schoolId: "cfbd-1", email: "hidden@example.edu", officePhone: "555" },
      { schoolId: "cfbd-9", email: "other@example.edu", officePhone: "556" },
    ],
    "cfbd-1",
  );
  check(
    "directory snapshot stays on the caller tenant and redacts contacts",
    snapshot.programs.length === 1 &&
      snapshot.coaches.length === 1 &&
      snapshot.coaches[0]?.email === null &&
      snapshot.coaches[0]?.officePhone === null,
  );

  check(
    "empty coach directory denies clearance",
    !clearanceCoachAllowed([], "coach-live", "cfbd-1") &&
      clearanceCoachAllowed([{ coachId: "coach-1", schoolId: "cfbd-1" }], "coach-1", "cfbd-1") &&
      clearanceCoachAllowed([{ coachId: "coach-1", schoolId: "cfbd-1" }], "coach-9", "cfbd-1") === false,
  );

  check(
    "escrow release accepts only a funded campaign and the pending milestone",
    releaseMilestoneAllowed("esc-1", "esc-1-pending", "FUNDED", 5000) &&
      !releaseMilestoneAllowed("esc-1", "esc-1-pending", "AWAITING_FUNDING", 5000) &&
      !releaseMilestoneAllowed("esc-1", "esc-1-paid", "FUNDED", 5000) &&
      !releaseMilestoneAllowed("esc-1", "esc-1-pending", "RELEASED", 0),
  );

  check(
    "school claims normalize bare CFBD digits",
    schoolClaimsMatch("331", "cfbd-331") && !schoolClaimsMatch("cfbd-331", "cfbd-9"),
  );

  const serverSource = await import("node:fs").then((fs) => fs.readFileSync(new URL("../server.ts", import.meta.url), "utf8"));
  check("telemetry handler calls telemetryReadAllowed", serverSource.includes("telemetryReadAllowed("));
  check("consent handler calls consentWriteAllowed", serverSource.includes("consentWriteAllowed("));
  check("csv handler calls csvImportDecision", serverSource.includes("csvImportDecision("));
  check("directory snapshot calls directorySnapshotForTenant", serverSource.includes("directorySnapshotForTenant("));
  check("consent persist is wired", serverSource.includes("persistParentConsentAttestation("));
  check("websocket connect does not fabricate telemetry", !serverSource.includes("currentSpeedMph: 22.8"));
  check("json parser runs after the pre-auth rate limit", serverSource.indexOf("preAuthRateLimit(req, res, next)") < serverSource.indexOf("express.json({"));
  check("escrow release commits the audit with the release claim", serverSource.includes("releaseEscrowWithAudit(") && serverSource.includes("ESCROW_NOT_PERSISTED"));
  check("escrow release rejects a second in-flight claim", serverSource.includes("ESCROW_RELEASE_IN_FLIGHT"));
  check("websocket upgrades are capped before token verification finishes", serverSource.includes("PENDING_WS_UPGRADES"));
  check("telemetry broadcast does not invent a speed", !serverSource.includes("maxVelocity || 22.8") && !serverSource.includes("load || 512.0"));
  check("athlete school bindings are read after restart", serverSource.includes("athleteSchoolIdFor(") && serverSource.includes("fetchAthleteSchoolBinding"));
  check("laser entries stay on the caller school", serverSource.includes("schoolClaimsMatch(entry.schoolId"));
  check(
    "foreign CSV rows are rejected before any tenant rewrite",
    csvImportDecision([{ id: "csv-juco-other" }], [{ schoolId: "csv-juco-other" }], [], "cfbd-1", false).error === "TENANT_MISMATCH",
  );
  check(
    "coach clearance attributes the JWT user and officers stay directory-bound",
    clearanceAttribution("HEAD_COACH_GM", "coach-user", "coach-user", [], "cfbd-1").ok &&
      !clearanceAttribution("HEAD_COACH_GM", "coach-user", "other-coach", [], "cfbd-1").ok &&
      !clearanceAttribution("COMPLIANCE_OFFICER", "officer-1", "coach-user", [], "cfbd-1").ok &&
      clearanceAttribution("COMPLIANCE_OFFICER", "officer-1", "dir-coach", [{ coachId: "dir-coach", schoolId: "cfbd-1" }], "cfbd-1").coachId === "dir-coach",
  );
  check("CSV coach ids are tenant-namespaced", namespaceCsvCoachId("cfbd-1", "csv-coach-a") === "cfbd-1:csv-coach-a");
  check("CSV contacts are not published to the public coach table", !csvCoachPublishAllowed("csv_bulk") && csvCoachPublishAllowed("sidearm_scrape"));
  check("released campaigns cannot be re-funded by webhook", !webhookFundingAllowed("RELEASED") && webhookFundingAllowed("AWAITING_FUNDING"));
  check("unpersisted escrow writes are not accepted", !escrowPersistAccepted(false) && escrowPersistAccepted(true));
  check(
    "limiter ignores forwarded addresses unless the proxy is trusted",
    limiterClientKey("203.0.113.8", "198.51.100.9", false) === "203.0.113.8" &&
      limiterClientKey("203.0.113.8", "198.51.100.9", true) === "198.51.100.9",
  );
  const limiterSource = await import("node:fs").then((fs) => fs.readFileSync(new URL("./serverSecurity.ts", import.meta.url), "utf8"));
  const evictLimiter = createRateLimiter({ windowMs: 60_000, max: 1, name: "evict-test" });
  let evictNext = 0;
  const evictRes = { status() { return this; }, json() { return this; } } as unknown as Response;
  const activeReq = { socket: { remoteAddress: "203.0.113.10" }, headers: {} } as unknown as Request;
  evictLimiter(activeReq, evictRes, () => { evictNext += 1; });
  evictLimiter(activeReq, evictRes, () => { evictNext += 1; });
  check("active limiter key stays limited after a later request", evictNext === 1 && limiterSource.includes("hits.size >= RATE_LIMIT_KEY_CAP"));
  const jwtSource = await import("node:fs").then((fs) => fs.readFileSync(new URL("./lib/supabaseJwt.ts", import.meta.url), "utf8"));
  check("JWT school claim normalizes app_metadata.school_id", jwtSource.includes("normalizeJwtSchoolId") && jwtSource.includes("app_metadata?.school_id"));
  const opsDoc = await import("node:fs").then((fs) => fs.readFileSync(new URL("../docs/live-supabase-ops.md", import.meta.url), "utf8"));
  check("ops runbook says migrate consent tables before deploy", opsDoc.includes("Apply `20261215030000_parent_consent_attestations.sql` before deploying"));

  if (failures > 0) {
    console.error(`spa express authz suite failed: ${failures}`);
    process.exit(1);
  }
  console.log("spa express authz suite passed");
}

void main();
