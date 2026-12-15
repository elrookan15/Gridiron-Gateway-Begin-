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
  { methods: ["GET"], pattern: "/api/v1/admin/directory-snapshot", roles: STAFF, ops: true, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/compliance/status", roles: STAFF, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/messages/send", roles: ["HEAD_COACH_GM", "POSITION_COACH", "ATHLETE_RECRUIT"], ops: false, schoolScoped: true, athleteSelf: true },
  { methods: ["POST"], pattern: "/api/v1/compliance/messaging-clearance", roles: STAFF, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/compliance/audit-logs", roles: ["COMPLIANCE_OFFICER"], ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/compliance/recruiting-periods", roles: ALL_ROLES, ops: false, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/v1/combines/laser-readings", roles: COACHES, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/combines/laser-entries", roles: STAFF, ops: false, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/v1/compliance/parent-consent", roles: ["ATHLETE_RECRUIT", "COMPLIANCE_OFFICER"], ops: false, schoolScoped: true, athleteSelf: true },
  { methods: ["POST"], pattern: "/api/v1/compliance/parent-consent/revoke", roles: ["ATHLETE_RECRUIT", "COMPLIANCE_OFFICER"], ops: false, schoolScoped: true, athleteSelf: true },
  { methods: ["GET"], pattern: "/api/v1/compliance/parent-consent", roles: ["COMPLIANCE_OFFICER", "ATHLETE_RECRUIT"], ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/compliance/run-tests", roles: ["COMPLIANCE_OFFICER"], ops: false, schoolScoped: false, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/ai/draft-email", roles: COACHES, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/ai/scout-evaluation", roles: COACHES, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/bioscan/telemetry/:athleteId", roles: ALL_ROLES, ops: false, schoolScoped: false, athleteSelf: true },
  { methods: ["POST"], pattern: "/api/v1/rallysafe/campaigns", roles: ESCROW, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/rallysafe/campaigns", roles: ESCROW, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["POST"], pattern: "/api/v1/rallysafe/campaigns/:campaignId/release", roles: ESCROW, ops: false, schoolScoped: true, athleteSelf: false },
  { methods: ["GET"], pattern: "/api/v1/rallysafe/escrow/audit-log", roles: ["COMPLIANCE_OFFICER"], ops: false, schoolScoped: true, athleteSelf: false },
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
  const normalized = parseGatewayStaffRole(role);
  if (normalized === "COMPLIANCE_OFFICER") return [...records];
  if (normalized === "ATHLETE_RECRUIT" && userId) return records.filter((record) => record.athleteId === userId);
  return [];
}

export function consentStatusVerified(status: string | null | undefined): boolean {
  const normalized = (status ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, "_");
  return (
    normalized === "COPPA_FERPA_VERIFIED" ||
    normalized === "VERIFIED" ||
    normalized === "CONSENT_GRANTED"
  );
}

export interface ConsentFactRecord {
  athleteId: string;
  minorSafetyStatus: string;
  athleteAge?: number;
  schoolId?: string;
  consentScope?: readonly string[];
  revokedAt?: string | null;
  expiresAt?: string | null;
  timestamp?: string;
}

export interface ConsentFactContext {
  schoolId: string | null;
  nowMs?: number;
  requiredScope?: string;
}

function consentRecordActive(record: ConsentFactRecord, context: ConsentFactContext | undefined): boolean {
  if (!context) return !record.revokedAt;
  if (!schoolClaimsMatch(context.schoolId, record.schoolId)) return false;
  if (record.revokedAt) return false;
  if (record.expiresAt) {
    const expires = Date.parse(record.expiresAt);
    if (!Number.isFinite(expires) || expires <= (context.nowMs ?? Date.now())) return false;
  }
  const scope = context.requiredScope ?? "Messaging Consent";
  if (!record.consentScope || !record.consentScope.includes(scope)) return false;
  return true;
}

export function messagingFactsFromServer(
  records: readonly ConsentFactRecord[],
  athleteId: string,
  context?: ConsentFactContext,
): { athleteAge: number | null; hasParentalConsent: boolean } {
  const athleteRows = records.filter((record) => record.athleteId === athleteId);
  const schoolRows = context
    ? athleteRows.filter((record) => schoolClaimsMatch(context.schoolId, record.schoolId))
    : athleteRows;
  const timestampsComplete = schoolRows.every((record) => Number.isFinite(record.timestamp ? Date.parse(record.timestamp) : Number.NaN));
  const ordered = timestampsComplete
    ? schoolRows
      .map((record, index) => ({ record, index }))
      .sort((left, right) => {
        const leftTime = Date.parse(left.record.timestamp ?? "");
        const rightTime = Date.parse(right.record.timestamp ?? "");
        if (leftTime !== rightTime) return leftTime - rightTime;
        // Same-ms tie-break: a revoke sorts after a grant so the revoke wins as latest.
        const leftRevoked = left.record.revokedAt ? 1 : 0;
        const rightRevoked = right.record.revokedAt ? 1 : 0;
        if (leftRevoked !== rightRevoked) return leftRevoked - rightRevoked;
        return left.index - right.index;
      })
    : [];
  // Age/consent come only from the latest school-scoped row. Incomplete
  // timestamps across multiple rows fail closed — a stale RAM age-18 must not
  // outrank a later persisted minor attestation. A single incomplete row is
  // the only deterministic latest when ordering is impossible.
  const latest = timestampsComplete
    ? ordered.at(-1)?.record
    : schoolRows.length === 1
      ? schoolRows[0]
      : undefined;
  if (!latest || Boolean(latest.revokedAt) || !consentRecordActive(latest, context)) {
    return { athleteAge: null, hasParentalConsent: false };
  }
  return {
    athleteAge: Number.isInteger(latest.athleteAge) ? latest.athleteAge ?? null : null,
    hasParentalConsent: consentStatusVerified(latest.minorSafetyStatus),
  };
}

export function consentWriteAllowed(
  role: string | null,
  athleteId: string,
  callerUserId: string | null,
  callerSchoolId: string | null,
  athleteSchoolId: string | null,
): boolean {
  const normalized = parseGatewayStaffRole(role);
  if (!athleteId || !callerSchoolId) return false;
  if (normalized === "ATHLETE_RECRUIT") return callerUserId === athleteId;
  if (normalized !== "COMPLIANCE_OFFICER") return false;
  return schoolClaimsMatch(athleteSchoolId, callerSchoolId);
}

export function telemetryReadAllowed(
  role: string | null,
  userId: string | null,
  schoolId: string | null,
  athleteId: string,
  athleteSchoolId: string | null,
): boolean {
  const normalized = parseGatewayStaffRole(role);
  if (!normalized || !userId || !athleteId) return false;
  if (normalized === "ATHLETE_RECRUIT") return userId === athleteId;
  return schoolClaimsMatch(schoolId, athleteSchoolId);
}

/**
 * Hard locks that block CSV overwrite. `schools` backfill is not a hard lock —
 * a first CSV import must not mint a forever self-lock against same-tenant correction.
 */
export function isTrustedDirectoryLockSource(dataSource: string): boolean {
  return dataSource === "cfbd"
    || dataSource === "cfbd_api"
    || dataSource === "sidearm_scrape";
}

export function csvImportDecision(
  programs: readonly { id: string }[],
  coaches: readonly { schoolId: string }[],
  existing: readonly { id: string; dataSource: string }[],
  tenantSchoolId: string | null,
  ops: boolean,
): { ok: boolean; error: string } {
  if (!ops) {
    if (!tenantSchoolId) return { ok: false, error: "TENANT_REQUIRED" };
    const foreignProgram = programs.some((program) => !schoolClaimsMatch(program.id, tenantSchoolId));
    const foreignCoach = coaches.some((coach) => !schoolClaimsMatch(coach.schoolId, tenantSchoolId));
    if (foreignProgram || foreignCoach) return { ok: false, error: "TENANT_MISMATCH" };
  }
  if (programs.length === 0 && coaches.length === 0) return { ok: false, error: "CSV_EMPTY" };
  const trusted = new Set(
    existing
      .filter((program) => isTrustedDirectoryLockSource(program.dataSource))
      .map((program) => normalizeSchoolClaim(program.id))
      .filter((id): id is string => Boolean(id)),
  );
  const hitsTrusted = (raw: string) => {
    const normalized = normalizeSchoolClaim(raw);
    return Boolean(normalized && trusted.has(normalized));
  };
  if (programs.some((program) => hitsTrusted(program.id)) || coaches.some((coach) => hitsTrusted(coach.schoolId))) {
    return { ok: false, error: "TRUSTED_DIRECTORY_LOCKED" };
  }
  return { ok: true, error: "" };
}

export function directorySnapshotForTenant<
  TProgram extends { id: string },
  TCoach extends { schoolId: string; email: string | null; officePhone: string | null },
>(
  programs: readonly TProgram[],
  coaches: readonly TCoach[],
  schoolId: string | null,
): { programs: TProgram[]; coaches: TCoach[] } {
  if (!schoolId) return { programs: [], coaches: [] };
  return {
    programs: programs.filter((program) => schoolClaimsMatch(program.id, schoolId)),
    coaches: coaches
      .filter((coach) => schoolClaimsMatch(coach.schoolId, schoolId))
      .map((coach) => ({ ...coach, email: null, officePhone: null })),
  };
}

/** Bare CFBD digits and `cfbd-<digits>` compare as the same tenant. Other ids stay exact. */
export function normalizeSchoolClaim(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return `cfbd-${trimmed}`;
  const cfbd = /^cfbd-(\d+)$/i.exec(trimmed);
  if (cfbd) return `cfbd-${cfbd[1]}`;
  return trimmed;
}

export function schoolClaimsMatch(left: string | null | undefined, right: string | null | undefined): boolean {
  const normalizedLeft = normalizeSchoolClaim(left);
  const normalizedRight = normalizeSchoolClaim(right);
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
}

export function clearanceCoachAllowed(
  coaches: readonly { coachId: string; schoolId: string }[],
  coachId: string,
  schoolId: string | null,
): boolean {
  if (!schoolId || !coachId) return false;
  return coaches.some((coach) => coach.coachId === coachId && schoolClaimsMatch(coach.schoolId, schoolId));
}

/** Coach callers attribute clearance to their JWT user id. Officers must name a directory coach on the caller school. */
export function clearanceAttribution(
  role: string | null,
  userId: string | null,
  requestedCoachId: string,
  coaches: readonly { coachId: string; schoolId: string }[],
  schoolId: string | null,
): { ok: boolean; coachId: string } {
  const normalized = parseGatewayStaffRole(role);
  if (!userId || !schoolId || !requestedCoachId) return { ok: false, coachId: "" };
  if (normalized === "HEAD_COACH_GM" || normalized === "POSITION_COACH") {
    if (requestedCoachId !== userId) return { ok: false, coachId: "" };
    return { ok: true, coachId: userId };
  }
  if (normalized === "COMPLIANCE_OFFICER") {
    if (!verifiedDirectoryCoach(coaches, requestedCoachId, schoolId)) return { ok: false, coachId: "" };
    return { ok: true, coachId: requestedCoachId };
  }
  return { ok: false, coachId: "" };
}

export function namespaceCsvCoachId(tenantSchoolId: string, coachId: string): string {
  const tenant = normalizeSchoolClaim(tenantSchoolId) ?? tenantSchoolId.trim();
  const bare = coachId.trim();
  if (!tenant || !bare) return "";
  if (bare.startsWith(`${tenant}:`)) return bare;
  return `${tenant}:${bare}`;
}

export function csvCoachPublishAllowed(dataSource: string | null | undefined): boolean {
  return dataSource === "sidearm_scrape" || dataSource === "cfbd";
}

export function csvMintedCoachId(coachId: string): boolean {
  const value = coachId.trim().toLowerCase();
  return value.includes("csv-coach-") || value.startsWith("csv-");
}

export function verifiedDirectoryCoach(
  coaches: readonly { coachId: string; schoolId: string }[],
  coachId: string,
  schoolId: string | null,
): boolean {
  if (csvMintedCoachId(coachId)) return false;
  return clearanceCoachAllowed(coaches, coachId, schoolId);
}

export function webhookFundingAllowed(escrowStatus: string): boolean {
  return escrowStatus === "AWAITING_FUNDING" || escrowStatus === "FUNDED";
}

export function escrowPersistAccepted(persistOk: boolean): boolean {
  return persistOk;
}

const RELEASABLE_ESCROW_STATUSES = new Set(["FUNDED"]);

export function escrowStatusReleasable(escrowStatus: string): boolean {
  return RELEASABLE_ESCROW_STATUSES.has(escrowStatus);
}

export function athleteMessageCoachAllowed(
  coaches: readonly { coachId: string; schoolId: string }[],
  coachId: string,
  athleteSchoolId: string | null,
): boolean {
  return verifiedDirectoryCoach(coaches, coachId, athleteSchoolId);
}

export function releaseMilestoneAllowed(
  campaignId: string,
  milestoneId: string,
  escrowStatus: string,
  heldCents: number,
): boolean {
  if (!escrowStatusReleasable(escrowStatus) || heldCents <= 0) return false;
  return milestoneId === `${campaignId}-pending`;
}

export function athleteCoachBound(
  coaches: readonly { coachId: string; schoolId: string }[],
  coachId: string,
  schoolId: string | null,
): boolean {
  if (!schoolId || !coachId) return false;
  return coaches.some((coach) => coach.coachId === coachId && schoolClaimsMatch(coach.schoolId, schoolId));
}

export function escrowOfficerId(jwtUserId: string | null, bodyOfficerId: unknown): string | null {
  if (!jwtUserId) return null;
  if (typeof bodyOfficerId === "string" && bodyOfficerId.trim() && bodyOfficerId.trim() !== jwtUserId) {
    return null;
  }
  return jwtUserId;
}

export function auditRowsForSchool<T extends { schoolId?: string; school_id?: string }>(
  rows: readonly T[],
  schoolId: string | null,
): T[] {
  if (!schoolId) return [];
  return rows.filter((row) => schoolClaimsMatch(row.schoolId, schoolId) || schoolClaimsMatch(row.school_id, schoolId));
}

export interface TelemetryRecipient {
  role: string | null;
  userId: string | null;
  schoolId: string | null;
  subscribedAthleteId: string;
}

export function telemetryRecipientAllowed(
  recipient: TelemetryRecipient,
  athleteId: string,
  athleteSchoolId: string | null,
): boolean {
  const role = parseGatewayStaffRole(recipient.role);
  if (!role || !recipient.userId || recipient.subscribedAthleteId !== athleteId) return false;
  if (role === "ATHLETE_RECRUIT") return recipient.userId === athleteId;
  if (!recipient.schoolId || !athleteSchoolId) return false;
  return schoolClaimsMatch(recipient.schoolId, athleteSchoolId);
}

export function campaignsForSchool<T>(
  campaigns: readonly T[],
  schoolId: string | null,
): T[] {
  if (!schoolId) return [];
  return campaigns.filter((campaign) => {
    const row = campaign as { schoolId?: string };
    return schoolClaimsMatch(row.schoolId, schoolId);
  });
}

export interface BioscanUpgradeInput {
  pathname: string;
  protocolToken: string;
  queryToken: string;
  role: string | null;
  userId: string | null;
  schoolId?: string | null;
  athleteSchoolId?: string | null;
  verified: boolean;
}

export function authorizeBioscanUpgrade(input: BioscanUpgradeInput): { ok: boolean; status: number } {
  if (input.queryToken) return { ok: false, status: 401 };
  const role = parseGatewayStaffRole(input.role);
  if (!input.protocolToken || !input.verified || !input.userId || !role) {
    return { ok: false, status: 401 };
  }
  const athleteId = input.pathname.split("/").filter(Boolean).at(-1) ?? "";
  if (!athleteId || athleteId === "stream") return { ok: false, status: 403 };
  if (role === "ATHLETE_RECRUIT" && athleteId !== input.userId) {
    return { ok: false, status: 403 };
  }
  if (role === "ATHLETE_RECRUIT") return { ok: true, status: 101 };
  if (role !== "HEAD_COACH_GM" && role !== "POSITION_COACH" && role !== "COMPLIANCE_OFFICER") {
    return { ok: false, status: 403 };
  }
  if (!schoolClaimsMatch(input.schoolId, input.athleteSchoolId)) {
    return { ok: false, status: 403 };
  }
  return { ok: true, status: 101 };
}

export function bioscanUpgradeLogPath(rawUrl: string): string {
  return (rawUrl.split("?")[0] || "/api/v1/bioscan/stream").replace(/\/+$/, "") || "/api/v1/bioscan/stream";
}

export function campaignReleaseAllowed(campaignSchoolId: string | undefined, jwtSchoolId: string | null): boolean {
  if (!jwtSchoolId || !campaignSchoolId) return false;
  return schoolClaimsMatch(campaignSchoolId, jwtSchoolId);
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

  if (policy.schoolScoped) {
    if (!principal.schoolId) {
      return deny(403, "TENANT_REQUIRED", "A server-set school_id claim is required.");
    }
    const claimedSchools = schoolClaims(req);
    if (claimedSchools.some((school) => !schoolClaimsMatch(school, principal.schoolId))) {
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

  if (path === "/api/messages/send" && principal.role === "ATHLETE_RECRUIT") {
    const coachId = textField(bodyRecord(req).coach_id) || textField(bodyRecord(req).coachId);
    if (!coachId) {
      return deny(403, "COACH_UNBOUND", "Athlete messages require a coach bound to the caller school.");
    }
  }

  if (path === "/api/v1/compliance/messaging-clearance") {
    const coachId = textField(bodyRecord(req).coachId) || textField(bodyRecord(req).coach_id);
    if (!coachId) {
      return deny(403, "COACH_UNBOUND", "Clearance requires a coach id bound to the caller school.");
    }
    if (principal.role !== "COMPLIANCE_OFFICER" && coachId !== principal.userId) {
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
