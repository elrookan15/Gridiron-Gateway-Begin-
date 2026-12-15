/**
 * Postgres behavioral checks through the Express webhook handler and persist functions.
 * A local PostgREST subset executes those calls against throwaway Postgres.
 * Run: tsx src/stripeWebhookPostgresTestSuite.ts
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`[PASS] ${name}`);
    return;
  }
  failures += 1;
  console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
}

function postgresBin(name: string): string {
  const rootDir = "/usr/lib/postgresql";
  if (fs.existsSync(rootDir)) {
    const versions = fs.readdirSync(rootDir).filter((entry) => /^\d+$/.test(entry)).sort((a, b) => Number(b) - Number(a));
    for (const version of versions) {
      const candidate = path.join(rootDir, version, "bin", name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  const which = spawnSync("bash", ["-lc", `command -v ${name}`], { encoding: "utf8" });
  const found = (which.stdout ?? "").trim();
  return found && fs.existsSync(found) ? found : "";
}

function runPsql(psql: string, port: string, database: string, sqlText: string): { status: number; output: string } {
  const result = spawnSync(
    psql,
    ["-h", "127.0.0.1", "-p", port, "-U", os.userInfo().username, "-d", database, "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A"],
    { encoding: "utf8", input: sqlText },
  );
  return { status: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "object") return `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

function ident(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`refused identifier ${name}`);
  return name;
}

function filterSql(params: URLSearchParams): string {
  const clauses: string[] = [];
  for (const [key, raw] of params.entries()) {
    if (key === "select" || key === "order" || key === "offset" || key === "limit" || key === "or") continue;
    const column = ident(key);
    if (raw.startsWith("eq.")) clauses.push(`${column} = ${sqlLiteral(raw.slice(3))}`);
    else if (raw.startsWith("neq.")) clauses.push(`${column} <> ${sqlLiteral(raw.slice(4))}`);
    else if (raw.startsWith("gt.")) clauses.push(`${column} > ${sqlLiteral(raw.slice(3))}`);
    else if (raw === "is.null") clauses.push(`${column} IS NULL`);
    else if (raw.startsWith("in.(") && raw.endsWith(")")) {
      const items = raw.slice(4, -1).split(",").map((item) => sqlLiteral(item.replace(/^"|"$/g, "")));
      clauses.push(`${column} IN (${items.join(", ")})`);
    } else {
      throw new Error(`unsupported filter ${key}=${raw}`);
    }
  }
  const orFilter = params.get("or");
  if (orFilter) {
    const inner = orFilter.replace(/^\(|\)$/g, "");
    const parts = inner.split(",").map((part) => {
      const [column, op, ...rest] = part.split(".");
      const value = rest.join(".");
      if (op === "is" && value === "null") return `${ident(column)} IS NULL`;
      if (op === "lte") return `${ident(column)} <= ${sqlLiteral(value)}`;
      throw new Error(`unsupported or filter ${part}`);
    });
    clauses.push(`(${parts.join(" OR ")})`);
  }
  return clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "";
}

function roleFromHeaders(headers: http.IncomingHttpHeaders): "service_role" | "authenticated" | "anon" {
  const apiKey = String(headers.apikey ?? headers.authorization?.replace(/^Bearer\s+/i, "") ?? "");
  if (apiKey.includes("service-role") || apiKey === "service-role-test-key") return "service_role";
  if (apiKey.includes("anon") || apiKey === "anon-test-key") return "anon";
  return "authenticated";
}

function runAsRole(
  psql: string,
  port: string,
  database: string,
  role: "service_role" | "authenticated" | "anon",
  sqlText: string,
): { status: number; output: string } {
  return runPsql(
    psql,
    port,
    database,
    `BEGIN;\nSET LOCAL ROLE ${role};\n${sqlText}\nCOMMIT;`,
  );
}

function startRest(psql: string, port: string, database: string): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk as Buffer));
    req.on("end", () => {
      try {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const table = ident(url.pathname.replace(/^\/rest\/v1\//, "").split("/")[0] ?? "");
        const bodyText = Buffer.concat(chunks).toString("utf8");
        const prefer = String(req.headers.prefer ?? "");
        const accept = String(req.headers.accept ?? "");
        const role = roleFromHeaders(req.headers);
        if (req.method === "GET") {
          const select = url.searchParams.get("select") ?? "*";
          const columns = select === "*" ? "*" : select.split(",").map((column) => ident(column.trim())).join(", ");
          const order = url.searchParams.get("order");
          const orderSql = order
            ? ` ORDER BY ${order.split(",").map((part) => {
              const [column, direction] = part.split(".");
              return `${ident(column)} ${direction === "desc" ? "DESC" : "ASC"}`;
            }).join(", ")}`
            : "";
          const range = String(req.headers.range ?? "");
          const rangeMatch = /^(\d+)-(\d+)$/.exec(range);
          const offset = rangeMatch ? Number(rangeMatch[1]) : Number(url.searchParams.get("offset") ?? "0");
          const limit = rangeMatch ? Number(rangeMatch[2]) - offset + 1 : Number(url.searchParams.get("limit") ?? "1000");
          const queried = runAsRole(
            psql,
            port,
            database,
            role,
            `SELECT COALESCE(json_agg(row_to_json(q)), '[]'::json) FROM (
               SELECT ${columns} FROM public.${table}${filterSql(url.searchParams)}${orderSql}
               OFFSET ${offset} LIMIT ${limit}
             ) q;`,
          );
          if (queried.status !== 0) {
            res.writeHead(400, { "content-type": "application/json" });
            res.end(JSON.stringify({ message: queried.output.trim(), code: "PGRST000" }));
            return;
          }
          const rows = JSON.parse(queried.output.trim() || "[]") as unknown[];
          if (accept.includes("application/vnd.pgrst.object+json")) {
            if (rows.length !== 1) {
              res.writeHead(406, { "content-type": "application/json" });
              res.end(JSON.stringify({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: `Results contain ${rows.length} rows` }));
              return;
            }
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify(rows[0]));
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(rows));
          return;
        }
        if (req.method === "POST") {
          const payload = JSON.parse(bodyText || "{}") as Record<string, unknown>;
          const columns = Object.keys(payload).map(ident);
          const inserted = runAsRole(
            psql,
            port,
            database,
            role,
            `INSERT INTO public.${table} (${columns.join(", ")}) VALUES (${columns.map((column) => sqlLiteral(payload[column])).join(", ")});`,
          );
          if (inserted.status !== 0) {
            const duplicate = /duplicate|unique/i.test(inserted.output);
            res.writeHead(duplicate ? 409 : 400, { "content-type": "application/json" });
            res.end(JSON.stringify({ message: inserted.output.trim(), code: duplicate ? "23505" : "PGRST000" }));
            return;
          }
          res.writeHead(201, { "content-type": "application/json" });
          res.end(prefer.includes("return=representation") ? JSON.stringify([payload]) : "");
          return;
        }
        if (req.method === "PATCH" || req.method === "DELETE") {
          const payload = req.method === "PATCH" ? JSON.parse(bodyText || "{}") as Record<string, unknown> : {};
          const assignments = Object.keys(payload).map((column) => `${ident(column)} = ${sqlLiteral(payload[column])}`);
          const returning = prefer.includes("return=representation") || accept.includes("application/json");
          const statement = req.method === "PATCH"
            ? `UPDATE public.${table} SET ${assignments.join(", ")}${filterSql(url.searchParams)}`
            : `DELETE FROM public.${table}${filterSql(url.searchParams)}`;
          const mutated = runAsRole(
            psql,
            port,
            database,
            role,
            returning
              ? `WITH changed AS (${statement} RETURNING *) SELECT COALESCE(json_agg(row_to_json(changed)), '[]'::json) FROM changed;`
              : `${statement};`,
          );
          if (mutated.status !== 0) {
            res.writeHead(400, { "content-type": "application/json" });
            res.end(JSON.stringify({ message: mutated.output.trim(), code: "PGRST000" }));
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(returning ? (mutated.output.trim() || "[]") : "[]");
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "unsupported" }));
      } catch (error) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: error instanceof Error ? error.message : "adapter error" }));
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function sign(secret: string, body: string): string {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const digest = crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${digest}`;
}

async function main(): Promise<void> {
  const initdb = postgresBin("initdb");
  const pgCtl = postgresBin("pg_ctl");
  const psql = postgresBin("psql");
  const pgIsReady = postgresBin("pg_isready");
  check("webhook postgres binaries found", Boolean(initdb && pgCtl && psql && pgIsReady), `${initdb} ${pgCtl} ${psql}`);
  if (!initdb || !pgCtl || !psql || !pgIsReady) return;

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gg-webhook-pg-"));
  const port = "55434";
  let rest: http.Server | null = null;
  let appServer: http.Server | null = null;
  try {
    const initialized = spawnSync(initdb, ["-D", dataDir, "--auth=trust", "--no-locale", "--encoding=UTF8"], { encoding: "utf8" });
    check("webhook cluster initdb", initialized.status === 0, `${initialized.stdout ?? ""}${initialized.stderr ?? ""}`);
    if (initialized.status !== 0) return;
    const started = spawnSync(
      pgCtl,
      ["-D", dataDir, "-l", path.join(dataDir, "postgres.log"), "-o", `-p ${port} -k /tmp -c listen_addresses=127.0.0.1`, "-w", "start"],
      { encoding: "utf8", stdio: "ignore" },
    );
    const ready = spawnSync(pgIsReady, ["-h", "127.0.0.1", "-p", port], { encoding: "utf8" });
    check("webhook cluster started", started.status === 0 && ready.status === 0);

    const created = runPsql(psql, port, "postgres", "CREATE DATABASE gg_webhook;");
    check("webhook database created", created.status === 0, created.output);
    const roles = runPsql(
      psql,
      port,
      "gg_webhook",
      `DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
       DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
       DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
       GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
       GRANT service_role TO CURRENT_USER;
       GRANT anon TO CURRENT_USER;
       GRANT authenticated TO CURRENT_USER;`,
    );
    check("webhook roles created", roles.status === 0, roles.output);

    const escrow = fs.readFileSync(path.join(root, "supabase/migrations/20260909160000_bioscan_laser_escrow_persist.sql"), "utf8");
    const school = fs.readFileSync(path.join(root, "supabase/migrations/20261215020000_rallysafe_escrow_school_id.sql"), "utf8");
    const consent = fs.readFileSync(path.join(root, "supabase/migrations/20261215030000_parent_consent_attestations.sql"), "utf8");
    check("escrow migration applied", runPsql(psql, port, "gg_webhook", escrow).status === 0);
    check("escrow school migration applied", runPsql(psql, port, "gg_webhook", school).status === 0);
    const consentApply = runPsql(psql, port, "gg_webhook", consent);
    check("consent migration applied with service_role grants", consentApply.status === 0, consentApply.output);
    const leaseColumn = runPsql(psql, port, "gg_webhook", "SELECT count(*) FROM information_schema.columns WHERE table_name = 'rallysafe_stripe_events' AND column_name = 'lease_expires_at';");
    check("stripe event lease column exists", leaseColumn.output.trim() === "1", leaseColumn.output.trim());

    const seeded = runPsql(
      psql,
      port,
      "gg_webhook",
      `INSERT INTO public.rallysafe_escrow_campaigns (
         campaign_id, sponsor_id, athlete_id, amount_usd_cents, amount_usd_formatted, escrow_status,
         clearinghouse_status, disbursed_cents, held_cents, stripe_milestone_verified, school_id, row_version
       ) VALUES
         ('cmp-webhook', 'sponsor', 'athlete', 250000, '$2,500.00', 'AWAITING_FUNDING', 'CLEARED', 0, 250000, FALSE, 'cfbd-1', 1),
         ('cmp-mismatch', 'sponsor', 'athlete', 250000, '$2,500.00', 'AWAITING_FUNDING', 'CLEARED', 0, 250000, FALSE, 'cfbd-1', 1),
         ('cmp-lease', 'sponsor', 'athlete', 250000, '$2,500.00', 'AWAITING_FUNDING', 'CLEARED', 0, 250000, FALSE, 'cfbd-1', 1);
       INSERT INTO public.rallysafe_escrow_campaigns (
         campaign_id, sponsor_id, athlete_id, amount_usd_cents, amount_usd_formatted, escrow_status,
         clearinghouse_status, disbursed_cents, held_cents, stripe_milestone_verified, school_id, row_version, created_at
       )
       SELECT 'cmp-page-' || n, 'sponsor', 'athlete', 100, '$1.00', 'AWAITING_FUNDING', 'CLEARED', 0, 100, FALSE, 'cfbd-1', 1, NOW() - (n || ' seconds')::interval
       FROM generate_series(1, 1001) AS n;`,
    );
    check("webhook campaigns seeded past the default page", seeded.status === 0, seeded.output);

    rest = await startRest(psql, port, "gg_webhook");
    const restAddress = rest.address();
    if (!restAddress || typeof restAddress === "string") {
      check("rest adapter bound", false);
      return;
    }
    process.env.GRIDIRON_NO_LISTEN = "1";
    process.env.NODE_ENV = "test";
    process.env.SUPABASE_URL = `http://127.0.0.1:${restAddress.port}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
    process.env.SUPABASE_ANON_KEY = "anon-test-key";
    const { STRIPE_DEMO_WEBHOOK_SECRET } = await import("./lib/stripeWebhookSecret");
    const { app } = await import("../server");
    appServer = http.createServer(app);
    await new Promise<void>((resolve) => appServer?.listen(0, "127.0.0.1", () => resolve()));
    const appAddress = appServer.address();
    if (!appAddress || typeof appAddress === "string") {
      check("webhook handler bound", false);
      return;
    }
    const base = `http://127.0.0.1:${appAddress.port}`;

    const postEvent = async (payload: Record<string, unknown>) => {
      const body = JSON.stringify(payload);
      return fetch(`${base}/api/v1/rallysafe/webhooks/stripe`, {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": sign(STRIPE_DEMO_WEBHOOK_SECRET, body) },
        body,
      });
    };

    const funded = await postEvent({
      id: "evt-handler-fund",
      type: "payment_intent.succeeded",
      livemode: false,
      data: { object: { metadata: { campaignId: "cmp-webhook" }, amount_received: 250000, amount: 250000, currency: "usd", status: "succeeded" } },
    });
    const fundedRow = runPsql(psql, port, "gg_webhook", "SELECT escrow_status || ':' || row_version FROM public.rallysafe_escrow_campaigns WHERE campaign_id = 'cmp-webhook';");
    const fundedEvent = runPsql(psql, port, "gg_webhook", "SELECT apply_status FROM public.rallysafe_stripe_events WHERE event_id = 'evt-handler-fund';");
    check("handler funds the campaign and records the applied event", funded.status === 200 && fundedRow.output.trim() === "FUNDED:2" && fundedEvent.output.trim() === "applied", `${funded.status} ${fundedRow.output.trim()} ${fundedEvent.output.trim()}`);

    const replay = await postEvent({
      id: "evt-handler-fund",
      type: "payment_intent.succeeded",
      livemode: false,
      data: { object: { metadata: { campaignId: "cmp-webhook" }, amount_received: 250000, amount: 250000, currency: "usd", status: "succeeded" } },
    });
    const replayBody = await replay.json() as { outcome?: string };
    check("handler replay ignores an applied event", replay.status === 200 && replayBody.outcome === "REPLAY_IGNORED", `${replay.status} ${replayBody.outcome ?? ""}`);

    const mismatch = await postEvent({
      id: "evt-handler-mismatch",
      type: "payment_intent.succeeded",
      livemode: false,
      data: { object: { metadata: { campaignId: "cmp-mismatch" }, amount_received: 1, amount: 250000, currency: "usd", status: "succeeded" } },
    });
    const mismatchRow = runPsql(psql, port, "gg_webhook", "SELECT escrow_status FROM public.rallysafe_escrow_campaigns WHERE campaign_id = 'cmp-mismatch';");
    const mismatchEvent = runPsql(psql, port, "gg_webhook", "SELECT apply_status FROM public.rallysafe_stripe_events WHERE event_id = 'evt-handler-mismatch';");
    const mismatchBody = await mismatch.json() as { outcome?: string };
    check(
      "handler amount_received mismatch is terminal and does not fund",
      mismatch.status === 200 && mismatchBody.outcome === "ESCROW_AMOUNT_MISMATCH" && mismatchRow.output.trim() === "AWAITING_FUNDING" && mismatchEvent.output.trim() === "applied",
      `${mismatch.status} ${mismatchBody.outcome ?? ""} ${mismatchRow.output.trim()} ${mismatchEvent.output.trim()}`,
    );

    const checkout = await postEvent({
      id: "evt-handler-checkout",
      type: "checkout.session.completed",
      livemode: false,
      data: { object: { metadata: { campaignId: "cmp-mismatch" }, amount_total: 250000, currency: "usd", payment_status: "unpaid" } },
    });
    const checkoutBody = await checkout.json() as { outcome?: string };
    check("handler rejects an unpaid checkout session as terminal", checkout.status === 200 && checkoutBody.outcome === "ESCROW_AMOUNT_MISMATCH", `${checkout.status} ${checkoutBody.outcome ?? ""}`);

    const transferUnfunded = await postEvent({
      id: "evt-handler-transfer-unfunded",
      type: "transfer.created",
      livemode: false,
      data: {
        object: {
          metadata: { campaignId: "cmp-mismatch" },
          amount: 250000,
          currency: "usd",
        },
      },
    });
    const transferUnfundedBody = await transferUnfunded.json() as { outcome?: string; error?: string };
    const transferUnfundedEvent = runPsql(psql, port, "gg_webhook", "SELECT coalesce(apply_status, '') FROM public.rallysafe_stripe_events WHERE event_id = 'evt-handler-transfer-unfunded';");
    check(
      "transfer.created on unfunded campaign is retryable not terminal",
      transferUnfunded.status === 503 && transferUnfundedBody.error === "ESCROW_NOT_FUNDED" && transferUnfundedEvent.output.trim() !== "applied",
      `${transferUnfunded.status} ${transferUnfundedBody.error ?? ""} ${transferUnfundedEvent.output.trim()}`,
    );

    runPsql(
      psql,
      port,
      "gg_webhook",
      "UPDATE public.rallysafe_escrow_campaigns SET athlete_in_transfer_portal = TRUE, escrow_status = 'FUNDED', clearinghouse_status = 'CLEARED', stripe_milestone_verified = FALSE, regulatory_plane = 'THIRD_PARTY_NIL_GO' WHERE campaign_id = 'cmp-mismatch';",
    );
    const transferPortal = await postEvent({
      id: "evt-handler-transfer-portal",
      type: "transfer.created",
      livemode: false,
      data: {
        object: {
          metadata: { campaignId: "cmp-mismatch" },
          amount: 250000,
          currency: "usd",
        },
      },
    });
    const transferBody = await transferPortal.json() as { outcome?: string; error?: string };
    const transferPortalEvent = runPsql(psql, port, "gg_webhook", "SELECT coalesce(apply_status, '') FROM public.rallysafe_stripe_events WHERE event_id = 'evt-handler-transfer-portal';");
    check(
      "transfer.created transient portal lock is retryable not terminal",
      transferPortal.status === 503 &&
        (transferBody.error?.includes("TRANSFER_PORTAL_LOCK") ?? false) &&
        transferPortalEvent.output.trim() !== "applied",
      `${transferPortal.status} ${transferBody.error ?? ""} ${transferPortalEvent.output.trim()}`,
    );

    // Transient then success: same event id applies exactly once after the lock clears.
    runPsql(
      psql,
      port,
      "gg_webhook",
      "UPDATE public.rallysafe_escrow_campaigns SET athlete_in_transfer_portal = FALSE WHERE campaign_id = 'cmp-mismatch';",
    );
    const transferPortalRetry = await postEvent({
      id: "evt-handler-transfer-portal",
      type: "transfer.created",
      livemode: false,
      data: {
        object: {
          metadata: { campaignId: "cmp-mismatch" },
          amount: 250000,
          currency: "usd",
        },
      },
    });
    const transferPortalRetryBody = await transferPortalRetry.json() as { outcome?: string };
    const transferPortalRetryRow = runPsql(
      psql,
      port,
      "gg_webhook",
      "SELECT stripe_milestone_verified::text || ':' || apply_status FROM public.rallysafe_escrow_campaigns c JOIN public.rallysafe_stripe_events e ON e.event_id = 'evt-handler-transfer-portal' WHERE c.campaign_id = 'cmp-mismatch';",
    );
    check(
      "transient portal lock then success applies the milestone once",
      transferPortalRetry.status === 200 &&
        transferPortalRetryBody.outcome !== "REPLAY_IGNORED" &&
        transferPortalRetryRow.output.trim() === "true:applied",
      `${transferPortalRetry.status} ${transferPortalRetryBody.outcome ?? ""} ${transferPortalRetryRow.output.trim()}`,
    );
    const transferPortalReplay = await postEvent({
      id: "evt-handler-transfer-portal",
      type: "transfer.created",
      livemode: false,
      data: {
        object: {
          metadata: { campaignId: "cmp-mismatch" },
          amount: 250000,
          currency: "usd",
        },
      },
    });
    const transferPortalReplayBody = await transferPortalReplay.json() as { outcome?: string };
    check(
      "successful transfer.created replay stays applied once",
      transferPortalReplay.status === 200 && transferPortalReplayBody.outcome === "REPLAY_IGNORED",
      `${transferPortalReplay.status} ${transferPortalReplayBody.outcome ?? ""}`,
    );

    // Terminal gate stays terminal: wrong plane marks applied; clearing later cannot reclaim the event.
    runPsql(
      psql,
      port,
      "gg_webhook",
      "UPDATE public.rallysafe_escrow_campaigns SET athlete_in_transfer_portal = FALSE, escrow_status = 'FUNDED', clearinghouse_status = 'CLEARED', stripe_milestone_verified = FALSE, regulatory_plane = 'INSTITUTIONAL_CAPS' WHERE campaign_id = 'cmp-lease';",
    );
    const transferTerminal = await postEvent({
      id: "evt-handler-transfer-terminal",
      type: "transfer.created",
      livemode: false,
      data: {
        object: {
          metadata: { campaignId: "cmp-lease" },
          amount: 250000,
          currency: "usd",
        },
      },
    });
    const transferTerminalBody = await transferTerminal.json() as { outcome?: string; error?: string };
    const transferTerminalEvent = runPsql(psql, port, "gg_webhook", "SELECT apply_status FROM public.rallysafe_stripe_events WHERE event_id = 'evt-handler-transfer-terminal';");
    check(
      "transfer.created wrong-plane refusal is terminal",
      transferTerminal.status === 200 &&
        (transferTerminalBody.outcome?.includes("WRONG_REGULATORY_PLANE") ?? false) &&
        transferTerminalEvent.output.trim() === "applied",
      `${transferTerminal.status} ${transferTerminalBody.outcome ?? ""} ${transferTerminalEvent.output.trim()}`,
    );
    runPsql(
      psql,
      port,
      "gg_webhook",
      "UPDATE public.rallysafe_escrow_campaigns SET regulatory_plane = 'THIRD_PARTY_NIL_GO' WHERE campaign_id = 'cmp-lease';",
    );
    const transferTerminalReplay = await postEvent({
      id: "evt-handler-transfer-terminal",
      type: "transfer.created",
      livemode: false,
      data: {
        object: {
          metadata: { campaignId: "cmp-lease" },
          amount: 250000,
          currency: "usd",
        },
      },
    });
    const transferTerminalReplayBody = await transferTerminalReplay.json() as { outcome?: string };
    const transferTerminalMilestone = runPsql(
      psql,
      port,
      "gg_webhook",
      "SELECT stripe_milestone_verified::text FROM public.rallysafe_escrow_campaigns WHERE campaign_id = 'cmp-lease';",
    );
    check(
      "terminal transfer.created refusal stays terminal after the plane clears",
      transferTerminalReplay.status === 200 &&
        transferTerminalReplayBody.outcome === "REPLAY_IGNORED" &&
        transferTerminalMilestone.output.trim() === "false",
      `${transferTerminalReplay.status} ${transferTerminalReplayBody.outcome ?? ""} ${transferTerminalMilestone.output.trim()}`,
    );
    const grantProbe = runAsRole(
      psql,
      port,
      "gg_webhook",
      "anon",
      "SELECT count(*) FROM public.rallysafe_escrow_campaigns;",
    );
    check(
      "adapter PostgREST fidelity refuses anon escrow reads without grants",
      grantProbe.status !== 0 || grantProbe.output.trim() === "0",
      grantProbe.output.trim(),
    );

    runPsql(
      psql,
      port,
      "gg_webhook",
      "INSERT INTO public.rallysafe_stripe_events (event_id, apply_status, lease_token, lease_expires_at) VALUES ('evt-expired', 'applying', 'old-lease', NOW() - interval '1 minute');",
    );
    const reclaimed = await postEvent({
      id: "evt-expired",
      type: "payment_intent.succeeded",
      livemode: false,
      data: { object: { metadata: { campaignId: "cmp-lease" }, amount_received: 250000, amount: 250000, currency: "usd", status: "succeeded" } },
    });
    const reclaimedRow = runPsql(psql, port, "gg_webhook", "SELECT escrow_status || ':' || apply_status FROM public.rallysafe_escrow_campaigns c JOIN public.rallysafe_stripe_events e ON e.event_id = 'evt-expired' WHERE c.campaign_id = 'cmp-lease';");
    check("an expired applying lease is reclaimed instead of 409 forever", reclaimed.status === 200 && reclaimedRow.output.trim() === "FUNDED:applied", `${reclaimed.status} ${reclaimedRow.output.trim()}`);

    runPsql(
      psql,
      port,
      "gg_webhook",
      "INSERT INTO public.rallysafe_stripe_events (event_id, apply_status, lease_token, lease_expires_at) VALUES ('evt-open', 'applying', 'live-lease', NOW() + interval '5 minutes');",
    );
    const inflight = await postEvent({
      id: "evt-open",
      type: "payment_intent.succeeded",
      livemode: false,
      data: { object: { metadata: { campaignId: "cmp-mismatch" }, amount_received: 250000, amount: 250000, currency: "usd", status: "succeeded" } },
    });
    check("an unexpired applying lease stays in flight", inflight.status === 409, String(inflight.status));

    const paged = await postEvent({
      id: "evt-page",
      type: "payment_intent.succeeded",
      livemode: false,
      data: { object: { metadata: { campaignId: "cmp-page-1001" }, amount_received: 100, amount: 100, currency: "usd", status: "succeeded" } },
    });
    const pagedRow = runPsql(psql, port, "gg_webhook", "SELECT escrow_status FROM public.rallysafe_escrow_campaigns WHERE campaign_id = 'cmp-page-1001';");
    check("handler finds a campaign beyond the first list page", paged.status === 200 && pagedRow.output.trim() === "FUNDED", `${paged.status} ${pagedRow.output.trim()}`);

    const { persistEscrowCampaign } = await import("./lib/escrowPersist");
    const adopted = await persistEscrowCampaign({
      campaignId: "cmp-mismatch",
      sponsorId: "sponsor",
      athleteId: "athlete",
      amountUsdCents: 250000,
      amountUsdFormatted: "$2,500.00",
      milestoneConditions: [],
      stripeClientSecret: "secret",
      escrowStatus: "FUNDED",
      created_at: new Date().toISOString(),
      clearinghouseStatus: "CLEARED",
      stripeMilestoneVerified: true,
      athleteInTransferPortal: false,
      regulatoryPlane: "THIRD_PARTY_NIL_GO",
      schoolId: "cfbd-1",
      disbursedCents: 0,
    });
    check("persist refuses to adopt a stored row version", adopted.ok === false && adopted.error === "ESCROW_VERSION_REQUIRED", adopted.error);
  } finally {
    await new Promise<void>((resolve) => appServer?.close(() => resolve()) ?? resolve());
    await new Promise<void>((resolve) => rest?.close(() => resolve()) ?? resolve());
    spawnSync(pgCtl, ["-D", dataDir, "-m", "fast", "stop"], { encoding: "utf8", stdio: "ignore" });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

void main().then(() => {
  if (failures > 0) {
    console.error(`stripe webhook postgres suite failed: ${failures}`);
    process.exit(1);
  }
  console.log("stripe webhook postgres suite passed");
});
