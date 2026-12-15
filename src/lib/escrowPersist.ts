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

  const { error } = await client
    .from("rallysafe_escrow_campaigns")
    .upsert(toRow(campaign), { onConflict: "campaign_id" });

  if (error) return { ok: false, upserted: 0, error: error.message };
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

export async function claimStripeEvent(eventId: string): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — webhook event was not persisted." };
  }
  const { error } = await client.from("rallysafe_stripe_events").insert({ event_id: eventId });
  if (error) {
    const duplicate = error.code === "23505" || /duplicate|unique/i.test(error.message);
    return { ok: false, upserted: 0, error: duplicate ? "STRIPE_EVENT_REPLAY" : error.message };
  }
  return { ok: true, upserted: 1 };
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
