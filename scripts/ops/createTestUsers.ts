/**
 * Create the 3 Gridiron Gateway test users in a TEST Supabase project and
 * stamp their JWT app_metadata claims (school_id, gateway_role).
 *
 * Service role only — never run from the Vite SPA, never against production.
 *
 * Usage:
 *   SUPABASE_URL=https://YOUR_TEST_REF.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   TEST_USER_PASSWORD='choose-a-test-only-password' \
 *     npx tsx scripts/ops/createTestUsers.ts
 *
 * Optional: --dry-run prints the plan without calling Supabase.
 *
 * Users created (idempotent: existing users are reused, claims re-stamped):
 *   coach@test.gridiron.invalid       HEAD_COACH_GM       school demo-fbs-alabama
 *   compliance@test.gridiron.invalid  COMPLIANCE_OFFICER  school demo-fbs-alabama
 *   recruit@test.gridiron.invalid     ATHLETE_RECRUIT     school demo-fbs-alabama
 *
 * Pair with supabase/seed.sql so the coach pipeline/directories have data.
 * The password comes from TEST_USER_PASSWORD — it is never hardcoded here.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

interface TestUserSpec {
  email: string;
  role: "HEAD_COACH_GM" | "COMPLIANCE_OFFICER" | "ATHLETE_RECRUIT";
  schoolId: string;
}

const TEST_USERS: readonly TestUserSpec[] = [
  { email: "coach@test.gridiron.invalid", role: "HEAD_COACH_GM", schoolId: "demo-fbs-alabama" },
  { email: "compliance@test.gridiron.invalid", role: "COMPLIANCE_OFFICER", schoolId: "demo-fbs-alabama" },
  { email: "recruit@test.gridiron.invalid", role: "ATHLETE_RECRUIT", schoolId: "demo-fbs-alabama" },
] as const;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `Missing ${name}. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and TEST_USER_PASSWORD (test project only).`,
    );
  }
  return value;
}

async function findUserIdByEmail(
  admin: SupabaseClient,
  email: string,
): Promise<string | null> {
  // listUsers is paginated; test projects are small, but page defensively.
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`listUsers failed: ${error.message}`);
    const users = data.users as Array<{ id: string; email?: string }>;
    const match = users.find((u) => u.email?.toLowerCase() === email);
    if (match) return match.id;
    if (users.length < 200) return null;
  }
  return null;
}

async function ensureTestUser(
  admin: SupabaseClient,
  spec: TestUserSpec,
  password: string,
): Promise<void> {
  let userId = await findUserIdByEmail(admin, spec.email);
  if (!userId) {
    const { data, error } = await admin.auth.admin.createUser({
      email: spec.email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) {
      throw new Error(`createUser ${spec.email} failed: ${error?.message ?? "no user returned"}`);
    }
    userId = data.user.id;
    console.log(`created ${spec.email}`);
  } else {
    console.log(`exists  ${spec.email} (re-stamping claims)`);
  }

  const { error: stampError } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { school_id: spec.schoolId, gateway_role: spec.role },
  });
  if (stampError) {
    throw new Error(`stamp claims ${spec.email} failed: ${stampError.message}`);
  }
  console.log(`stamped ${spec.email} role=${spec.role} school_id=${spec.schoolId}`);
}

async function main(): Promise<void> {
  if (process.argv.includes("--dry-run")) {
    console.log("Dry run — would create/stamp:");
    for (const spec of TEST_USERS) {
      console.log(`  ${spec.email} role=${spec.role} school_id=${spec.schoolId}`);
    }
    console.log("Requires SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TEST_USER_PASSWORD.");
    return;
  }

  const url = requireEnv("SUPABASE_URL");
  const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const password = requireEnv("TEST_USER_PASSWORD");
  if (password.length < 8) {
    throw new Error("TEST_USER_PASSWORD must be at least 8 characters.");
  }

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  for (const spec of TEST_USERS) {
    await ensureTestUser(admin, spec, password);
  }
  console.log("Done. Sign in via AuthManager with the test emails + TEST_USER_PASSWORD.");
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
