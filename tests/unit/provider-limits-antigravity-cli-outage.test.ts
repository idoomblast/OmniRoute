// A cli-only quota outage must not wipe the sibling-tier readings.
//
// The ide identity never reports the Gemini 4 tier buckets; they come from the cli
// `:retrieveUserQuota` supplement. Before this fix a cli 503 produced an IDE-only
// reading that looked authoritative, so the single-connection handler and bulk sync
// both replaced the stored Neon/Carbon/Argon quotas. The supplement now reports its
// failure, and Provider Limits merges the last-known-good tier rows back in while
// recording their original read time. A healthy refresh (cli returns buckets, or
// authoritatively returns none) replaces them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-plimits-cli-"));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.API_KEY_SECRET = process.env.API_KEY_SECRET || "plimits-cli-test-secret";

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

const TIER_KEYS = ["gemini-4-neon-high", "gemini-4-carbon-medium", "gemini-4-argon-low"];
const PREVIOUS_READ_AT = "2026-01-01T00:00:00.000Z";

function bucket(modelId: string, remainingFraction = 0.5) {
  return { modelId, remainingFraction, resetTime: "2026-11-27T01:43:41Z" };
}

function installFetch(options: { cliQuotaFails: boolean; cliQuotaBuckets?: string[] }) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const userAgent = new Headers(init?.headers).get("user-agent") || "";
    const profile = userAgent.includes("/cli/") ? "cli" : "ide";

    if (url.includes(":loadCodeAssist")) return Response.json({});
    if (url.includes(":retrieveUserQuotaSummary")) return Response.json({ buckets: [] });
    if (url.includes(":retrieveUserQuota")) {
      if (profile === "cli") {
        if (options.cliQuotaFails) {
          return Response.json({ error: "cli quota unavailable" }, { status: 503 });
        }
        return Response.json({
          buckets: (options.cliQuotaBuckets ?? []).map((id) => bucket(id, 0.4)),
        });
      }
      return Response.json({ buckets: [bucket("gemini-3.8-flash-high", 0.75)] });
    }
    if (url.includes(":fetchAvailableModels")) {
      return Response.json({
        models: {
          "gemini-3.8-flash-high": {
            quotaInfo: { remainingFraction: 1, resetTime: "2026-11-27T01:43:41Z" },
          },
        },
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;
}

async function seedConnection(provider: "antigravity" | "agy") {
  return (await providersDb.createProviderConnection({
    provider,
    authType: "oauth",
    name: `${provider}-cli-outage`,
    email: `${provider}@example.com`,
    accessToken: `access-${provider}-cli`,
    refreshToken: `refresh-${provider}-cli`,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    tokenExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    testStatus: "active",
    priority: 1,
    providerSpecificData: { projectId: "aicode-consumers", clientProfile: "ide" },
  })) as { id: string };
}

function seedTierCache(connectionId: string) {
  const quotas: Record<string, unknown> = {};
  for (const key of TIER_KEYS) {
    quotas[key] = {
      used: 100,
      total: 1000,
      remainingPercentage: 90,
      quotaSource: "retrieveUserQuota",
    };
  }
  providerLimitsDb.setProviderLimitsCache(connectionId, {
    quotas,
    plan: "Pro",
    message: null,
    fetchedAt: PREVIOUS_READ_AT,
    source: "manual",
  });
}

for (const provider of ["antigravity", "agy"] as const) {
  test(`${provider}: a cli-only outage keeps the last-known-good tier quotas`, async () => {
    const connection = await seedConnection(provider);
    seedTierCache(connection.id);
    installFetch({ cliQuotaFails: true });

    const result = await providerLimits.fetchAndPersistProviderLimits(connection.id, "manual", {
      allowRotatingRefresh: false,
    });

    const quotaKeys = Object.keys((result.usage.quotas as object) ?? {});
    for (const tier of TIER_KEYS) {
      assert.ok(quotaKeys.includes(tier), `${tier} must survive a cli-only outage`);
    }
    assert.ok(quotaKeys.includes("gemini-3.8-flash-high"), "the ide reading is still fresh");
    assert.equal(
      result.usage._tierQuotaStaleSince,
      PREVIOUS_READ_AT,
      "retained tiers keep their original read time"
    );
    assert.equal(result.cache.tierStaleSince, PREVIOUS_READ_AT);
  });

  test(`${provider}: consecutive cli outages keep the ORIGINAL retained read time`, async () => {
    const connection = await seedConnection(provider);
    seedTierCache(connection.id);
    installFetch({ cliQuotaFails: true });

    const first = await providerLimits.fetchAndPersistProviderLimits(connection.id, "manual", {
      allowRotatingRefresh: false,
    });
    assert.equal(first.cache.tierStaleSince, PREVIOUS_READ_AT);

    // A second outage before cli recovers must not advance the marker to the first
    // outage's fetch time; the tiers still date back to PREVIOUS_READ_AT.
    const second = await providerLimits.fetchAndPersistProviderLimits(connection.id, "manual", {
      allowRotatingRefresh: false,
    });
    assert.equal(second.cache.tierStaleSince, PREVIOUS_READ_AT);

    const quotaKeys = Object.keys((second.usage.quotas as object) ?? {});
    for (const tier of TIER_KEYS) {
      assert.ok(quotaKeys.includes(tier), `${tier} must still be retained`);
    }
  });

  test(`${provider}: a successful empty cli reading clears the retained tiers`, async () => {
    const connection = await seedConnection(provider);
    seedTierCache(connection.id);
    installFetch({ cliQuotaFails: false, cliQuotaBuckets: [] });

    const result = await providerLimits.fetchAndPersistProviderLimits(connection.id, "manual", {
      allowRotatingRefresh: false,
    });

    const quotaKeys = Object.keys((result.usage.quotas as object) ?? {});
    for (const tier of TIER_KEYS) {
      assert.equal(quotaKeys.includes(tier), false, `${tier} must be cleared, not resurrected`);
    }
    assert.equal(result.cache.tierStaleSince, undefined);
  });

  test(`${provider}: a healthy cli reading replaces the retained tiers`, async () => {
    const connection = await seedConnection(provider);
    seedTierCache(connection.id);
    installFetch({ cliQuotaFails: false, cliQuotaBuckets: ["gemini-4-neon-high"] });

    const result = await providerLimits.fetchAndPersistProviderLimits(connection.id, "manual", {
      allowRotatingRefresh: false,
    });

    const quotas = (result.usage.quotas as Record<string, { remainingPercentage?: number }>) ?? {};
    assert.equal(quotas["gemini-4-neon-high"]?.remainingPercentage, 40);
    assert.equal("gemini-4-argon-low" in quotas, false);
    assert.equal(result.cache.tierStaleSince, undefined);
  });
}
