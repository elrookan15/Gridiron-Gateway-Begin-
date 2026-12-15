import type {
  ClearanceStatus,
  ComplianceAuditLog,
  ComplianceAuditPersistInput,
  ComplianceAuditPersistResult,
  ComplianceEvaluation,
  ComplianceGateDispatchRequest,
  NcaaClearanceRequest,
  NcaaRecruitingPeriod,
} from "./types";

export interface RecruitingPeriodRow {
  id: string;
  sport: string;
  division: string;
  period_type: "quiet" | "dead" | "contact" | "evaluation";
  applies_to_class_year: "junior" | "senior" | "transfer_portal" | "all";
  contact_methods_allowed: Array<"written" | "electronic" | "call" | "in_person">;
  start_date: string; // ISO String
  end_date: string;   // ISO String
  season_year: number;
  source_citation: string;
  created_by: string;
  updated_at: string;
}

export interface MessageSendAttemptRow {
  id: string;
  coach_id: string;
  recruit_id: string;
  attempted_at: string;
  decision: "allowed" | "blocked" | "error";
  matched_period_id: string | null;
  period_type_at_attempt: string | null;
  contact_method: string;
  message_id: string | null;
  reason: string;
  source_citation?: string;
  school_id?: string;
}

export interface CoachRecord {
  id: string;
  name: string;
  school: string;
  division: string;
}

export interface RecruitRecord {
  id: string;
  name: string;
  class_year: "junior" | "senior" | "transfer_portal";
  high_school: string;
  state: string;
  division_target: string;
}

// In-Memory Database Stores for Server
export const COACHES_DB: Record<string, CoachRecord> = {
  "cch_fbs_freeman": {
    id: "cch_fbs_freeman",
    name: "Coach Marcus Freeman",
    school: "Notre Dame",
    division: "FBS"
  },
  "cch_fcs_taylor": {
    id: "cch_fcs_taylor",
    name: "Coach Tim Taylor",
    school: "South Dakota State",
    division: "FCS"
  },
  "cch_naia_miller": {
    id: "cch_naia_miller",
    name: "Coach Greg Miller",
    school: "Morningside University",
    division: "NAIA"
  }
};

export const RECRUITS_DB: Record<string, RecruitRecord> = {
  "rec_jr_hunter": {
    id: "rec_jr_hunter",
    name: "Travis Hunter Jr.",
    class_year: "junior",
    high_school: "Collins Hill HS",
    state: "GA",
    division_target: "FBS"
  },
  "rec_sr_manning": {
    id: "rec_sr_manning",
    name: "Arch Manning Jr.",
    class_year: "senior",
    high_school: "Isidore Newman",
    state: "LA",
    division_target: "FBS"
  },
  "rec_portal_nelson": {
    id: "rec_portal_nelson",
    name: "Malachi Nelson",
    class_year: "transfer_portal",
    high_school: "USC Transfer",
    state: "CA",
    division_target: "FBS"
  }
};

function seedPeriod(
  id: string,
  division: string,
  period_type: RecruitingPeriodRow["period_type"],
  start_date: string,
  end_date: string,
  methods: RecruitingPeriodRow["contact_methods_allowed"],
  citation: string,
): RecruitingPeriodRow {
  return {
    id,
    sport: "football",
    division,
    period_type,
    applies_to_class_year: "all",
    contact_methods_allowed: methods,
    start_date,
    end_date,
    season_year: 2026,
    source_citation: citation,
    created_by: "admin_compliance_01",
    updated_at: "2026-08-01T00:00:00.000Z",
  };
}

const ELECTRONIC_WRITTEN: RecruitingPeriodRow["contact_methods_allowed"] = ["electronic", "written"];
const FULL_CONTACT: RecruitingPeriodRow["contact_methods_allowed"] = ["electronic", "written", "call", "in_person"];
const DEAD_METHODS: RecruitingPeriodRow["contact_methods_allowed"] = [];

