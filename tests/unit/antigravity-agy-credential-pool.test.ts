// AGY <-> Antigravity credential pool.
//
// `agy/` model strings resolve to provider `antigravity` (open-sse/services/model.ts),
// but accounts imported through the AGY surface are stored with provider="agy"
// (src/app/api/providers/agy-auth/import/route.ts). Both surfaces share the same Cloud
// Code backend and OAuth client, so the credential lookup has to search both ids —
// otherwise an AGY-only account sees the whole catalog and gets
// "404 No active credentials for provider: antigravity" before the executor runs.
//
// This file owns its DATA_DIR and resets it between the two directions.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-agy-pool-"));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.API_KEY_SECRET = process.env.API_KEY_SECRET || "agy-pool-test-secret";

const core = await import("../../src/lib/db/core.ts");
const providersDb = await import("../../src/lib/db/providers.ts");
const auth = await import("../../src/sse/services/auth.ts");

async function resetStorage() {
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(TEST_DATA_DIR, { recursive: true });
}

async function seedOAuthConnection(provider: "agy" | "antigravity") {
  return providersDb.createProviderConnection({
    provider,
    authType: "oauth",
    name: `${provider}-only-account`,
    email: `${provider}@example.com`,
    accessToken: `access-token-${provider}`,
    refreshToken: `refresh-token-${provider}`,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    tokenExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    testStatus: "active",
    priority: 1,
    providerSpecificData: { projectId: "aicode-consumers", clientProfile: "cli" },
  });
}

test("an AGY-only account serves agy/ requests routed as antigravity", async () => {
  await resetStorage();
  const connection = await seedOAuthConnection("agy");

  const selected = await auth.getProviderCredentials("antigravity");

  assert.ok(selected, "antigravity lookup must find the agy connection");
  assert.equal(selected.connectionId, connection.id);
});

test("an Antigravity-only account serves agy/ lookups too", async () => {
  await resetStorage();
  const connection = await seedOAuthConnection("antigravity");

  const selected = await auth.getProviderCredentials("agy");

  assert.ok(selected, "agy lookup must find the antigravity connection");
  assert.equal(selected.connectionId, connection.id);
});
