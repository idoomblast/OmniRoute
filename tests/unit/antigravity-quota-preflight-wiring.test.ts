import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// End-to-end regression for the Antigravity cross-family quota block.
//
// Live symptom (prod, 2026-12-02): every `gemini-4-neon-*` / `gemini-4-carbon-*`
// combo answered HTTP 503 `ALL_ACCOUNTS_INACTIVE`. The connection was active
// and its Gemini windows sat at ~98.5% remaining; only `claude_gpt_weekly` was
// at 0%. `getProviderCredentialsWithQuotaPreflight()` forwarded `requestedModel`
// for codex/openrouter only, so antigravity arrived unscoped at
// `preflightQuota()`, which evaluated every window and blocked the account on
// the Claude family — then pinned `rateLimitedUntil` to that window's reset
// (~3 days out).
//
// This test drives the real `getProviderCredentialsWithQuotaPreflight()` with a
// mixed-family quota fetcher and asserts:
//   • a Gemini request is NOT blocked by the exhausted Claude family
//   • a Claude request IS still blocked (the fix must not disable enforcement)
//
// It complements `antigravity-model-aware-quota-preflight.test.ts`, which pins
// the same behaviour one layer down at `preflightQuota()`.

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-ag-model-aware-"));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.API_KEY_SECRET = process.env.API_KEY_SECRET || "ag-model-aware-secret";

const core = await import("../../src/lib/db/core.ts");
const providersDb = await import("../../src/lib/db/providers.ts");
const apiKeysDb = await import("../../src/lib/db/apiKeys.ts");
const auth = await import("../../src/sse/services/auth.ts");
const quotaPreflight = await import("../../open-sse/services/quotaPreflight.ts");

test.after(() => {
  core.resetDbInstance();
  apiKeysDb.resetApiKeyState();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

/** Live-shaped payload: Gemini healthy, Claude family fully spent for days. */
const MIXED_FAMILY_QUOTA = {
  used: 0,
  total: 0,
  percentUsed: 1,
  windows: {
    "gemini-4-neon-medium": { percentUsed: 0.0149, resetAt: "2026-12-02T17:33:55.000Z" },
    "gemini-4-carbon-medium": { percentUsed: 0.0149, resetAt: "2026-12-02T17:33:55.000Z" },
    gemini_weekly: { percentUsed: 0.2826, resetAt: "2026-12-04T03:52:47.000Z" },
    claude_gpt_weekly: { percentUsed: 1, resetAt: "2026-12-05T16:24:16.000Z" },
  },
};

async function seedAntigravityConnection(provider: string) {
  core.resetDbInstance();
  apiKeysDb.resetApiKeyState();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(TEST_DATA_DIR, { recursive: true });

  // Per-window cutoffs make the preflight latency gate in auth.ts fire — the
  // same way the prod connection carries quota_window_thresholds_json.
  return providersDb.createProviderConnection({
    provider,
    authType: "oauth",
    name: "tan709977@gmail.com",
    email: "tan709977@gmail.com",
    accessToken: "ya29.fake-access-token",
    refreshToken: "1//fake-refresh-token",
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    isActive: true,
    testStatus: "active",
    quotaWindowThresholds: {
      "gemini-4-neon-medium": 11,
      "gemini-4-hydrogen-medium": 12,
    },
    providerSpecificData: {
      clientProfile: "ide",
      tier: "g1-pro-tier",
      plan: "Pro",
    },
  });
}

test("antigravity: Gemini request is not blocked by an exhausted Claude family window", async () => {
  // Must be the literal provider id: windowsForScope() only narrows for
  // antigravity/agy (isAntigravityQuotaProvider).
  const provider = "antigravity";
  const account = await seedAntigravityConnection(provider);

  quotaPreflight.registerQuotaFetcher(provider, async () => MIXED_FAMILY_QUOTA);

  const selection = await auth.getProviderCredentialsWithQuotaPreflight(
    provider,
    null,
    null,
    "antigravity/gemini-4-neon-medium"
  );
  const result = selection as { allRateLimited?: boolean; connectionId?: string } | null;

  assert.notEqual(
    result?.allRateLimited,
    true,
    "the account must not be rate-limited when only the Claude family is exhausted"
  );
  assert.equal(
    result?.connectionId,
    account.id,
    "the Gemini request must still select the antigravity account"
  );
});

test("antigravity: Claude request is still blocked when the Claude family is exhausted", async () => {
  const provider = "antigravity";
  await seedAntigravityConnection(provider);

  quotaPreflight.registerQuotaFetcher(provider, async () => MIXED_FAMILY_QUOTA);

  const selection = await auth.getProviderCredentialsWithQuotaPreflight(
    provider,
    null,
    null,
    "antigravity/claude-opus-5-5-high"
  );
  const result = selection as { allRateLimited?: boolean; connectionId?: string } | null;

  assert.equal(
    result?.allRateLimited,
    true,
    "a Claude request must still be blocked by the exhausted Claude family window"
  );
});
