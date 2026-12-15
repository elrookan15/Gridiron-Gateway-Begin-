/**
 * Server-only RallySafe Express campaign Postgres writers/readers.
 * Distinct from SPA `nil_transactions` athlete ledger.
 */
import type { ClearinghouseStatus, NilRegulatoryPlane } from "../types";
import { getServiceRoleClient, type PersistResult } from "./supabaseAdmin";

export interface EscrowCampaignRecord {
  campaignId: string;
  sponsorId: string;
  athleteId: string;
  amountUsdCents: number;
  amountUsdFormatted: string;
  milestoneConditions: unknown[];
  stripeClientSecret: string;
  escrowStatus: string;
  created_at: string;
  title?: string;
  sponsor?: string;
  athlete?: string;
  disbursedCents?: number;
  heldCents?: number;
  complianceStatus?: string;
  id?: string;
  clearinghouseStatus: ClearinghouseStatus;
  stripeMilestoneVerified: boolean;
  athleteInTransferPortal: boolean;
  regulatoryPlane: NilRegulatoryPlane;
  schoolId?: string;
  rowVersion?: number;
}

function toRow(c: EscrowCampaignRecord): Record<string, unknown> {
  return {
    campaign_id: c.campaignId,
    sponsor_id: c.sponsorId,
    athlete_id: c.athleteId,
    amount_usd_cents: c.amountUsdCents,
    amount_usd_formatted: c.amountUsdFormatted,
    milestone_conditions: c.milestoneConditions ?? [],
    stripe_client_secret: c.stripeClientSecret,
    escrow_status: c.escrowStatus,
    title: c.title ?? null,
    sponsor: c.sponsor ?? null,
    athlete: c.athlete ?? null,
    disbursed_cents: c.disbursedCents ?? 0,
    held_cents: c.heldCents ?? 0,
    compliance_status: c.complianceStatus ?? null,
    clearinghouse_status: c.clearinghouseStatus,
    stripe_milestone_verified: c.stripeMilestoneVerified,
    athlete_in_transfer_portal: c.athleteInTransferPortal,
    regulatory_plane: c.regulatoryPlane,
    school_id: c.schoolId ?? null,
    created_at: c.created_at,
    updated_at: new Date().toISOString(),
    row_version: (c.rowVersion ?? 1) + 1,
  };
}

function fromRow(row: Record<string, unknown>): EscrowCampaignRecord {
  return {
    id: String(row.campaign_id),
    campaignId: String(row.campaign_id),
    sponsorId: String(row.sponsor_id),
    athleteId: String(row.athlete_id),
    amountUsdCents: Number(row.amount_usd_cents) || 0,
    amountUsdFormatted: String(row.amount_usd_formatted),
    milestoneConditions: Array.isArray(row.milestone_conditions)
      ? row.milestone_conditions
      : [],
    stripeClientSecret: String(row.stripe_client_secret ?? ""),
    escrowStatus: String(row.escrow_status),
    created_at: String(row.created_at),
    title: row.title != null ? String(row.title) : undefined,
    sponsor: row.sponsor != null ? String(row.sponsor) : undefined,
    athlete: row.athlete != null ? String(row.athlete) : undefined,
    disbursedCents: Number(row.disbursed_cents) || 0,
    heldCents: Number(row.held_cents) || 0,
    complianceStatus:
      row.compliance_status != null ? String(row.compliance_status) : undefined,
    clearinghouseStatus: row.clearinghouse_status as ClearinghouseStatus,
    stripeMilestoneVerified: Boolean(row.stripe_milestone_verified),
    athleteInTransferPortal: Boolean(row.athlete_in_transfer_portal),
    regulatoryPlane: row.regulatory_plane as NilRegulatoryPlane,
    schoolId: typeof row.school_id === "string" ? row.school_id : undefined,
    rowVersion: Number(row.row_version) || 1,
  };
}

