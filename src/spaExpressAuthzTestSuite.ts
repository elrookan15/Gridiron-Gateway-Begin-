/**
 * Express route authorization gate.
 * Exercises requireApiAuth, requireApiAuthorization, and tenant binders.
 * Run: npx tsx src/spaExpressAuthzTestSuite.ts
 */
import type { NextFunction, Request, Response } from "express";
import {
  evaluateApiAuthorization,
  campaignReleaseAllowed,
  requireApiAuthorization,
} from "./apiAuthorization";
import {
  apiAuthGate,
  requireApiAuth,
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

  check(
    "escrow release requires matching campaign tenant",
    campaignReleaseAllowed("cfbd-1", "cfbd-1") && !campaignReleaseAllowed(undefined, "cfbd-1") && !campaignReleaseAllowed("cfbd-2", "cfbd-1"),
  );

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

  setAccessTokenVerifierForTests(null);
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousNodeEnv;
  if (previousToken === undefined) delete process.env.API_ACCESS_TOKEN;
  else process.env.API_ACCESS_TOKEN = previousToken;
  if (previousUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = previousUrl;
  if (previousAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
  else process.env.SUPABASE_ANON_KEY = previousAnon;

  if (failures > 0) {
    console.error(`spa express authz suite failed: ${failures}`);
    process.exit(1);
  }
  console.log("spa express authz suite passed");
}

void main();
