import { createHash, randomBytes, randomUUID } from "crypto";
import { setUserAgentHeader } from "../executors/base.ts";
import { generateSessionId } from "../services/sessionManager.ts";
import {
  getCachedOpencodeCliVersion,
  OPENCODE_CLI_VERSION_FALLBACK,
  refreshOpencodeCliVersion,
} from "./opencodeCliVersion.ts";
import {
  resolveOpencodeSessionIdentity,
  type OpencodeSessionBody,
} from "./opencodeSessionIdentity.ts";

/**
 * Default synthesized User-Agent. The upstream only parses the version, so this literal
 * exists to be recent enough, not to impersonate a build: any `opencode/<>=1.17>` passes.
 * Overridable through the existing OPENCODE_USER_AGENT (or <PROVIDER>_USER_AGENT) knob.
 */
export const DEFAULT_OPENCODE_USER_AGENT = `opencode/${OPENCODE_CLI_VERSION_FALLBACK}`;

/** Canonical OpenCode session id shape: `ses_` + 12 hex + 14 base62. */
export const OPENCODE_SESSION_PATTERN = /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/;
/** Same shape for the request id, which the upstream accepts but does not validate. */
export const OPENCODE_REQUEST_PATTERN = /^msg_[0-9a-f]{12}[0-9A-Za-z]{14}$/;

/**
 * The free-tier gate checks the session id's *value*, not its shape: the upstream decodes
 * the 12 hex digits back through OpenCode CLI's `Identifier.descending()` layout, where
 * the low 12 bits hold `0xFFF - counter` (counter 0–63). Only a low-12 landing in
 * `0xFC0–0xFFF` passes — `counter = 64` renders `fbf` and is refused (measured against
 * opencode.ai/zen free tier, enforced since 2026-10-13). `OPENCODE_SESSION_PATTERN` alone
 * accepts any 12 hex digits, so an out-of-window counter would slip through and 403.
 *
 * 12 hex digits: `[0-9a-f]{9}` timestamp bits, then the low-12 window `f[c-f][0-9a-f]`.
 */
export const OPENCODE_SESSION_TIME_PART_PATTERN = /^[0-9a-f]{9}f[c-f][0-9a-f]$/;

/** Whether a `ses_…` id's 12-hex time part carries the accepted descending counter window. */
export function isValidOpencodeSessionValue(
  sessionId: string | null | undefined
): string | undefined {
  const value = (sessionId || "").trim();
  if (!OPENCODE_SESSION_PATTERN.test(value)) return undefined;
  return OPENCODE_SESSION_TIME_PART_PATTERN.test(value.slice(4, 16)) ? value : undefined;
}

const MINIMUM_USER_AGENT_MINOR = 17;
const USER_AGENT_VERSION_RE = /opencode\/(?:[a-z0-9-]+\/)?v?(\d+)\.(\d+)/i;

/** Whether a User-Agent already satisfies the upstream contract, so it must be kept. */
export function satisfiesOpencodeUserAgentContract(userAgent: string | null | undefined): boolean {
  const match = String(userAgent || "").match(USER_AGENT_VERSION_RE);
  if (!match) return false;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return false;
  return major > 1 || (major === 1 && minor >= MINIMUM_USER_AGENT_MINOR);
}

/**
 * The session id the caller supplied, if any.
 *
 * Only a client-supplied value joins two requests of one conversation: a synthesized one
 * is derived from the body, and the body of a build request and of the title request that
 * follows it differ — including in their tool list, which is the very thing being joined.
 */
export function clientSuppliedOpencodeSession(
  clientHeaders: Record<string, string> | null | undefined,
  body?: unknown
): string | undefined {
  return resolveOpencodeSessionIdentity(clientHeaders, body);
}

/**
 * The CLI identity defaults the upstream expects, or `undefined` when synthesis is off.
 *
 * Lives here rather than in the executor because this module already owns the default
 * user-agent and the contract that validates one. `gated` says the free tier will inspect
 * this request: outside the gate a configured user-agent is honoured as-is (the #5997
 * contract, which `opencode-go` and paid models rely on), while on a gated request one
 * that does not satisfy the version rule is replaced — an operator still carrying the
 * previous unversioned default would otherwise be refused.
 */