export async function persistEscrowCampaign(
  campaign: EscrowCampaignRecord,
): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return {
      ok: false,
      upserted: 0,
      error: "SUPABASE_SERVICE_ROLE_KEY unset — escrow RAM only.",
    };
  }

  const current = await client
    .from("rallysafe_escrow_campaigns")
    .select("escrow_status, row_version, amount_usd_cents, clearinghouse_status, disbursed_cents")
    .eq("campaign_id", campaign.campaignId)
    .maybeSingle();
  if (current.error) return { ok: false, upserted: 0, error: current.error.message };
  if (current.data?.escrow_status === "RELEASED" && campaign.escrowStatus !== "RELEASED") {
    return { ok: false, upserted: 0, error: "ESCROW_RELEASED_GUARD" };
  }
  if (!current.data) {
    const inserted = await client.from("rallysafe_escrow_campaigns").insert({ ...toRow(campaign), row_version: 1 });
    if (inserted.error) return { ok: false, upserted: 0, error: inserted.error.message };
    return { ok: true, upserted: 1 };
  }
  const expectedVersion = campaign.rowVersion ?? Number(current.data.row_version) ?? 1;
  if (Number(current.data.row_version) !== expectedVersion) {
    return { ok: false, upserted: 0, error: "ESCROW_VERSION_CONFLICT" };
  }
  if (
    Number(current.data.amount_usd_cents) !== campaign.amountUsdCents ||
    String(current.data.clearinghouse_status) !== campaign.clearinghouseStatus ||
    Number(current.data.disbursed_cents) !== (campaign.disbursedCents ?? 0)
  ) {
    return { ok: false, upserted: 0, error: "ESCROW_STALE_SNAPSHOT" };
  }
  const { data, error } = await client
    .from("rallysafe_escrow_campaigns")
    .update(toRow({ ...campaign, rowVersion: expectedVersion }))
    .eq("campaign_id", campaign.campaignId)
    .eq("row_version", expectedVersion)
    .neq("escrow_status", "RELEASED")
    .select("campaign_id");
  if (error) return { ok: false, upserted: 0, error: error.message };
  if (!data || data.length !== 1) return { ok: false, upserted: 0, error: "ESCROW_VERSION_CONFLICT" };
  return { ok: true, upserted: 1 };
}

/** Webhook apply updates only milestone and funding status, guarded by the row version. */
export async function persistEscrowWebhookApply(
  campaign: EscrowCampaignRecord,
  nextStatus: "FUNDED" | null,
): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — webhook apply was not persisted." };
  }
  const current = await client
    .from("rallysafe_escrow_campaigns")
    .select("escrow_status, row_version, amount_usd_cents, clearinghouse_status, disbursed_cents")
    .eq("campaign_id", campaign.campaignId)
    .maybeSingle();
  if (current.error) return { ok: false, upserted: 0, error: current.error.message };
  if (!current.data) return { ok: false, upserted: 0, error: "ESCROW_CAMPAIGN_MISSING" };
  if (current.data.escrow_status === "RELEASED") {
    return { ok: false, upserted: 0, error: "ESCROW_RELEASED_GUARD" };
  }
  const expectedVersion = Number(current.data.row_version) || 1;
  const patch: Record<string, unknown> = {
    stripe_milestone_verified: true,
    row_version: expectedVersion + 1,
    updated_at: new Date().toISOString(),
  };
  if (nextStatus) patch.escrow_status = nextStatus;
  const { data, error } = await client
    .from("rallysafe_escrow_campaigns")
    .update(patch)
    .eq("campaign_id", campaign.campaignId)
    .eq("row_version", expectedVersion)
    .eq("amount_usd_cents", campaign.amountUsdCents)
    .eq("clearinghouse_status", current.data.clearinghouse_status)
    .eq("disbursed_cents", current.data.disbursed_cents)
    .neq("escrow_status", "RELEASED")
    .select("campaign_id");
  if (error) return { ok: false, upserted: 0, error: error.message };
  if (!data || data.length !== 1) return { ok: false, upserted: 0, error: "ESCROW_VERSION_CONFLICT" };
  return { ok: true, upserted: 1 };
}

/** Compare-and-set: release only a FUNDED campaign that still holds funds. */
export async function claimEscrowRelease(
  campaign: EscrowCampaignRecord,
): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return {
      ok: false,
      upserted: 0,
      error: "SUPABASE_SERVICE_ROLE_KEY unset — escrow release was not persisted.",
    };
  }
  const { data, error } = await client
    .from("rallysafe_escrow_campaigns")
    .update({
      escrow_status: "RELEASED",
      disbursed_cents: campaign.disbursedCents ?? 0,
      held_cents: 0,
      updated_at: new Date().toISOString(),
    })
    .eq("campaign_id", campaign.campaignId)
    .eq("escrow_status", "FUNDED")
    .eq("held_cents", campaign.heldCents ?? 0)
    .eq("amount_usd_cents", campaign.amountUsdCents)
    .eq("clearinghouse_status", "CLEARED")
    .eq("stripe_milestone_verified", true)
    .eq("school_id", campaign.schoolId ?? "")
    .gt("held_cents", 0)
    .select("campaign_id");
  if (error) return { ok: false, upserted: 0, error: error.message };
  if (!data || data.length !== 1) {
    return { ok: false, upserted: 0, error: "ESCROW_RELEASE_CONFLICT" };
  }
  return { ok: true, upserted: 1 };
}

