// Provider Limits read paths must never resurrect `gemini-4-*-disabled` buckets.
//
// The fresh fetch path already drops them, but three read paths served the retained
// SQLite entry unchanged:
//   1. the stale response after a failed refresh (`fetchAndPersistProviderLimits`),
//   2. the bulk sync fallback (`syncAllProviderLimits`),
//   3. the cached map for a connection that is no longer active
//      (`getSanitizedCachedProviderLimitsMap` only resolved active rows).
// An account that lost entitlement would keep showing an exhausted phantom tier.
//
// The fix sanitizes a copy at the boundary and leaves the good cache untouched, so a
// later successful refresh still has its data.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-plimits-stale-"));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.API_KEY_SECRET = process.env.API_KEY_SECRET || "plimits-stale-test-secret";

const core = await import("../../src/lib/db/core.ts");
const providersDb = await import("../../src/lib/db/providers.ts");
const providerLimitsDb = await import("../../src/lib/db/providerLimits.ts");
const providerLimits = await import("../../src/lib/usage/providerLimits.ts");

const originalFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = originalFetch;
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test.beforeEach(() => {
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(TEST_DATA_DIR, { recursive: true });
});

const VALID_TIERS = ["gemini-4-neon-high", "gemini-4-carbon-medium"];
const DISABLED_TIERS = [
  "gemini-4-neon-disabled",
  "gemini-4-carbon-disabled",
  "gemini-4-argon-disabled",
];

function cacheEntry(keys: string[], modelQuotaKeys: string[] = []) {
  const quotas: Record<string, unknown> = {};
  for (const key of keys) {
    quotas[key] = { remainingFraction: 1, quotaSource: "retrieveUserQuota" };
  }
  const modelQuotas: Record<string, unknown> = {};
  for (const key of modelQuotaKeys) {
    modelQuotas[key] = { used: 1, limit: 10 };
  }
  return {
    quotas,
    ...(modelQuotaKeys.length > 0 ? { modelQuotas } : {}),
    plan: "Pro",
    message: null,
    fetchedAt: new Date(0).toISOString(),
    source: "manual",
  };
}

async function seedConnection(provider: "antigravity" | "agy") {
  const connection = await providersDb.createProviderConnection({
    provider,
    authType: "oauth",
    name: `${provider}-quota-account`,
    email: `${provider}@example.com`,
    accessToken: `access-${provider}`,
    refreshToken: `refresh-${provider}`,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    tokenExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    testStatus: "active",
    priority: 1,
    providerSpecificData: { projectId: "aicode-consumers", clientProfile: "ide" },
  });
  return connection as { id: string };
}

/** Every upstream usage endpoint answers 503 so the refresh fails and stale data is served. */
function installFailingUpstream() {
  globalThis.fetch = (async () =>
    Response.json({ error: "upstream unavailable" }, { status: 503 })) as typeof fetch;
}

