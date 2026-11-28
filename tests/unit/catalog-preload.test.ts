/**
 * Cold `/v1/models` builds used to resolve hidden flags, capability overrides,
 * context overrides and models.dev pricing with one SQLite query per model
 * (~12k synchronous prepares per build), which blocked the event loop for
 * ~20 s. The catalog builder now runs inside `withModelCatalogPreload()` so
 * every source is bulk-loaded once and the existing getters read the snapshot.
 *
 * This test pins the two properties that make that safe:
 *   1. values inside the preload scope are identical to the per-call DB path
 *      (including customModels-over-modelCompatOverrides precedence), and
 *   2. no per-model query happens inside the scope, including after an await.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-catalog-preload-"));
process.env.DATA_DIR = TEST_DATA_DIR;

const core = await import("../../src/lib/db/core.ts");
const Database = (await import("better-sqlite3")).default;
const { getModelIsHidden } = await import("../../src/lib/db/models.ts");
const { getModelCapabilityOverride } = await import("../../src/lib/db/modelCapabilityOverrides.ts");
const { getModelContextOverride, getModelContextOverrideRecord } =
  await import("../../src/lib/db/modelContextOverrides.ts");
const { getModelsDevPricing } = await import("../../src/lib/modelsDevSync.ts");
const { getActiveModelCatalogPreload, withModelCatalogPreload } =
  await import("../../src/lib/db/catalogPreload.ts");

const PROVIDER = "preload-prov";

let prepareCount = 0;
const originalPrepare = Database.prototype.prepare;
Database.prototype.prepare = function patchedPrepare(sql: string, ...rest: unknown[]) {
  prepareCount += 1;
  return originalPrepare.call(this, sql, ...(rest as []));
};

function seed() {
  const db = core.getDbInstance();
  db.prepare("INSERT OR REPLACE INTO key_value (namespace, key, value) VALUES (?, ?, ?)").run(
    "customModels",
    PROVIDER,
    JSON.stringify([
      { id: "custom-hidden-true", isHidden: true },
      { id: "custom-hidden-false", isHidden: false },
      { id: "Mixed-Case-Model", isHidden: true },
      { id: "null-flag", isHidden: null },
      { id: "no-flag" },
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
}

test.before(() => {
  core.getDbInstance();
  seed();
});

test.after(() => {
  Database.prototype.prepare = originalPrepare;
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
    nullFlagBeatsCompat: getModelIsHidden(PROVIDER, "null-flag"),
    unknown: getModelIsHidden(PROVIDER, "unknown-model"),
  };
  const dbCapability = getModelCapabilityOverride(PROVIDER, "m1", "max_output_tokens");
  const dbInvalidCapability = getModelCapabilityOverride(PROVIDER, "m1", "max_input_tokens");
  const dbContext = getModelContextOverride(PROVIDER, "m1");
  const dbContextRecord = getModelContextOverrideRecord(PROVIDER, "m1");
  const dbPricing = getModelsDevPricing();

  assert.equal(dbHidden.customHiddenTrue, true);
  assert.equal(dbHidden.customFalseBeatsCompatTrue, false);
  assert.equal(dbHidden.compatHiddenTrue, true);
  assert.equal(dbHidden.compatOnlyWhenCustomSilent, true);
  assert.equal(dbHidden.caseInsensitiveCustomFallback, true);
  assert.equal(dbHidden.nullFlagBeatsCompat, false);
  assert.equal(dbHidden.unknown, false);
  assert.equal(dbCapability, 321);
  assert.equal(dbInvalidCapability, null);
  assert.equal(dbContext, 200000);
  assert.equal(dbContextRecord?.source, "auto:discovery");
  assert.deepEqual(dbPricing[PROVIDER], { m1: { input: 1.5, output: 3 } });

  const preloaded = await withModelCatalogPreload(async () => {
    await Promise.resolve(); // ALS must survive the builder's awaits
    return {
      hidden: {
        customHiddenTrue: getModelIsHidden(PROVIDER, "custom-hidden-true"),
        customFalseBeatsCompatTrue: getModelIsHidden(PROVIDER, "custom-hidden-false"),
        compatHiddenTrue: getModelIsHidden(PROVIDER, "compat-hidden-true"),
        compatOnlyWhenCustomSilent: getModelIsHidden(PROVIDER, "no-flag"),
        caseInsensitiveCustomFallback: getModelIsHidden(PROVIDER, "mixed-case-model"),
        nullFlagBeatsCompat: getModelIsHidden(PROVIDER, "null-flag"),
        unknown: getModelIsHidden(PROVIDER, "unknown-model"),
      },
      capability: getModelCapabilityOverride(PROVIDER, "m1", "max_output_tokens"),
      invalidCapability: getModelCapabilityOverride(PROVIDER, "m1", "max_input_tokens"),
      context: getModelContextOverride(PROVIDER, "m1"),
      contextRecord: getModelContextOverrideRecord(PROVIDER, "m1"),
      pricing: getModelsDevPricing(),
    };
  });

  assert.deepEqual(preloaded.hidden, dbHidden);
  assert.equal(preloaded.capability, dbCapability);
  assert.equal(preloaded.invalidCapability, dbInvalidCapability);
  assert.equal(preloaded.context, dbContext);
  assert.equal(preloaded.contextRecord?.realContext, dbContextRecord?.realContext);
  assert.equal(preloaded.contextRecord?.source, dbContextRecord?.source);
  assert.deepEqual(preloaded.pricing, dbPricing);
  assert.equal(getActiveModelCatalogPreload(), null, "scope must not leak after the build");
});

test("getters issue zero queries inside the preload scope", () => {
  withModelCatalogPreload(() => {
    prepareCount = 0;
    getModelIsHidden(PROVIDER, "compat-hidden-true");
    getModelCapabilityOverride(PROVIDER, "m1", "max_output_tokens");
    getModelCapabilityOverride(PROVIDER, "missing-model", "max_token");
    getModelContextOverride(PROVIDER, "m1");
    getModelsDevPricing();
    assert.equal(prepareCount, 0, "per-model getters must not touch SQLite inside the scope");
  });

  prepareCount = 0;
  getModelIsHidden(PROVIDER, "compat-hidden-true");
  assert.ok(prepareCount > 0, "outside the scope the getter still reads SQLite");
});

test("preload costs 4 queries regardless of catalog size", () => {
  // Production cold builds resolve ~1,086 catalog rows through these getters.
  // Before the preload that meant ~12k synchronous queries; now the whole
  // build must pay a constant 4 (hidden flags, capabilities, context, pricing).
  prepareCount = 0;
  withModelCatalogPreload(() => {
    const loadCost = prepareCount;
    assert.ok(loadCost > 0 && loadCost <= 4, `preload must issue 1-4 queries, got ${loadCost}`);
    prepareCount = 0;
    for (let i = 0; i < 1086; i += 1) {
      getModelIsHidden(PROVIDER, `model-${i}`);
      getModelCapabilityOverride(PROVIDER, `model-${i}`, "max_input_tokens");
      getModelCapabilityOverride(PROVIDER, `model-${i}`, "max_output_tokens");
      getModelCapabilityOverride(PROVIDER, `model-${i}`, "max_token");
      getModelContextOverride(PROVIDER, `model-${i}`);
      getModelsDevPricing();
    }
    assert.equal(prepareCount, 0, "6,516 per-model lookups must not prepare any statement");
  });
});