export function resolveOpencodeCliDefaults(
  providerId: string,
  gated: boolean
): { userAgent: string; client: string; project: string } | undefined {
  if (/^(0|false|no|off)$/i.test(process.env.OPENCODE_SYNTHESIZE_CLI_HEADERS?.trim() ?? "")) {
    return undefined;
  }
  const envUAKey = `${providerId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_USER_AGENT`;
  const configuredUA = process.env[envUAKey]?.trim() || process.env.OPENCODE_USER_AGENT?.trim();
  // Auto-refresh the live CLI version in the background (coalesced, 6h TTL, never
  // throws); the default below reads the cache synchronously so synthesis never blocks.
  // Skipped under test runners: their globalThis.fetch stubs count dispatches, and the
  // registry lookup would be counted as one (same guard as adobeFireflySession).
  if (!process.env.NODE_TEST_CONTEXT && !process.env.VITEST && process.env.NODE_ENV !== "test") {
    void refreshOpencodeCliVersion();
  }
  return {
    userAgent:
      configuredUA && (!gated || satisfiesOpencodeUserAgentContract(configuredUA))
        ? configuredUA
        : `opencode/${getCachedOpencodeCliVersion()}`,
    client: process.env.OPENCODE_CLIENT?.trim() || "desktop",
    project: process.env.OPENCODE_PROJECT?.trim() || "global",
  };
}

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** The within-millisecond sequence OpenCode's `Identifier.descending()` inverts. */
const OPENCODE_SESSION_COUNTER = 1n;
const OPENCODE_SESSION_MASK_48 = 0xffffffffffffn;
/** Bits the hash may carry into the inverted low-48 (48 bits − the 12 reserved for counter). */
const OPENCODE_SESSION_TS_MAX = 0xfffffffffn;

/** Relay mode: the upstream refuses a session whose decoded timestamp is older than 17 days. */
const RELAY_SESSION_MAX_AGE_MS = 17n * 86_400_000n;

function isRecentSessionValue(session: string): boolean {
  const decoded = ~BigInt(`0x${session.slice(4, 16)}`) & OPENCODE_SESSION_MASK_48;
  const ts = decoded >> 12n;
  const now = BigInt(Date.now()) & OPENCODE_SESSION_TS_MAX;
  const age = (now - ts + (OPENCODE_SESSION_TS_MAX + 1n)) & OPENCODE_SESSION_TS_MAX;
  return age < RELAY_SESSION_MAX_AGE_MS;
}

function base62From(bytes: Buffer, length: number): string {
  return Array.from(bytes.subarray(0, length), (byte) => BASE62[byte % 62]).join("");
}

/**
 * Render an id in the canonical OpenCode shape (`<prefix>` + 12 hex + 14 base62).
 *
 * For `ses_` the hex half reproduces OpenCode CLI's `Identifier.descending()` encoding:
 * `descending(ts) = ~(ts << 12 | counter)` over 48 bits, rendered as 12 hex digits. The
 * upstream free tier decodes it back and only accepts a low 12 bits in `0xFC0–0xFFF`
 * (counter 0–63), so we invert with `counter = 1` and take the high 36 bits from the top
 * 36 bits of the seed hash. Staying hash-derived keeps the id deterministic per
 * conversation (prompt-cache affinity) instead of replaying a timestamp the upstream does
 * not validate. `msg_` ids are not value-checked upstream, so they keep the plain render.
 */
function canonicalId(prefix: "ses_" | "msg_", seed?: string, recent = false): string {
  const bytes = seed
    ? createHash("sha256").update(`opencode\u0000${prefix}\u0000${seed}`).digest()
    : randomBytes(32);
  if (prefix === "ses_") {
    const hashed =
      ((BigInt(bytes[0]) << 28n) |
        (BigInt(bytes[1]) << 20n) |
        (BigInt(bytes[2]) << 12n) |
        (BigInt(bytes[3]) << 4n) |
        (BigInt(bytes[4]) >> 4n)) &
      OPENCODE_SESSION_TS_MAX;
    // Relay mode (the Bun path of the free tier): the upstream then also refuses a session
    // whose decoded timestamp is far from now (measured 2026-11-05: hash-random timestamps
    // 429, timestamps up to 17 days old 200). The time part is then the current UTC day
    // start minus a hash-derived offset below one day: stable per conversation within a day.
    const dayMs = 86_400_000n;
    const ts36 = recent
      ? ((BigInt(Date.now()) / dayMs) * dayMs - (hashed % dayMs)) & OPENCODE_SESSION_TS_MAX
      : hashed;
    const value = ~((ts36 << 12n) | OPENCODE_SESSION_COUNTER) & OPENCODE_SESSION_MASK_48;
    return `${prefix}${value.toString(16).padStart(12, "0")}${base62From(bytes.subarray(6), 14)}`;
  }
  return `${prefix}${bytes.subarray(0, 6).toString("hex")}${base62From(bytes.subarray(6), 14)}`;
}

/**
 * Header keys that are forwarded from the client to the upstream provider.
 * Used by both OpencodeExecutor and DefaultExecutor.
 */