/** Data-driven calendar across FBS/FCS/DII/DIII/NAIA/JUCO. Unknown divisions fail closed. */
export let RECRUITING_PERIODS_DB: RecruitingPeriodRow[] = [
  seedPeriod("PER-2026-FB-FBS-QUIET-AUG", "FBS", "quiet", "2026-08-01T00:00:00.000Z", "2026-08-31T23:59:59.000Z", ELECTRONIC_WRITTEN, "NCAA Div I Bylaw 13.17.4 - August Quiet Period"),
  seedPeriod("PER-2026-FB-FBS-CONTACT-DEC", "FBS", "contact", "2026-12-01T00:00:00.000Z", "2026-12-20T23:59:59.000Z", FULL_CONTACT, "NCAA Div I Football Contact Period Bylaw 13.17.4.1"),
  seedPeriod("PER-2026-FB-FBS-DEAD-POST", "FBS", "dead", "2026-12-21T00:00:00.000Z", "2027-01-31T23:59:59.000Z", DEAD_METHODS, "NCAA Div I Football Dead Period after December contact window"),
  seedPeriod("PER-2026-FB-FCS-CONTACT-DEC", "FCS", "contact", "2026-12-01T00:00:00.000Z", "2026-12-20T23:59:59.000Z", FULL_CONTACT, "NCAA FCS football contact calendar"),
  seedPeriod("PER-2026-FB-FCS-DEAD-POST", "FCS", "dead", "2026-12-21T00:00:00.000Z", "2027-01-31T23:59:59.000Z", DEAD_METHODS, "NCAA FCS football dead period"),
  seedPeriod("PER-2026-FB-DII-CONTACT-DEC", "DII", "contact", "2026-12-01T00:00:00.000Z", "2026-12-20T23:59:59.000Z", FULL_CONTACT, "NCAA DII football contact calendar"),
  seedPeriod("PER-2026-FB-DII-DEAD-POST", "DII", "dead", "2026-12-21T00:00:00.000Z", "2027-01-31T23:59:59.000Z", DEAD_METHODS, "NCAA DII football dead period"),
  seedPeriod("PER-2026-FB-DIII-CONTACT-DEC", "DIII", "contact", "2026-12-01T00:00:00.000Z", "2026-12-20T23:59:59.000Z", FULL_CONTACT, "NCAA DIII football contact calendar"),
  seedPeriod("PER-2026-FB-DIII-DEAD-POST", "DIII", "dead", "2026-12-21T00:00:00.000Z", "2027-01-31T23:59:59.000Z", DEAD_METHODS, "NCAA DIII football dead period"),
  seedPeriod("PER-2026-FB-NAIA-CONTACT-DEC", "NAIA", "contact", "2026-12-01T00:00:00.000Z", "2026-12-20T23:59:59.000Z", FULL_CONTACT, "NAIA football contact calendar"),
  seedPeriod("PER-2026-FB-NAIA-DEAD-POST", "NAIA", "dead", "2026-12-21T00:00:00.000Z", "2027-01-31T23:59:59.000Z", DEAD_METHODS, "NAIA football dead period"),
  seedPeriod("PER-2026-FB-JUCO-CONTACT-DEC", "JUCO", "contact", "2026-12-01T00:00:00.000Z", "2026-12-20T23:59:59.000Z", FULL_CONTACT, "NJCAA football contact calendar"),
  seedPeriod("PER-2026-FB-JUCO-DEAD-POST", "JUCO", "dead", "2026-12-21T00:00:00.000Z", "2027-01-31T23:59:59.000Z", DEAD_METHODS, "NJCAA football dead period"),
];

export let MESSAGE_SEND_ATTEMPTS_DB: MessageSendAttemptRow[] = [];
export let MESSAGES_DB: Array<{ id: string; send_attempt_id: string; coach_id: string; recruit_id: string; text: string; sent_at: string }> = [];

export function resetPeriodsDb(customPeriods?: RecruitingPeriodRow[]) {
  if (customPeriods) {
    RECRUITING_PERIODS_DB = [...customPeriods];
    return;
  }
  RECRUITING_PERIODS_DB = [
    seedPeriod("PER-2026-FB-FBS-QUIET-AUG", "FBS", "quiet", "2026-08-01T00:00:00.000Z", "2026-08-31T23:59:59.000Z", ELECTRONIC_WRITTEN, "NCAA Div I Bylaw 13.17.4 - August Quiet Period"),
  ];
}

/**
 * Deterministic audit hash (FNV-1a, two 32-bit lanes) over the canonical
 * facts of a send attempt. Synchronous (no Web Crypto), stable across
 * replays of the same attempt, and collision-safe for audit rows.
 */
