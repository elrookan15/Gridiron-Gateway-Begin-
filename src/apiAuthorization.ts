/**
 * Per-route Express authorization. Default deny.
 * Role and school claims come from the verified JWT only.
 */
import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedApiRequest } from "./serverSecurity";
import { parseGatewayStaffRole, type GatewayStaffRole } from "./lib/staffRbac";

export interface ApiPrincipal {
  userId: string | null;
  role: GatewayStaffRole | null;
  schoolId: string | null;
  ops: boolean;
}

export interface AuthzDecision {
  ok: boolean;
  status: number;
  error: string;
  message: string;
}

interface RoutePolicy {
  methods: readonly string[];
  pattern: string;
  roles: readonly GatewayStaffRole[];
  ops: boolean;
  schoolScoped: boolean;
  athleteSelf: boolean;
}

const STAFF: readonly GatewayStaffRole[] = ["HEAD_COACH_GM", "POSITION_COACH", "COMPLIANCE_OFFICER"];
const COACHES: readonly GatewayStaffRole[] = ["HEAD_COACH_GM", "POSITION_COACH"];
const ESCROW: readonly GatewayStaffRole[] = ["HEAD_COACH_GM", "COMPLIANCE_OFFICER"];
const ALL_ROLES: readonly GatewayStaffRole[] = [
  "HEAD_COACH_GM",
  "POSITION_COACH",
  "COMPLIANCE_OFFICER",
  "ATHLETE_RECRUIT",
];

const POLICIES: readonly RoutePolicy[] = [
  { methods: ["POST"], pattern: "/api/v1/admin/sync-cfbd", roles: [], ops: true, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/v1/admin/scrape-sidearm", roles: [], ops: true, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/v1/admin/import-schools-csv", roles: ["HEAD_COACH_GM", "COMPLIANCE_OFFICER"], ops: true, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/admin/directory-snapshot", roles: STAFF, ops: true, schoolScoped: false, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/compliance/status", roles: STAFF, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/messages/send", roles: ["HEAD_COACH_GM", "POSITION_COACH", "ATHLETE_RECRUIT"], ops: false, schoolScoped: true, athleteSelf: true },
  { methods: ["POST"], pattern: "/api/v1/compliance/messaging-clearance", roles: STAFF, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/compliance/audit-logs", roles: ["COMPLIANCE_OFFICER"], ops: false, schoolScoped: false, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/compliance/recruiting-periods", roles: ALL_ROLES, ops: false, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/v1/combines/laser-readings", roles: COACHES, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/combines/laser-entries", roles: STAFF, ops: false, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/v1/compliance/parent-consent", roles: ["ATHLETE_RECRUIT", "COMPLIANCE_OFFICER"], ops: false, schoolScoped: false, athleteSelf: true },
  { methods: ["GET"], pattern: "/api/v1/compliance/parent-consent", roles: ["COMPLIANCE_OFFICER", "ATHLETE_RECRUIT"], ops: false, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/compliance/run-tests", roles: ["COMPLIANCE_OFFICER"], ops: false, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/ai/draft-email", roles: COACHES, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/ai/scout-evaluation", roles: COACHES, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/bioscan/telemetry/:athleteId", roles: ALL_ROLES, ops: false, schoolScoped: false, athleteSelf: true },
  { methods: ["POST"], pattern: "/api/v1/rallysafe/campaigns", roles: ESCROW, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/rallysafe/campaigns", roles: ESCROW, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/v1/rallysafe/campaigns/:campaignId/release", roles: ESCROW, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/rallysafe/escrow/audit-log", roles: ["COMPLIANCE_OFFICER"], ops: false, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/v1/film/auto-tag", roles: COACHES, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/auth/permissions/:role", roles: ALL_ROLES, ops: false, schoolScoped: false, athleteSelf: false },
];

function deny(status: number, error: string, message: string): AuthzDecision {
  return { ok: false, status, error, message };
}

function allow(): AuthzDecision {
  return { ok: true, status: 200, error: "", message: "" };
}

function pathMatches(pattern: string, path: string): boolean {
  const expected = pattern.split("/").filter(Boolean);
  const actual = path.split("/").filter(Boolean);
  if (expected.length !== actual.length) return false;
  return expected.every((part, index) => part.startsWith(":") || part === actual[index]);
}

function requestPath(req: Request): string {
  const raw = req.originalUrl || req.url || "";
  return raw.split("?")[0] || "";
}

function bodyRecord(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
}

function textField(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function principalFromRequest(req: Request): ApiPrincipal {
  const authed = req as AuthenticatedApiRequest;
  return {
    userId: authed.gatewayUserId ?? null,
    role: parseGatewayStaffRole(authed.gatewayRole),
    schoolId: authed.gatewaySchoolId ?? null,
    ops: authed.gatewayOps === true,
  };
}

export function isSidearmDirectoryUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".")) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) return false;
  return host.endsWith(".edu") || host.endsWith(".com");
}