export async function claimStripeEvent(
  eventId: string,
): Promise<PersistResult & { replay?: boolean; inflight?: boolean }> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — webhook event was not claimed." };
  }
  const inserted = await client.from("rallysafe_stripe_events").insert({
    event_id: eventId,
    apply_status: "applying",
  });
  if (!inserted.error) return { ok: true, upserted: 1, replay: false, inflight: false };
  const duplicate = inserted.error.code === "23505" || /duplicate|unique/i.test(inserted.error.message);
  if (!duplicate) return { ok: false, upserted: 0, error: inserted.error.message };
  const existing = await client
    .from("rallysafe_stripe_events")
    .select("apply_status")
    .eq("event_id", eventId)
    .maybeSingle();
  if (existing.error) return { ok: false, upserted: 0, error: existing.error.message };
  if (existing.data?.apply_status === "applied") return { ok: true, upserted: 0, replay: true, inflight: false };
  return { ok: true, upserted: 0, replay: false, inflight: true };
}

export async function finishStripeEvent(eventId: string): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — webhook event was not persisted." };
  }
  const { data, error } = await client
    .from("rallysafe_stripe_events")
    .update({ apply_status: "applied" })
    .eq("event_id", eventId)
    .eq("apply_status", "applying")
    .select("event_id");
  if (error) return { ok: false, upserted: 0, error: error.message };
  if (!data || data.length !== 1) return { ok: false, upserted: 0, error: "STRIPE_EVENT_CLAIM_LOST" };
  return { ok: true, upserted: 1 };
}

export async function releaseStripeEventClaim(eventId: string): Promise<void> {
  const client = getServiceRoleClient();
  if (!client) return;
  await client.from("rallysafe_stripe_events").delete().eq("event_id", eventId).eq("apply_status", "applying");
}

export async function releaseEscrowWithAudit(entry: {
  campaign: EscrowCampaignRecord;
  milestoneId: string;
  officerId: string;
  transferId: string;
  schoolId: string | null;
}): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — escrow release was not persisted." };
  }
  const { data, error } = await client.rpc("rallysafe_release_with_audit", {
    p_campaign_id: entry.campaign.campaignId,
    p_held_cents: entry.campaign.heldCents ?? 0,
    p_amount_cents: entry.campaign.amountUsdCents,
    p_school_id: entry.campaign.schoolId ?? "",
    p_disbursed_cents: entry.campaign.disbursedCents ?? 0,
    p_milestone_id: entry.milestoneId,
    p_officer_id: entry.officerId,
    p_transfer_id: entry.transferId,
  });
  if (error) return { ok: false, upserted: 0, error: error.message };
  if (data !== true && data !== 1) return { ok: false, upserted: 0, error: "ESCROW_RELEASE_CONFLICT" };
  return { ok: true, upserted: 1 };
}

export async function listEscrowAudit(schoolId: string | null): Promise<Record<string, unknown>[]> {
  const client = getServiceRoleClient();
  if (!client || !schoolId) return [];
  const { data, error } = await client
    .from("rallysafe_escrow_audit")
    .select("id, campaign_id, milestone_id, officer_id, transfer_id, school_id, status, created_at")
    .eq("school_id", schoolId)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data as Record<string, unknown>[];
}

export async function persistEscrowAudit(entry: {
  campaignId: string;
  milestoneId: string;
  officerId: string;
  transferId: string;
  schoolId: string | null;
}): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — escrow audit was not persisted." };
  }
  const { error } = await client.from("rallysafe_escrow_audit").insert({
    campaign_id: entry.campaignId,
    milestone_id: entry.milestoneId,
    officer_id: entry.officerId,
    transfer_id: entry.transferId,
    school_id: entry.schoolId,
    status: "RELEASED",
  });
  if (error) return { ok: false, upserted: 0, error: error.message };
  return { ok: true, upserted: 1 };
}

export async function listEscrowCampaigns(): Promise<EscrowCampaignRecord[]> {
  const client = getServiceRoleClient();
  if (!client) return [];

  const { data, error } = await client
    .from("rallysafe_escrow_campaigns")
    .select("*")
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return data.map((row) => fromRow(row as Record<string, unknown>));
}