function auditHash(
  coachId: string,
  recruitId: string,
  contactMethod: string,
  decision: MessageSendAttemptRow["decision"],
  periodId: string | null,
  reason: string,
): string {
  const canonical = `${coachId}|${recruitId}|${contactMethod}|${decision}|${periodId ?? "none"}|${reason}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i++) {
    const c = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((c + i) & 0xff), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`.slice(0, 12);
}

/**
 * Single choke point for audit writes. Identical facts deterministically
 * produce identical IDs (attempt timestamp embedded, no Math.random), and
 * every branch of evaluateComplianceGate records through this one helper so
 * audit fields can never silently fork between branches.
 */
function recordAttempt(
  row: Omit<MessageSendAttemptRow, "id">,
  writeAuditLog: boolean,
  schoolId?: string,
): string | undefined {
  if (!writeAuditLog) return undefined;
  const id = `LOG-${new Date(row.attempted_at).getTime()}-${auditHash(
    row.coach_id,
    row.recruit_id,
    row.contact_method,
    row.decision,
    row.matched_period_id,
    row.reason,
  )}`;
  MESSAGE_SEND_ATTEMPTS_DB.unshift({ ...row, id, school_id: schoolId });
  return id;
}

export function evaluateComplianceGate(params: {
  coach_id: string;
  recruit_id: string;
  contact_method: string;
  override_timestamp?: string;
  writeAuditLog: boolean;
  message_text?: string;
  raw_request_body?: Record<string, unknown>;
  school_id?: string;
  verifiedActor?: {
    coachId: string;
    recruitId: string;
    division: string;
    classYear: "junior" | "senior" | "transfer_portal" | "unverified";
  };
}): {
  httpStatus: number;
  decision: "allowed" | "blocked" | "error";
  matched_period_id: string | null;
  period_type_at_attempt: string | null;
  contact_method: string;
  reason: string;
  source_citation?: string;
  audit_log_id?: string;
  message_id?: string;
} {
  const { coach_id, recruit_id, contact_method, override_timestamp, writeAuditLog, message_text, school_id, verifiedActor } = params;

  // 1. Fixture rows stay authoritative for fixture ids. A JWT-bound actor may
  // stand in only when its ids match the request, so real user ids are not
  // rejected as missing fixture coaches.
  const fixtureCoach = COACHES_DB[coach_id];
  const fixtureRecruit = RECRUITS_DB[recruit_id];
  const actorMatches = verifiedActor
    && verifiedActor.coachId === coach_id
    && verifiedActor.recruitId === recruit_id
    && verifiedActor.division.length > 0;
  const coach = fixtureCoach ?? (actorMatches
    ? { id: coach_id, name: coach_id, school: school_id ?? "", division: verifiedActor.division }
    : undefined);
  const recruit = fixtureRecruit ?? (actorMatches
    ? {
      id: recruit_id,
      name: recruit_id,
      class_year: verifiedActor.classYear === "unverified" ? "junior" : verifiedActor.classYear,
      high_school: "",
      state: "",
      division_target: verifiedActor.division,
    }
    : undefined);

  const now = override_timestamp ? new Date(override_timestamp) : new Date();
  const attemptTimestampStr = now.toISOString();

  if (!coach) {
    const errorReason = `Coach record '${coach_id}' not found in database.`;
    const auditId = recordAttempt({
      coach_id,
      recruit_id,
      attempted_at: attemptTimestampStr,
      decision: "error",
      matched_period_id: null,
      period_type_at_attempt: null,
      contact_method,
      message_id: null,
      reason: errorReason,
    }, writeAuditLog, school_id);
    return {
      httpStatus: 403,
      decision: "error",
      matched_period_id: null,
      period_type_at_attempt: null,
      contact_method,
      reason: errorReason,
      audit_log_id: auditId,
    };
  }

  if (!recruit) {
    const errorReason = `Recruit record '${recruit_id}' not found in database.`;
    const auditId = recordAttempt({
      coach_id,
      recruit_id,
      attempted_at: attemptTimestampStr,
      decision: "error",
      matched_period_id: null,
      period_type_at_attempt: null,
      contact_method,
      message_id: null,
      reason: errorReason,
    }, writeAuditLog, school_id);
    return {
      httpStatus: 403,
      decision: "error",
      matched_period_id: null,
      period_type_at_attempt: null,
      contact_method,
      reason: errorReason,
      audit_log_id: auditId,
    };
  }

  // 2. Query recruiting_periods database table
  const matchedRows = RECRUITING_PERIODS_DB.filter((row) => {
    if (row.sport !== "football") return false;
    if (row.division !== coach.division) return false;
    const classUnverified = verifiedActor?.classYear === "unverified" && !fixtureRecruit;
    const appliesToClass = classUnverified
      ? row.applies_to_class_year === "all"
      : row.applies_to_class_year === "all" || row.applies_to_class_year === recruit.class_year;
    if (!appliesToClass) return false;

    const start = new Date(row.start_date);
    const end = new Date(row.end_date);
    return now >= start && now <= end;
  });

  // 3. Fail-Closed Logic Evaluation
  if (matchedRows.length === 0) {
    const errorReason = `FAIL-CLOSED: No active recruiting_periods row found in calendar database for sport=football, division=${coach.division}, class_year=${recruit.class_year} at ${attemptTimestampStr}. Messaging blocked by default safety gate.`;
    const auditId = recordAttempt({
      coach_id,
      recruit_id,
      attempted_at: attemptTimestampStr,
      decision: "error",
      matched_period_id: null,
      period_type_at_attempt: null,
      contact_method,
      message_id: null,
      reason: errorReason,
    }, writeAuditLog, school_id);
    return {
      httpStatus: 403,
      decision: "error",
      matched_period_id: null,
      period_type_at_attempt: null,
      contact_method,
      reason: errorReason,
      audit_log_id: auditId,
    };
  }

  if (matchedRows.length > 1) {
    const errorReason = `FAIL-CLOSED: Conflicting/Overlapping recruiting_periods rows (${matchedRows.map((r) => r.id).join(", ")}) matched division=${coach.division} at ${attemptTimestampStr}. Data-entry conflict detected. Blocked for compliance audit.`;
    const auditId = recordAttempt({
      coach_id,
      recruit_id,
      attempted_at: attemptTimestampStr,
      decision: "error",
      matched_period_id: null,
      period_type_at_attempt: "CONFLICT_ERROR",
      contact_method,
      message_id: null,
      reason: errorReason,
    }, writeAuditLog, school_id);
    return {
      httpStatus: 403,
      decision: "error",
      matched_period_id: null,
      period_type_at_attempt: "CONFLICT_ERROR",
      contact_method,
      reason: errorReason,
      audit_log_id: auditId,
    };
  }

  // Exactly 1 matched row
  const period = matchedRows[0];
  const allowedMethods = period.contact_methods_allowed as readonly string[];
  const isMethodAllowed =
    allowedMethods.includes(contact_method) && period.period_type !== "dead";

  if (!isMethodAllowed) {
    const blockReason = `Blocked by NCAA ${period.period_type.toUpperCase()} period rule (${period.id}). Contact method '${contact_method}' not permitted under allowed methods: [${period.contact_methods_allowed.join(", ")}].`;
    const auditId = recordAttempt({
      coach_id,
      recruit_id,
      attempted_at: attemptTimestampStr,
      decision: "blocked",
      matched_period_id: period.id,
      period_type_at_attempt: period.period_type,
      contact_method,
      message_id: null,
      reason: blockReason,
      source_citation: period.source_citation,
    }, writeAuditLog, school_id);
    return {
      httpStatus: 403,
      decision: "blocked",
      matched_period_id: period.id,
      period_type_at_attempt: period.period_type,
      contact_method,
      reason: blockReason,
      source_citation: period.source_citation,
      audit_log_id: auditId,
    };
  }

  // Allowed Send
  const messageId = writeAuditLog
    ? `MSG-${now.getTime()}-${auditHash(coach_id, recruit_id, contact_method, "allowed", period.id, "message-write")}`
    : null;

  const auditId = recordAttempt({
    coach_id,
    recruit_id,
    attempted_at: attemptTimestampStr,
    decision: "allowed",
    matched_period_id: period.id,
    period_type_at_attempt: period.period_type,
    contact_method,
    message_id: messageId,
    reason: `Message send authorized under active ${period.period_type.toUpperCase()} period (${period.id}).`,
    source_citation: period.source_citation,
  }, writeAuditLog, school_id);

  if (writeAuditLog && auditId && messageId) {
    MESSAGES_DB.unshift({
      id: messageId,
      send_attempt_id: auditId,
      coach_id,
      recruit_id,
      text: message_text || "Automated test message",
      sent_at: attemptTimestampStr,
    });
  }

  return {
    httpStatus: 200,
    decision: "allowed",
    matched_period_id: period.id,
    period_type_at_attempt: period.period_type,
    contact_method,
    reason: `Authorized under active ${period.period_type.toUpperCase()} period.`,
    source_citation: period.source_citation,
    audit_log_id: auditId,
    message_id: messageId || undefined,
  };
}

