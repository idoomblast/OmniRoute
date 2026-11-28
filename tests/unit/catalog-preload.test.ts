/**
 * Cold `/v1/models` builds used to resolve hidden flags, capability overrides,
 * context overrides, models.dev pricing and synced capabilities with one SQLite
 * query per model (~12k synchronous prepares, plus ~110k `model_capabilities`
 * prepares/execs on a cold process), blocking the event loop for ~20 s.
 * The catalog builder now runs inside `withModelCatalogPreload()` so every
 * source is bulk-loaded once and the existing getters read the snapshot.
 *
 * This test pins the properties that make that safe:
 *   1. values inside the preload scope are identical to the per-call DB path
 *      (including customModels-over-modelCompatOverrides precedence and the
 *      case-insensitive customModels fallback),
 *   2. no per-model query happens inside the scope, including after an await,
 *   3. `key_value` read failures still propagate (route must fail closed), and
 *   4. the real `/v1/models` builder issues no per-model capability statements.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-catalog-preload-"));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.API_KEY_SECRET = process.env.API_KEY_SECRET || "catalog-preload-test-secret";

const core = await import("../../src/lib/db/core.ts");
const Database = (await import("better-sqlite3")).default;
const providersDb = await import("../../src/lib/db/providers.ts");
const { getModelIsHidden } = await import("../../src/lib/db/models.ts");
const { getModelCapabilityOverride } = await import("../../src/lib/db/modelCapabilityOverrides.ts");
const { getModelContextOverride, getModelContextOverrideRecord } =
  await import("../../src/lib/db/modelContextOverrides.ts");
const { getModelsDevPricing, getSyncedCapability, ensureCapabilitiesTable } =
  await import("../../src/lib/modelsDevSync.ts");
const { getActiveModelCatalogPreload, loadModelCatalogPreload, withModelCatalogPreload } =
  await import("../../src/lib/db/catalogPreload.ts");
const v1ModelsCatalog = await import("../../src/app/api/v1/models/catalog.ts");

const PROVIDER = "preload-prov";

let prepareCount = 0;
let execCount = 0;
let perModelCapabilityPrepares = 0;
const originalPrepare = Database.prototype.prepare;
const originalExec = Database.prototype.exec;
Database.prototype.prepare = function patchedPrepare(sql: string, ...rest: unknown[]) {
  prepareCount += 1;
  if (String(sql).includes("FROM model_capabilities WHERE provider = ?")) {
    perModelCapabilityPrepares += 1;
  }
  return originalPrepare.call(this, sql, ...(rest as []));
};
Database.prototype.exec = function patchedExec(sql: string, ...rest: unknown[]) {
  execCount += 1;
  return originalExec.call(this, sql, ...(rest as []));
};

function seed() {
  ensureCapabilitiesTable();
  const db = core.getDbInstance();
  db.prepare("INSERT OR REPLACE INTO key_value (namespace, key, value) VALUES (?, ?, ?)").run(
    "customModels",
    PROVIDER,
    JSON.stringify([
      { id: "custom-hidden-true", isHidden: true },
      { id: "custom-hidden-false", isHidden: false },
      { id: "Mixed-Case-Model", isHidden: true },
      { id: "Exact-Case-Wins", isHidden: true },
      { id: "exact-case-wins" },
      { id: "null-flag", isHidden: null },
      { id: "no-flag" },
      { id: "dup-first-no-flag" },
      { id: "dup-first-no-flag", isHidden: true },
    ])
  );
  db.prepare("INSERT OR REPLACE INTO key_value (namespace, key, value) VALUES (?, ?, ?)").run(
    "modelCompatOverrides",
    PROVIDER,
    JSON.stringify([
      { id: "compat-hidden-true", isHidden: true },
      { id: "custom-hidden-false", isHidden: true },
      { id: "null-flag", isHidden: true },
      { id: "no-flag", isHidden: true },
    ])
  );
  db.prepare(
    "INSERT OR REPLACE INTO model_capability_overrides " +
      "(provider, model_id, override_key, override_value, refreshed_at) " +
      "VALUES (?, ?, ?, ?, datetime('now'))"
  ).run(PROVIDER, "m1", "max_output_tokens", JSON.stringify(321));
  db.prepare(
    "INSERT OR REPLACE INTO model_capability_overrides " +
      "(provider, model_id, override_key, override_value, refreshed_at) " +
      "VALUES (?, ?, ?, ?, datetime('now'))"
  ).run(PROVIDER, "m1", "max_input_tokens", JSON.stringify("not-a-number"));
  db.prepare(
    "INSERT OR REPLACE INTO model_context_overrides " +
      "(provider, model_id, real_context, source, refreshed_at) " +
      "VALUES (?, ?, ?, ?, datetime('now'))"
  ).run(PROVIDER, "m1", 200000, "auto:discovery");
  db.prepare("INSERT OR REPLACE INTO key_value (namespace, key, value) VALUES (?, ?, ?)").run(
    "models_dev_pricing",
    PROVIDER,
    JSON.stringify({ m1: { input: 1.5, output: 3 } })
  );
  db.prepare(
    "INSERT OR REPLACE INTO model_capabilities (provider, model_id, limit_context) VALUES (?, ?, ?)"
  ).run(PROVIDER, "m1", 128000);
}

test.before(async () => {
  core.getDbInstance();
  seed();
  await providersDb.createProviderConnection({
    provider: "openai",
    authType: "apikey",
    name: "builder-preload-check",
    apiKey: "sk-test",
    isActive: true,
    testStatus: "active",
    providerSpecificData: {},
  });
});

test.after(() => {
  Database.prototype.prepare = originalPrepare;
  Database.prototype.exec = originalExec;
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test("preload scope returns the same values as the per-call DB path", async () => {
  const dbHidden = {
    customHiddenTrue: getModelIsHidden(PROVIDER, "custom-hidden-true"),
    customFalseBeatsCompatTrue: getModelIsHidden(PROVIDER, "custom-hidden-false"),
    compatHiddenTrue: getModelIsHidden(PROVIDER, "compat-hidden-true"),
    compatOnlyWhenCustomSilent: getModelIsHidden(PROVIDER, "no-flag"),
    caseInsensitiveCustomFallback: getModelIsHidden(PROVIDER, "mixed-case-model"),
    exactCaseStopsCaseFallback: getModelIsHidden(PROVIDER, "exact-case-wins"),
    exactCaseEntryStillHidden: getModelIsHidden(PROVIDER, "Exact-Case-Wins"),
    nullFlagBeatsCompat: getModelIsHidden(PROVIDER, "null-flag"),
    duplicateFirstEntryWins: getModelIsHidden(PROVIDER, "dup-first-no-flag"),
    unknown: getModelIsHidden(PROVIDER, "unknown-model"),
  };
  const dbCapability = getModelCapabilityOverride(PROVIDER, "m1", "max_output_tokens");
  const dbInvalidCapability = getModelCapabilityOverride(PROVIDER, "m1", "max_input_tokens");
  const dbContext = getModelContextOverride(PROVIDER, "m1");
  const dbContextRecord = getModelContextOverrideRecord(PROVIDER, "m1");
  const dbPricing = getModelsDevPricing();
  const dbSyncedCapability = getSyncedCapability(PROVIDER, "m1");

  assert.equal(dbHidden.customHiddenTrue, true);
  assert.equal(dbHidden.customFalseBeatsCompatTrue, false);
  assert.equal(dbHidden.compatHiddenTrue, true);
  assert.equal(dbHidden.compatOnlyWhenCustomSilent, true);
  assert.equal(dbHidden.caseInsensitiveCustomFallback, true);
  assert.equal(dbHidden.exactCaseStopsCaseFallback, false);
  assert.equal(dbHidden.exactCaseEntryStillHidden, true);
  assert.equal(dbHidden.nullFlagBeatsCompat, false);
  assert.equal(dbHidden.duplicateFirstEntryWins, false);
  assert.equal(dbHidden.unknown, false);
  assert.equal(dbCapability, 321);
  assert.equal(dbInvalidCapability, null);
  assert.equal(dbContext, 200000);
  assert.equal(dbContextRecord?.source, "auto:discovery");
  assert.deepEqual(dbPricing[PROVIDER], { m1: { input: 1.5, output: 3 } });
  assert.equal(dbSyncedCapability?.limit_context, 128000);

  const preloaded = await withModelCatalogPreload(async () => {
    await Promise.resolve(); // ALS must survive the builder's awaits
    return {
      hidden: {
        customHiddenTrue: getModelIsHidden(PROVIDER, "custom-hidden-true"),
        customFalseBeatsCompatTrue: getModelIsHidden(PROVIDER, "custom-hidden-false"),
        compatHiddenTrue: getModelIsHidden(PROVIDER, "compat-hidden-true"),
        compatOnlyWhenCustomSilent: getModelIsHidden(PROVIDER, "no-flag"),
        caseInsensitiveCustomFallback: getModelIsHidden(PROVIDER, "mixed-case-model"),
        exactCaseStopsCaseFallback: getModelIsHidden(PROVIDER, "exact-case-wins"),
        exactCaseEntryStillHidden: getModelIsHidden(PROVIDER, "Exact-Case-Wins"),
        nullFlagBeatsCompat: getModelIsHidden(PROVIDER, "null-flag"),
        duplicateFirstEntryWins: getModelIsHidden(PROVIDER, "dup-first-no-flag"),
        unknown: getModelIsHidden(PROVIDER, "unknown-model"),
      },
      capability: getModelCapabilityOverride(PROVIDER, "m1", "max_output_tokens"),
      invalidCapability: getModelCapabilityOverride(PROVIDER, "m1", "max_input_tokens"),
      context: getModelContextOverride(PROVIDER, "m1"),
      contextRecord: getModelContextOverrideRecord(PROVIDER, "m1"),
      pricing: getModelsDevPricing(),
      syncedCapability: getSyncedCapability(PROVIDER, "m1"),
    };
  });

  assert.deepEqual(preloaded.hidden, dbHidden);
  assert.equal(preloaded.capability, dbCapability);
  assert.equal(preloaded.invalidCapability, dbInvalidCapability);
  assert.equal(preloaded.context, dbContext);
  assert.equal(preloaded.contextRecord?.realContext, dbContextRecord?.realContext);
  assert.equal(preloaded.contextRecord?.source, dbContextRecord?.source);
  assert.deepEqual(preloaded.pricing, dbPricing);
  assert.deepEqual(preloaded.syncedCapability, dbSyncedCapability);
  assert.equal(getActiveModelCatalogPreload(), null, "scope must not leak after the build");
});

test("getters issue zero queries inside the preload scope", () => {
  withModelCatalogPreload(() => {
    prepareCount = 0;
    execCount = 0;
    getModelIsHidden(PROVIDER, "compat-hidden-true");
    getModelCapabilityOverride(PROVIDER, "m1", "max_output_tokens");
    getModelCapabilityOverride(PROVIDER, "missing-model", "max_token");
    getModelContextOverride(PROVIDER, "m1");
    getModelsDevPricing();
    getSyncedCapability(PROVIDER, "m1");
    getSyncedCapability(PROVIDER, "missing-model");
    assert.equal(prepareCount, 0, "per-model getters must not touch SQLite inside the scope");
    assert.equal(execCount, 0, "per-model getters must not exec DDL inside the scope");
  });

  prepareCount = 0;
  getModelIsHidden(PROVIDER, "compat-hidden-true");
  assert.ok(prepareCount > 0, "outside the scope the getter still reads SQLite");
});

test("preload costs one bulk query per source regardless of catalog size", () => {
  // Production cold builds resolve ~1,086 catalog rows through these getters.
  // Before the preload that meant ~12k synchronous queries plus ~110k
  // model_capabilities prepares/execs; now the whole build pays 5 bulk reads.
  prepareCount = 0;
  execCount = 0;
  withModelCatalogPreload(() => {
    const loadPrepares = prepareCount;
    const loadExecs = execCount;
    assert.ok(
      loadPrepares > 0 && loadPrepares <= 5,
      `preload prepares out of range: ${loadPrepares}`
    );
    assert.equal(loadExecs, 0, "preload must not exec DDL");
    prepareCount = 0;
    execCount = 0;
    for (let i = 0; i < 1086; i += 1) {
      getModelIsHidden(PROVIDER, `model-${i}`);
      getModelCapabilityOverride(PROVIDER, `model-${i}`, "max_input_tokens");
      getModelCapabilityOverride(PROVIDER, `model-${i}`, "max_output_tokens");
      getModelCapabilityOverride(PROVIDER, `model-${i}`, "max_token");
      getModelContextOverride(PROVIDER, `model-${i}`);
      getModelsDevPricing();
      getSyncedCapability(PROVIDER, `model-${i}`);
    }
    assert.equal(prepareCount, 0, "7,602 per-model lookups must not prepare any statement");
    assert.equal(execCount, 0, "7,602 per-model lookups must not exec any DDL");
  });
});

test("key_value read failures propagate out of the preload", () => {
  const db = core.getDbInstance();
  const patched = db.prepare.bind(db);
  db.prepare = ((sql: string) => {
    if (String(sql).includes("FROM key_value WHERE namespace IN")) {
      throw new Error("key_value bulk boom");
    }
    return patched(sql);
  }) as typeof db.prepare;

  try {
    assert.throws(() => loadModelCatalogPreload(), /key_value bulk boom/);
  } finally {
    db.prepare = patched;
  }
});

test("real /v1/models builder issues no per-model capability statements", async () => {
  prepareCount = 0;
  execCount = 0;
  perModelCapabilityPrepares = 0;

  const response = await v1ModelsCatalog.getUnifiedModelsResponse(
    new Request("http://localhost/api/v1/models")
  );
  const body = (await response.json()) as { data?: unknown[] };

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(body.data) && body.data.length > 0);
  assert.equal(
    perModelCapabilityPrepares,
    0,
    "cold builder must not prepare a per-model model_capabilities statement"
  );
  assert.ok(prepareCount < 1000, `builder issued ${prepareCount} prepares`);
  assert.ok(execCount < 200, `builder issued ${execCount} execs`);
});