const OPENCODE_HEADER_KEYS = [
  "x-opencode-session",
  "x-opencode-request",
  "x-opencode-project",
  "x-opencode-client",
] as const;

/**
 * Common agent-metadata headers used by non-OpenCode clients (custom agents/
 * providers) for upstream request tracking and attribution. Forwarded the same
 * way as the x-opencode-* set: case-insensitive lookup, client value wins.
 * Added for 9router#2413 — these were previously dropped for every client
 * outside the OpenCode allowlist.
 */
const AGENT_METADATA_HEADER_KEYS = ["x-session-id", "x-title"] as const;

/**
 * Case-insensitive lookup for a header in a headers record.
 * (Kept exported for fork importers; upstream keeps it module-private.)
 */
export function findHeader(headers: Record<string, string>, name: string): string | undefined {
  return Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
}

/**
 * Forward OpenCode client request metadata headers to the upstream provider.
 *
 * Shared logic used by OpencodeExecutor and DefaultExecutor:
 * 1. Forwards User-Agent from clientHeaders via `setUserAgentHeader()`
 * 2. Forwards x-opencode-session, x-opencode-request, x-opencode-project,
 *    x-opencode-client headers (case-insensitive match)
 * 3. Forwards x-session-id, x-title agent-metadata headers (case-insensitive
 *    match) — common conventions used by non-OpenCode agent clients (9router#2413)
 *
 * @param headers - The outbound headers record to mutate
 * @param clientHeaders - The client-provided headers to forward from
 * @param options.synthesizeRequestId - When true (OpencodeExecutor only), maps
 *   x-session-affinity / x-session-id to x-opencode-session when the latter is
 *   missing, and synthesizes a UUID for x-opencode-request if also missing.
 * @param options.cliDefaults - When provided (OpencodeExecutor only), synthesize
 *   the OpenCode CLI identity headers that Cloudflare requires on VPS egress
 *   (User-Agent, x-opencode-client, x-opencode-project) plus fresh request/session
 *   UUIDs, but ONLY for keys the client did not already supply. Client values always
 *   win; these defaults only fill gaps. User-Agent is the one exception: a client UA
 *   that is not already the OpenCode CLI (e.g. curl/8.5.0) is REPLACED with the
 *   synthesized CLI UA, because opencode.ai's free tier rejects generic client UAs
 *   from datacenter IPs with FreeUsageLimitError 429. (#5997, follow-up #10229)
 * @param options.sessionBody - Request body fields used to generate a
 *   conversation-stable session fingerprint (model, system, messages or input, tools).
 *   When provided, x-opencode-session is a deterministic hash instead of a random
 *   UUID, so upstream prompt caching hits across requests in the same conversation.
 */
export function forwardOpencodeClientHeaders(
  headers: Record<string, string>,
  clientHeaders: Record<string, string>,
  options?: {
    synthesizeRequestId?: boolean;
    cliDefaults?: { userAgent: string; client: string; project: string };
    sessionBody?: OpencodeSessionBody;
    reencodeSession?: boolean;
  }
): void {
  // 1. Forward User-Agent
  const clientUA = clientHeaders["User-Agent"] || clientHeaders["user-agent"];
  if (clientUA) {
    setUserAgentHeader(headers, clientUA);
  }

  // 2. Forward x-opencode-* metadata headers
  for (const headerName of OPENCODE_HEADER_KEYS) {
    const value = findHeader(clientHeaders, headerName);
    if (value) {
      headers[headerName] = value;
    }
  }

  // 2b. Forward agent-metadata headers (x-session-id, x-title) — 9router#2413
  for (const headerName of AGENT_METADATA_HEADER_KEYS) {
    const value = findHeader(clientHeaders, headerName);
    if (value) {
      headers[headerName] = value;
    }
  }

  // 3. OpencodeExecutor-only: synthesize session/request id from fallback headers
  if (options?.synthesizeRequestId || options?.cliDefaults) {
    applySessionFallback(headers, clientHeaders, options.sessionBody);
  }

  // 4. OpencodeExecutor-only: synthesize the OpenCode CLI identity Cloudflare expects
  //    on VPS egress, for any key the client did not supply (#5997).
  if (options?.cliDefaults) {
    applyCliDefaults(
      headers,
      options.cliDefaults,
      options.sessionBody,
      options.reencodeSession === true
    );
  }
}