/** Strict inducement dictionary (word boundaries prevent partial matches). */
const INDUCEMENT_PATTERNS: readonly RegExp[] = [
  /\b(guaranteed cash)\b/i,
  /\b(pay for play)\b/i,
  /\b(car deal)\b/i,
  /\b(signing bonus)\b/i,
  /\b(free housing)\b/i,
];

export const NCAA_INDUCEMENT_PATTERNS = INDUCEMENT_PATTERNS;

export const COMPLIANCE_AUDIT_LEDGER: ComplianceAuditLog[] = [];

const AUDIT_LEDGER_FAILURE: ComplianceEvaluation = {
  isCleared: false,
  status: "BLOCKED_AUDIT_LEDGER",
  flaggedKeywords: [],
  reason: "SYSTEM FAILURE: Unable to record mandatory compliance audit log.",
};

export type ComplianceAuditPersister = (
  input: ComplianceAuditPersistInput,
) => Promise<ComplianceAuditPersistResult>;

let remoteAuditPersister: ComplianceAuditPersister | null = null;

/** Register the server Postgres writer. SPA must not call this. */
export function setComplianceAuditPersister(persister: ComplianceAuditPersister | null): void {
  remoteAuditPersister = persister;
}

export function resetComplianceAuditLedger(): void {
  COMPLIANCE_AUDIT_LEDGER.length = 0;
}

