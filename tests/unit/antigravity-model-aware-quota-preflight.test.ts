import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Regression guard: Antigravity quota preflight must be MODEL-AWARE.
//
// Antigravity's quota telemetry reports per-family windows beside the
// per-model ones. A real payload from a Pro connection (tan709977) looked
// like:
//
//   gemini-4-neon-medium : 98.51% remaining   (reset in ~40m)
//   gemini-4-carbon-*    : 98.51% remaining
//   gemini_weekly        : 71.74% remaining
//   claude_gpt_weekly    :  0.00% remaining   (reset in ~3 days)
//
// `preflightQuota()` narrows the window set through `windowsForScope()`,
// but that narrowing only happens when `scope.requestedModel` is present.
// `auth.ts::getProviderCredentialsWithQuotaPreflight()` used to forward
// `requestedModel` for codex + openrouter only, so antigravity requests
// arrived with `requestedModel = null`, every window was evaluated, and the
// saturated *Claude* window blocked *Gemini* requests. The block then wrote
// `rateLimitedUntil` = claude_gpt_weekly's reset (~3 days out), which
// surfaced as HTTP 503 `ALL_ACCOUNTS_INACTIVE` on the gemini-4-* combos.
//
// Two layers of protection below:
//   1) Static: auth.ts must keep antigravity in the model-aware set.
//   2) Behavioural: preflightQuota must block on a saturated sibling family
//      when requestedModel is absent, and must NOT block when it is present.

const repoRoot = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));

const quotaPreflight = await import("../../open-sse/services/quotaPreflight.ts");
const { registerQuotaFetcher, preflightQuota } = quotaPreflight;

// Must be the literal provider id — `windowsForScope()` only narrows windows
// for `antigravity` / `agy` (see isAntigravityQuotaProvider).
const PROVIDER = "antigravity";
const CONNECTION_ID = "conn-antigravity-model-aware-preflight";

/**
 * Mirrors the live payload: the Gemini family is healthy, the Claude family
 * is fully spent and will not reset for days.
 */
function useMixedFamilyFetcher() {
  registerQuotaFetcher(PROVIDER, async () => ({
    used: 0,
    total: 0,
    // Worst-case across every window — deliberately 1 (=100% used) so the
    // legacy single-signal path would also block.
    percentUsed: 1,
    windows: {
      "gemini-4-neon-medium": { percentUsed: 0.0149, resetAt: "2026-12-02T17:33:55.000Z" },
      "gemini-4-carbon-medium": { percentUsed: 0.0149, resetAt: "2026-12-02T17:33:55.000Z" },
      gemini_weekly: { percentUsed: 0.2826, resetAt: "2026-12-04T03:52:47.000Z" },
      claude_gpt_weekly: { percentUsed: 1, resetAt: "2026-12-05T16:24:16.000Z" },
    },
  }));
}

test("antigravity: preflight must forward requestedModel (static guard on auth.ts)", () => {
  const authSource = fs.readFileSync(path.join(repoRoot, "src/sse/services/auth.ts"), "utf8");

  // The model-aware set is what decides whether requestedModel reaches
  // preflightQuota(). Losing antigravity here silently re-introduces the
  // cross-family blocking bug.
  const declaration = authSource.match(/const modelAwarePreflight\s*=\s*([\s\S]*?);\n/);
  assert.ok(declaration, "modelAwarePreflight declaration must exist in auth.ts");

  const expression = declaration[1];
  assert.match(
    expression,
    /isAntigravityQuotaProvider\s*\(\s*provider\s*\)|provider\s*===\s*["'](?:antigravity|agy)["']/,
    "modelAwarePreflight must treat antigravity as model-aware, otherwise requestedModel " +
      "never reaches preflightQuota() and a saturated sibling quota family blocks every model"
  );
});

test("antigravity: without requestedModel a saturated sibling family blocks the request", async () => {
  useMixedFamilyFetcher();

  // No requestedModel on the connection → windowsForScope() cannot narrow,
  // so the 0%-remaining Claude window is evaluated and wins.
  const result = await preflightQuota(PROVIDER, CONNECTION_ID, {});

  assert.equal(result.proceed, false, "preflight should block when it cannot scope windows");
  assert.equal(result.reason, "quota_exhausted");
  assert.equal(
    result.windowName,
    "claude_gpt_weekly",
    "the saturated Claude window is what blocks an unscoped request"
  );
  assert.equal(result.resetAt, "2026-12-05T16:24:16.000Z");
});

test("antigravity: requestedModel scopes preflight to the Gemini family and proceeds", async () => {
  useMixedFamilyFetcher();

  // This is exactly what the auth.ts fix forwards.
  const result = await preflightQuota(PROVIDER, CONNECTION_ID, {
    requestedModel: "antigravity/gemini-4-neon-medium",
  });

  assert.equal(
    result.proceed,
    true,
    "a Gemini request must not be blocked by the exhausted Claude family window"
  );
});

test("antigravity: requestedModel still blocks when the requested family is exhausted", async () => {
  registerQuotaFetcher(PROVIDER, async () => ({
    used: 0,
    total: 0,
    percentUsed: 1,
    windows: {
      "gemini-4-neon-medium": { percentUsed: 1, resetAt: "2026-12-02T17:33:55.000Z" },
      gemini_weekly: { percentUsed: 1, resetAt: "2026-12-04T03:52:47.000Z" },
      claude_gpt_weekly: { percentUsed: 1, resetAt: "2026-12-05T16:24:16.000Z" },
    },
  }));

  const result = await preflightQuota(PROVIDER, CONNECTION_ID, {
    requestedModel: "antigravity/gemini-4-neon-medium",
  });

  assert.equal(result.proceed, false, "a genuinely exhausted Gemini family must still block");
  assert.equal(result.reason, "quota_exhausted");
});
