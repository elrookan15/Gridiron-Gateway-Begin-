import type { NextFunction, Request, Response } from "express";
import crypto from "crypto";
import { resolveStripeWebhookSecret } from "./lib/stripeWebhookSecret";
import {
  isSupabaseJwtVerifierConfigured,
  verifySupabaseAccessToken,
  type SupabaseJwtResult,
} from "./lib/supabaseJwt";
import { parseGatewayStaffRole } from "./lib/staffRbac";

type AccessTokenVerifier = (token: string) => Promise<SupabaseJwtResult>;

let accessTokenVerifier: AccessTokenVerifier = verifySupabaseAccessToken;

/** Test-only override. Pass null to restore the live Supabase verifier. */
export function setAccessTokenVerifierForTests(verifier: AccessTokenVerifier | null): void {
  accessTokenVerifier = verifier ?? verifySupabaseAccessToken;
}

export interface AuthenticatedApiRequest extends Request {
  gatewayUserId?: string;
  gatewayRole?: string | null;
  gatewaySchoolId?: string | null;
  gatewayOps?: boolean;
}

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}

/** Open API access is limited to explicit local runtimes. Unset NODE_ENV fails closed. */
export function isLocalAuthBypassAllowed(): boolean {
  const nodeEnv = process.env.NODE_ENV;
  return nodeEnv === "development" || nodeEnv === "test";
}

/** Timing-safe string compare for secrets. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function sanitizeErrorMessage(err: unknown, fallback: string): string {
  if (!isLocalAuthBypassAllowed()) return fallback;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function bearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return "";
  return header.slice("Bearer ".length).trim();
}

/**
 * Accept a verified Supabase user JWT.
 * API_ACCESS_TOKEN remains an optional server-to-server ops token and must never ship in the SPA.
 * Production fail-closed when neither JWT verification nor the ops token is configured.
 */
export async function requireApiAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const opsToken = process.env.API_ACCESS_TOKEN?.trim();
  const jwtReady = isSupabaseJwtVerifierConfigured();
  const token = bearerToken(req);

  if (!opsToken && !jwtReady) {
    if (!isLocalAuthBypassAllowed()) {
      res.status(503).json({
        error: "AUTH_NOT_CONFIGURED",
        message: "API auth requires Supabase JWT verification or a server ops token.",
      });
      return;
    }
    if (!(globalThis as { __ggAuthWarn?: boolean }).__ggAuthWarn) {
      console.warn(
        "[Security] JWT verifier and API_ACCESS_TOKEN unset — API routes are open only in development or test.",
      );
      (globalThis as { __ggAuthWarn?: boolean }).__ggAuthWarn = true;
    }
    next();
    return;
  }

  if (!token) {
    res.status(401).json({ error: "UNAUTHORIZED", message: "Missing Bearer token." });
    return;
  }

  if (opsToken && safeEqual(token, opsToken)) {
    (req as AuthenticatedApiRequest).gatewayOps = true;
    next();
    return;
  }

  if (!jwtReady) {
    res.status(401).json({ error: "UNAUTHORIZED", message: "Invalid API token." });
    return;
  }

  const verified = await Promise.race([
    accessTokenVerifier(token),
    new Promise<SupabaseJwtResult>((resolve) => {
      setTimeout(() => resolve({ ok: false, reason: "invalid" }), 4000);
    }),
  ]);
  if (verified.ok === false) {
    res.status(verified.reason === "unconfigured" ? 503 : 401).json({
      error: verified.reason === "unconfigured" ? "AUTH_NOT_CONFIGURED" : "UNAUTHORIZED",
      message: verified.reason === "unconfigured"
        ? "Supabase JWT verification is not configured."
        : "Invalid user token.",
    });
    return;
  }

  const authed = req as AuthenticatedApiRequest;
  authed.gatewayUserId = verified.userId;
  authed.gatewayRole = parseGatewayStaffRole(verified.gatewayRole);
  authed.gatewaySchoolId = verified.schoolId;
  authed.gatewayOps = false;
  next();
}

export function apiAuthGate(req: Request, res: Response, next: NextFunction): void {
  void requireApiAuth(req, res, next).catch(next);
}

export function requireGatewayRoles(roles: readonly string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const role = parseGatewayStaffRole((req as AuthenticatedApiRequest).gatewayRole);
    const openDev =
      isLocalAuthBypassAllowed() &&
      !process.env.API_ACCESS_TOKEN?.trim() &&
      !isSupabaseJwtVerifierConfigured();
    if ((req as AuthenticatedApiRequest).gatewayOps) {
      next();
      return;
    }
    if (openDev) {
      next();
      return;
    }
    if (!role || !roles.includes(role)) {
      res.status(403).json({
        error: "FORBIDDEN",
        message: "This route requires a server-set gateway_role claim.",
      });
      return;
    }
    next();
  };
}

/** Shared-secret header auth for ingress webhooks (Catapult / device vendors). */
export function requireWebhookSecret(headerName: string, envVar: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const expected = process.env[envVar]?.trim();
    if (!expected) {
      if (!isLocalAuthBypassAllowed()) {
        res.status(503).json({
          error: "WEBHOOK_SECRET_NOT_CONFIGURED",
          message: `${envVar} must be set outside development and test.`,
        });
        return;
      }
      console.warn(`[Security] ${envVar} unset — webhook ${req.path} is open in development.`);
      next();
      return;
    }

    const rawHeader = req.headers[headerName.toLowerCase()];
    const provided = String(Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || "").trim();
    if (!provided || !safeEqual(provided, expected)) {
      res.status(401).json({ error: "WEBHOOK_UNAUTHORIZED", message: "Invalid webhook secret." });
      return;
    }

    next();
  };
}