const CALENDAR_METHODS: Record<
  NcaaRecruitingPeriod,
  ReadonlySet<"electronic" | "written" | "call" | "in_person">
> = {
  DEAD: new Set(),
  QUIET: new Set(["electronic", "written"]),
  EVALUATION: new Set(["electronic", "written"]),
  CONTACT: new Set(["electronic", "written", "call", "in_person"]),
};

/**
 * Deterministic calendar evaluator.
 * Production must ingest the official NCAA calendar JSON for the season year.
 * MVP heuristic: Dec 15–Jan 15 DEAD, Apr 15–May 31 EVALUATION, else CONTACT.
 */
export const getCurrentNcaaPeriod = (evalDate: Date = new Date()): NcaaRecruitingPeriod => {
  const month = evalDate.getMonth();
  const date = evalDate.getDate();

  if (month === 11 && date >= 15) return "DEAD";
  if (month === 0 && date <= 15) return "DEAD";
  if ((month === 3 && date >= 15) || month === 4) return "EVALUATION";
  return "CONTACT";
};

export const scanForInducements = (message: string): string[] => {
  return INDUCEMENT_PATTERNS.map((pattern) => {
    const match = message.match(pattern);
    return match ? match[0].toLowerCase() : null;
  }).filter((match): match is string => match !== null);
};

/**
 * Deterministic messaging gate (pure). Import for unit tests and Edge math.
 * Dispatch / send paths MUST use `executeAndLogComplianceGate` — a CLEARED
 * result with no `compliance_audit_logs` row is not NCAA-defensible.
 * Order: minor consent → DEAD calendar → inducement dictionary → CLEARED.
 */
export const evaluateMessagingClearance = (
  athleteAge: number,
  hasParentalConsent: boolean,
  messagePayload: string,
  evalDate: Date = new Date(),
): ComplianceEvaluation => {
  if (athleteAge < 18 && !hasParentalConsent) {
    return {
      isCleared: false,
      status: "BLOCKED_MINOR_CONSENT",
      flaggedKeywords: [],
      reason: "Athlete is under 18 and lacks registered parent/guardian consent.",
    };
  }

  const activePeriod = getCurrentNcaaPeriod(evalDate);
  if (activePeriod === "DEAD") {
    return {
      isCleared: false,
      status: "BLOCKED_CALENDAR",
      flaggedKeywords: [],
      reason: "Active NCAA Dead Period. In-person contact and digital messaging restricted.",
    };
  }

  const flagged = scanForInducements(messagePayload);
  if (flagged.length > 0) {
    return {
      isCleared: false,
      status: "BLOCKED_INDUCEMENT",
      flaggedKeywords: flagged,
      reason: "Prohibited inducement language detected in payload.",
    };
  }

  return {
    isCleared: true,
    status: "CLEARED",
    flaggedKeywords: [],
    reason: "Action complies with calendar, consent, and language parameters.",
  };
};