function scrapeUrlsAllowed(req: Request): boolean {
  const body = bodyRecord(req);
  const directoryUrl = textField(body.directoryUrl);
  if (directoryUrl && !isSidearmDirectoryUrl(directoryUrl)) return false;
  if (!Array.isArray(body.programs)) return true;
  return body.programs.every((program) => {
    if (!program || typeof program !== "object") return false;
    const staffUrl = textField((program as { staffUrl?: unknown }).staffUrl);
    return staffUrl.length > 0 && isSidearmDirectoryUrl(staffUrl);
  });
}

const SCHOOL_KEYS = ["schoolId", "school_id"] as const;
const ATHLETE_KEYS = ["athleteId", "athlete_id", "recruit_id", "recruitId"] as const;

function fieldValues(req: Request, keys: readonly string[]): string[] {
  const body = bodyRecord(req);
  const query = (req.query ?? {}) as Record<string, unknown>;
  const params = (req.params ?? {}) as Record<string, unknown>;
  const values: string[] = [];
  for (const key of keys) {
    for (const source of [body, query, params]) {
      const value = textField(source[key]);
      if (value) values.push(value);
    }
  }
  return values;
}

function schoolClaims(req: Request): string[] {
  return fieldValues(req, SCHOOL_KEYS);
}

function athleteClaims(req: Request): string[] {
  return fieldValues(req, ATHLETE_KEYS);
}

/** Overwrite client identity aliases with the verified JWT claims. */
export function bindJwtIdentity(req: Request): void {
  const principal = principalFromRequest(req);
  const body = bodyRecord(req);
  if (principal.schoolId) {
    body.schoolId = principal.schoolId;
    body.school_id = principal.schoolId;
  }
  if (principal.role === "ATHLETE_RECRUIT" && principal.userId) {
    body.athleteId = principal.userId;
    body.athlete_id = principal.userId;
    body.recruit_id = principal.userId;
  }
  if ((principal.role === "HEAD_COACH_GM" || principal.role === "POSITION_COACH") && principal.userId) {
    body.coach_id = principal.userId;
    body.coachId = principal.userId;
  }
  req.body = body;
}

export function parentConsentsForPrincipal<T extends { athleteId: string }>(
  records: readonly T[],
  role: string | null,
  userId: string | null,
): T[] {
  if (role === "COMPLIANCE_OFFICER") return [...records];
  if (role === "ATHLETE_RECRUIT" && userId) return records.filter((record) => record.athleteId === userId);
  return [];
}

export function campaignsForSchool<T>(
  campaigns: readonly T[],
  schoolId: string | null,
): T[] {
  if (!schoolId) return [];
  return campaigns.filter((campaign) => {
    const row = campaign as { schoolId?: string };
    return row.schoolId === schoolId;
  });
}

export interface BioscanUpgradeInput {
  pathname: string;
  protocolToken: string;
  queryToken: string;
  role: string | null;
  userId: string | null;
  verified: boolean;
}

export function authorizeBioscanUpgrade(input: BioscanUpgradeInput): { ok: boolean; status: number } {
  if (input.queryToken) return { ok: false, status: 401 };
  if (!input.protocolToken || !input.verified || !input.userId || !input.role) {
    return { ok: false, status: 401 };
  }
  const athleteId = input.pathname.split("/").filter(Boolean).at(-1) ?? "";
  if (!athleteId || athleteId === "stream") return { ok: false, status: 403 };
  if (input.role === "ATHLETE_RECRUIT" && athleteId !== input.userId) {
    return { ok: false, status: 403 };
  }
  if (
    input.role !== "ATHLETE_RECRUIT" &&
    input.role !== "HEAD_COACH_GM" &&
    input.role !== "POSITION_COACH" &&
    input.role !== "COMPLIANCE_OFFICER"
  ) {
    return { ok: false, status: 403 };
  }
  return { ok: true, status: 101 };
}