const STRIPE_SIGNATURE_TOLERANCE_SEC = 300;

function stripeRawBody(req: Request): Buffer | null {
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  if (Buffer.isBuffer(raw)) return raw;
  if (Buffer.isBuffer(req.body)) return req.body;
  return null;
}

function parseStripeSignatureHeader(header: string): { timestamp: string; signatures: string[] } | null {
  const parts = header.split(",").map((part) => part.trim());
  const timestamp = parts.find((part) => part.startsWith("t="))?.slice(2) ?? "";
  const signatures = parts.filter((part) => part.startsWith("v1=")).map((part) => part.slice(3)).filter(Boolean);
  if (!/^[0-9]+$/.test(timestamp) || signatures.length === 0) return null;
  return { timestamp, signatures };
}

/**
 * Stripe signature verification middleware for `/api/v1/rallysafe/webhooks/stripe`.
 * HMAC-SHA256 over `${timestamp}.${rawBody}` with the `t=,v1=` header scheme.
 */
export function verifyStripeWebhook(req: Request, res: Response, next: NextFunction): void {
  const resolved = resolveStripeWebhookSecret();
  if (resolved.ok === false) {
    res.status(503).json({
      error: resolved.error,
      message: resolved.message,
    });
    return;
  }

  const signature = String(req.headers["stripe-signature"] || "").trim();
  if (!signature) {
    res.status(401).json({
      error: "STRIPE_SIGNATURE_MISSING",
      message: "Stripe-Signature header required.",
    });
    return;
  }

  const rawBody = stripeRawBody(req);
  const parsed = parseStripeSignatureHeader(signature);
  if (!rawBody || !parsed) {
    res.status(401).json({
      error: "STRIPE_SIGNATURE_INVALID",
      message: "Webhook signature verification failed.",
    });
    return;
  }

  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(parsed.timestamp));
  if (!Number.isFinite(ageSec) || ageSec > STRIPE_SIGNATURE_TOLERANCE_SEC) {
    res.status(401).json({
      error: "STRIPE_SIGNATURE_INVALID",
      message: "Webhook signature verification failed.",
    });
    return;
  }

  const expected = crypto
    .createHmac("sha256", resolved.secret)
    .update(`${parsed.timestamp}.${rawBody.toString("utf8")}`)
    .digest("hex");
  const matched = parsed.signatures.some((provided) => safeEqual(provided, expected));
  if (!matched) {
    res.status(401).json({
      error: "STRIPE_SIGNATURE_INVALID",
      message: "Webhook signature verification failed.",
    });
    return;
  }

  (req as Request & { stripeVerified?: boolean }).stripeVerified = true;
  next();
}

/** Simple fixed-window rate limiter keyed by IP + route. */
const RATE_LIMIT_KEY_CAP = 5000;

/** Trust X-Forwarded-For only when TRUST_PROXY=1. Otherwise the socket address is the limiter key. */
export function limiterClientKey(
  remoteAddress: string | null | undefined,
  forwardedFor: string | null | undefined,
  trustProxy: boolean,
): string {
  if (trustProxy && forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }
  const remote = (remoteAddress ?? "").trim();
  return remote || "unknown";
}

function pruneRateLimitMap(hits: Map<string, number[]>, windowStart: number): void {
  for (const [key, stamps] of hits) {
    const recent = stamps.filter((stamp) => stamp > windowStart);
    if (recent.length === 0) hits.delete(key);
    else hits.set(key, recent);
  }
}

export function createRateLimiter(options: { windowMs: number; max: number; name: string }) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const forwarded = typeof req.headers["x-forwarded-for"] === "string" ? req.headers["x-forwarded-for"] : null;
    const key = `${options.name}:${limiterClientKey(req.socket.remoteAddress, forwarded, process.env.TRUST_PROXY === "1")}`;
    const now = Date.now();
    const windowStart = now - options.windowMs;
    pruneRateLimitMap(hits, windowStart);
    const recent = (hits.get(key) || []).filter((t) => t > windowStart);
    if (!hits.has(key) && hits.size >= RATE_LIMIT_KEY_CAP) {
      res.status(429).json({
        error: "RATE_LIMITED",
        message: "Too many requests. Try again shortly.",
      });
      return;
    }

    if (recent.length >= options.max) {
      res.status(429).json({
        error: "RATE_LIMITED",
        message: "Too many requests. Try again shortly.",
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

export function createSocketRateLimiter(options: { windowMs: number; max: number }) {
  const hits = new Map<string, number[]>();
  return (key: string, now = Date.now()): boolean => {
    const windowStart = now - options.windowMs;
    pruneRateLimitMap(hits, windowStart);
    const recent = (hits.get(key) || []).filter((stamp) => stamp > windowStart);
    if (recent.length >= options.max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

export function rateLimitMapSizeForTests(hits: Map<string, number[]>): number {
  return hits.size;
}

export const ALLOWED_CONTACT_METHODS = ["written", "electronic", "call", "in_person"] as const;
export type ContactMethod = (typeof ALLOWED_CONTACT_METHODS)[number];

export function isContactMethod(value: unknown): value is ContactMethod {
  return typeof value === "string" && (ALLOWED_CONTACT_METHODS as readonly string[]).includes(value);
}

export function clampMessageText(text: unknown, maxLen = 4000): string | undefined {
  if (text == null) return undefined;
  if (typeof text !== "string") return undefined;
  return text.slice(0, maxLen);
}