for (const provider of ["antigravity", "agy"] as const) {
  test(`${provider}: a failed refresh serves the retained quotas WITHOUT disabled buckets`, async () => {
    const connection = await seedConnection(provider);
    providerLimitsDb.setProviderLimitsCache(
      connection.id,
      cacheEntry([...VALID_TIERS, ...DISABLED_TIERS]) as never
    );
    installFailingUpstream();

    const result = await providerLimits.fetchAndPersistProviderLimits(connection.id, "manual", {
      allowRotatingRefresh: false,
    });

    assert.equal(result.usage._stale, true, "expected the stale branch");
    assert.deepEqual(Object.keys(result.usage.quotas as object).sort(), [...VALID_TIERS].sort());

    // The stored cache must keep its data so the next successful refresh is not lossy.
    const stored = providerLimitsDb.getProviderLimitsCache(connection.id);
    assert.deepEqual(
      Object.keys(stored?.quotas ?? {}).sort(),
      [...VALID_TIERS, ...DISABLED_TIERS].sort()
    );
  });

  test(`${provider}: bulk sync fallback returns the retained quotas WITHOUT disabled buckets`, async () => {
    const connection = await seedConnection(provider);
    providerLimitsDb.setProviderLimitsCache(
      connection.id,
      cacheEntry([...VALID_TIERS, ...DISABLED_TIERS]) as never
    );
    installFailingUpstream();

    const { caches } = await providerLimits.syncAllProviderLimits({ source: "manual" });

    assert.deepEqual(
      Object.keys(caches[connection.id]?.quotas ?? {}).sort(),
      [...VALID_TIERS].sort(),
      "bulk fallback must not serve disabled buckets"
    );
  });

  test(`${provider}: the cached map drops disabled buckets when the connection is inactive`, async () => {
    const connection = await seedConnection(provider);
    providerLimitsDb.setProviderLimitsCache(
      connection.id,
      cacheEntry([...VALID_TIERS, ...DISABLED_TIERS]) as never
    );
    await providersDb.updateProviderConnection(connection.id, { isActive: false });

    const map = await providerLimits.getSanitizedCachedProviderLimitsMap();

    assert.ok(map[connection.id], "inactive connection entry should still be served");
    assert.deepEqual(Object.keys(map[connection.id].quotas ?? {}).sort(), [...VALID_TIERS].sort());
  });

  test(`${provider}: a cache holding ONLY disabled buckets renders as empty`, async () => {
    const connection = await seedConnection(provider);
    providerLimitsDb.setProviderLimitsCache(connection.id, cacheEntry(DISABLED_TIERS) as never);

    const map = await providerLimits.getSanitizedCachedProviderLimitsMap();

    assert.deepEqual(map[connection.id]?.quotas ?? {}, {});
  });

  test(`${provider}: modelQuotas is sanitized on every retained read too`, async () => {
    const connection = await seedConnection(provider);
    providerLimitsDb.setProviderLimitsCache(
      connection.id,
      cacheEntry(VALID_TIERS, [...VALID_TIERS, ...DISABLED_TIERS]) as never
    );
    installFailingUpstream();

    const stale = await providerLimits.fetchAndPersistProviderLimits(connection.id, "manual", {
      allowRotatingRefresh: false,
    });
    assert.deepEqual(
      Object.keys((stale.usage.modelQuotas as object) ?? {}).sort(),
      [...VALID_TIERS].sort(),
      "stale response must filter modelQuotas"
    );

    const bulk = await providerLimits.syncAllProviderLimits({ source: "manual" });
    assert.deepEqual(
      Object.keys(bulk.caches[connection.id]?.modelQuotas ?? {}).sort(),
      [...VALID_TIERS].sort(),
      "bulk fallback must filter modelQuotas"
    );

    const map = await providerLimits.getSanitizedCachedProviderLimitsMap();
    assert.deepEqual(
      Object.keys(map[connection.id]?.modelQuotas ?? {}).sort(),
      [...VALID_TIERS].sort(),
      "cached map must filter modelQuotas"
    );
  });
}

test("a cached entry whose connection was deleted is not served", async () => {
  const connection = await seedConnection("antigravity");
  providerLimitsDb.setProviderLimitsCache(
    connection.id,
    cacheEntry(VALID_TIERS, VALID_TIERS) as never
  );
  await providersDb.deleteProviderConnection(connection.id);

  const map = await providerLimits.getSanitizedCachedProviderLimitsMap();

  assert.equal(map[connection.id], undefined, "orphan cache rows must be dropped");
});

test("antigravity keeps weekly and image quota rows on the stale projection", async () => {
  const connection = await seedConnection("antigravity");
  // The usage service emits these two keys itself: the weekly group bucket and an image
  // model that exposes its own quota. Applying the chat-callable allowlist to them used
  // to erase legitimate rows from a stale response.
  const legitimate = ["gemini_weekly", "gemini-3.1-flash-image", "gemini-4-neon-high"];
  providerLimitsDb.setProviderLimitsCache(
    connection.id,
    cacheEntry([...legitimate, "gemini-4-carbon-disabled"]) as never
  );
  installFailingUpstream();

  const stale = await providerLimits.fetchAndPersistProviderLimits(connection.id, "manual", {
    allowRotatingRefresh: false,
  });

  assert.deepEqual(
    Object.keys(stale.usage.quotas as object).sort(),
    [...legitimate].sort(),
    "legitimate non-chat/group quota keys must survive"
  );
});