function periodToEvalDate(period: NcaaRecruitingPeriod): Date {
  if (period === "DEAD") return new Date(2026, 11, 20);
  if (period === "EVALUATION") return new Date(2026, 4, 20);
  return new Date(2026, 5, 15);
}

function recordClearanceAudit(
  request: Pick<NcaaClearanceRequest, "schoolId" | "coachId" | "athleteId" | "actionType">,
  evaluation: ComplianceEvaluation,
): ComplianceAuditLog {
  const row: ComplianceAuditLog = {
    id: `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    schoolId: request.schoolId,
    coachId: request.coachId,
    athleteId: request.athleteId,
    actionType: request.actionType,
    clearanceStatus: evaluation.status,
    notes: evaluation.reason,
    flaggedKeywords: [...evaluation.flaggedKeywords],
    createdAt: new Date().toISOString(),
  };
  COMPLIANCE_AUDIT_LEDGER.unshift(row);
  return row;
}

/**
 * Production dispatch gate. Evaluates, then persists to the immutable ledger
 * BEFORE returning clearance. Ledger failure revokes clearance (fail-closed).
 */
export const executeAndLogComplianceGate = async (
  request: ComplianceGateDispatchRequest,
): Promise<ComplianceEvaluation> => {
  const evaluation = evaluateMessagingClearance(
    request.athleteAge,
    request.hasParentalConsent,
    request.messagePayload,
    request.evalDate ? new Date(request.evalDate) : new Date(),
  );

  if (remoteAuditPersister) {
    try {
      const remote = await remoteAuditPersister({
        schoolId: request.schoolId,
        coachId: request.coachId,
        athleteId: request.athleteId,
        actionType: request.actionType,
        evaluation,
      });
      if (!remote.ok) {
        const failure = { ...AUDIT_LEDGER_FAILURE };
        recordClearanceAudit(request, failure);
        return failure;
      }
      const logged: ComplianceEvaluation = { ...evaluation, auditLogId: remote.id };
      recordClearanceAudit(request, logged);
      return logged;
    } catch {
      const failure = { ...AUDIT_LEDGER_FAILURE };
      recordClearanceAudit(request, failure);
      return failure;
    }
  }

  const isProd = typeof process !== "undefined" && process.env.NODE_ENV === "production";
  if (isProd) {
    const failure = { ...AUDIT_LEDGER_FAILURE };
    recordClearanceAudit(request, failure);
    return failure;
  }

  const memoryRow = recordClearanceAudit(request, evaluation);
  return { ...evaluation, auditLogId: memoryRow.id };
};

/**
 * Dashboard/request adapter. Delegates to `evaluateMessagingClearance`, then
 * applies contact-method restrictions for QUIET / EVALUATION / DEAD (`NcaaClearanceRequest.period`).
 */
export function evaluateNcaaClearance(
  request: NcaaClearanceRequest,
  writeAuditLog = true,
): ComplianceEvaluation {
  let evaluation = evaluateMessagingClearance(
    request.recruitAge,
    request.hasParentalConsent,
    request.messagePayload,
    periodToEvalDate(request.period),
  );

  if (evaluation.isCleared && !CALENDAR_METHODS[request.period].has(request.contactMethod)) {
    const allowed = [...CALENDAR_METHODS[request.period]].join(", ") || "none";
    evaluation = {
      isCleared: false,
      status: "BLOCKED_CALENDAR",
      flaggedKeywords: [],
      reason: `NCAA ${request.period} period does not permit '${request.contactMethod}'. Allowed methods: [${allowed}].`,
    };
  }

  if (writeAuditLog) {
    recordClearanceAudit(request, evaluation);
  }

  return evaluation;
}

export function mapMonthToNcaaPeriod(
  month: "august" | "september" | "december" | "may",
): NcaaRecruitingPeriod {
  if (month === "september") return "DEAD";
  if (month === "december") return "CONTACT";
  if (month === "may") return "EVALUATION";
  return "QUIET";
}

export function clearanceHttpStatus(status: ClearanceStatus): number {
  return status === "CLEARED" ? 200 : 403;
}