export function bioscanUpgradeLogPath(rawUrl: string): string {
  return (rawUrl.split("?")[0] || "/api/v1/bioscan/stream").replace(/\/+$/, "") || "/api/v1/bioscan/stream";
}

export function campaignReleaseAllowed(campaignSchoolId: string | undefined, jwtSchoolId: string | null): boolean {
  if (!jwtSchoolId || !campaignSchoolId) return false;
  return campaignSchoolId === jwtSchoolId;
}

export function evaluateApiAuthorization(req: Request): AuthzDecision {
  const path = requestPath(req);
  const method = req.method.toUpperCase();
  if (path === "/api/health") return allow();

  const policy = POLICIES.find((entry) => entry.methods.includes(method) && pathMatches(entry.pattern, path));
  if (!policy) {
    return deny(403, "ROUTE_NOT_AUTHORIZED", "This API route is not authorized.");
  }

  const principal = principalFromRequest(req);
  if (principal.ops) {
    if (!policy.ops) {
      return deny(403, "OPS_TOKEN_FORBIDDEN", "The ops token is not allowed on this route.");
    }
    if (path === "/api/v1/admin/scrape-sidearm" && !scrapeUrlsAllowed(req)) {
      return deny(400, "SIDEARM_URL_REJECTED", "Sidearm scrape URLs must be public https athletics hosts.");
    }
    return allow();
  }

  if (!principal.userId || !principal.role || !policy.roles.includes(principal.role)) {
    return deny(403, "FORBIDDEN", "This route requires a permitted gateway_role.");
  }

  if (policy.schoolScoped && principal.role !== "ATHLETE_RECRUIT") {
    if (!principal.schoolId) {
      return deny(403, "TENANT_REQUIRED", "A server-set school_id claim is required.");
    }
    const claimedSchools = schoolClaims(req);
    if (claimedSchools.some((school) => school !== principal.schoolId)) {
      return deny(403, "TENANT_MISMATCH", "school_id does not match the caller tenant.");
    }
  }

  if (schoolClaims(req).length > 1 && new Set(schoolClaims(req)).size > 1) {
    return deny(403, "TENANT_MISMATCH", "school identity aliases must agree.");
  }

  if (policy.athleteSelf && principal.role === "ATHLETE_RECRUIT") {
    const claimedAthletes = athleteClaims(req);
    if (claimedAthletes.length === 0 || claimedAthletes.some((athlete) => athlete !== principal.userId)) {
      return deny(403, "ATHLETE_MISMATCH", "Athletes may act only on their own athlete id.");
    }
  }

  if (athleteClaims(req).length > 1 && new Set(athleteClaims(req)).size > 1) {
    return deny(403, "ATHLETE_MISMATCH", "athlete identity aliases must agree.");
  }

  if (path === "/api/messages/send" && principal.role !== "ATHLETE_RECRUIT") {
    const coachId = textField(bodyRecord(req).coach_id);
    if (!coachId || coachId !== principal.userId) {
      return deny(403, "SENDER_MISMATCH", "coach_id must match the authenticated coach.");
    }
  }

  if (path === "/api/v1/compliance/messaging-clearance" && principal.role !== "COMPLIANCE_OFFICER") {
    const coachId = textField(bodyRecord(req).coachId);
    if (coachId && coachId !== principal.userId) {
      return deny(403, "SENDER_MISMATCH", "coachId must match the authenticated coach.");
    }
  }

  const permissionMatch = path.match(/^\/api\/v1\/auth\/permissions\/([^/]+)$/);
  if (permissionMatch && permissionMatch[1] !== principal.role) {
    return deny(403, "ROLE_MISMATCH", "Permission lookup is limited to the caller role.");
  }

  if (path === "/api/v1/admin/scrape-sidearm" && !scrapeUrlsAllowed(req)) {
    return deny(400, "SIDEARM_URL_REJECTED", "Sidearm scrape URLs must be public https athletics hosts.");
  }

  return allow();
}

export function requireApiAuthorization(req: Request, res: Response, next: NextFunction): void {
  const decision = evaluateApiAuthorization(req);
  if (decision.ok) {
    bindJwtIdentity(req);
    next();
    return;
  }
  res.status(decision.status).json({ error: decision.error, message: decision.message });
}