/** Fill missing session/request identity without changing the CLI synthesis policy. */
function applySessionFallback(
  headers: Record<string, string>,
  clientHeaders: Record<string, string>,
  sessionBody?: OpencodeSessionBody
): void {
  if (headers["x-opencode-session"]) return;
  const sessionAffinity = resolveOpencodeSessionIdentity(clientHeaders, sessionBody);
  if (!sessionAffinity) return;
  // Keep the caller's identity as-is when CLI synthesis is disabled; applyCliDefaults
  // renders it in the canonical shape only when that policy is enabled.
  headers["x-opencode-session"] = sessionAffinity;
  headers["x-opencode-request"] ||= randomUUID();
}

/**
 * Fill the OpenCode CLI identity headers Cloudflare requires on VPS egress. For
 * x-opencode-* headers, client values always win (defaults only fill gaps). The
 * User-Agent is the exception: a non-CLI client UA (curl, python, SDKs) is replaced
 * with the synthesized CLI UA, because opencode.ai's free tier flags generic client
 * UAs from datacenter IPs (FreeUsageLimitError 429). A client UA that already looks
 * like the OpenCode CLI (opencode-cli/...) is preserved so the real CLI's versioned
 * identity stays intact. (#5997, follow-up)
 */
function applyCliDefaults(
  headers: Record<string, string>,
  cliDefaults: { userAgent: string; client: string; project: string },
  sessionBody?: OpencodeSessionBody,
  reencodeSession = false
): void {
  // A client User-Agent is kept only when it already satisfies the upstream contract.
  // The previous rule kept anything starting with `opencode-cli/`, which carries no
  // parsable version and is refused by the free tier.
  const existingUa = headers["User-Agent"] || headers["user-agent"];
  if (!satisfiesOpencodeUserAgentContract(existingUa)) {
    setUserAgentHeader(headers, cliDefaults.userAgent);
  }
  headers["x-opencode-client"] ||= cliDefaults.client;
  headers["x-opencode-project"] ||= cliDefaults.project;
  // Both ids go out in the canonical shape. A client value already valid is kept; anything
  // else (a UUID from a generic client, an opaque conversation key) is translated
  // deterministically, so one client conversation still maps to one upstream session.
  const clientRequestId = headers["x-opencode-request"]?.trim();
  headers["x-opencode-request"] =
    clientRequestId && OPENCODE_REQUEST_PATTERN.test(clientRequestId)
      ? clientRequestId
      : canonicalId("msg_", clientRequestId || undefined);
  const clientSessionId = headers["x-opencode-session"]?.trim();
  // On a gated free-tier request the client's session must also decode to the accepted
  // counter window, or the upstream answers 403 FreeTierError; re-mint it otherwise. In
  // relay mode the decoded timestamp must also be recent (the upstream 429s old ones).
  const recentSession = reencodeSession && !!process.env.OPENCODE_FREE_TIER_RELAY_URL?.trim();
  const validClientSession = reencodeSession
    ? isValidOpencodeSessionValue(clientSessionId)
    : undefined;
  const canonicalClientSession = reencodeSession
    ? validClientSession && (!recentSession || isRecentSessionValue(validClientSession))
      ? validClientSession
      : undefined
    : clientSessionId && OPENCODE_SESSION_PATTERN.test(clientSessionId)
      ? clientSessionId
      : undefined;
  const session = clientSessionId
    ? (canonicalClientSession ?? canonicalId("ses_", clientSessionId, recentSession))
    : canonicalId("ses_", generateSessionId(sessionBody ?? null) ?? undefined, recentSession);
  headers["x-opencode-session"] = session;
}

/**
 * Build outbound headers for OmniRoute's BACKGROUND calls to opencode.ai — model-catalog
 * discovery (autoSync/autoFetchModels), quota checks, and any other non-chat fetch. The
 * upstream flags requests missing an `x-opencode-session` with a bare runtime UA, so the
 * caller passes the raw connection/workspace seed and applyCliDefaults() canonicalizes it
 * into the deterministic `ses_…` shape — each connection's background traffic groups under
 * one identity across daemon restarts instead of looking like a new anonymous client.
 */
export function buildOpencodeBackgroundHeaders(options?: {
  /** Stable seed for the per-caller session id (connection id / workspace id). */
  seed?: string | null;
  /** Explicit UA override (defaults to the OpenCode CLI identity). */
  userAgent?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {};
  const seed = options?.seed?.trim();
  if (seed && seed.length > 0) headers["x-opencode-session"] = seed;
  applyCliDefaults(headers, {
    userAgent: options?.userAgent?.trim() || process.env.OPENCODE_USER_AGENT?.trim() || "opencode",
    client: process.env.OPENCODE_CLIENT?.trim() || "desktop",
    project: process.env.OPENCODE_PROJECT?.trim() || "global",
  });
  return headers;
}
