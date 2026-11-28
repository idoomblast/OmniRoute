import { AsyncLocalStorage } from "node:async_hooks";
import { getDbInstance } from "./core";

/**
 * Build-local snapshot for the `/v1/models` catalog builder.
 *
 * The builder resolves capabilities, context windows, hidden flags and pricing
 * for every catalog row. Each of those lookups used to hit SQLite (and re-parse
 * the same JSON blobs) once per model, which cost ~12k synchronous queries and
 * 19-28 s of event-loop blocking on a cold catalog build. The synced
 * `model_capabilities` lookup added another ~110k `prepare()`/`exec()` calls on
 * a cold process, because its module cache is only populated after a full
 * `getSyncedCapabilities()` read.
 *
 * This module loads every input once per build and exposes it through an
 * AsyncLocalStorage scope. The domain getters consult the active snapshot when
 * one exists and fall back to their previous DB path otherwise, so behaviour
 * outside a catalog build is unchanged.
 *
 * Error semantics are deliberate:
 * - `key_value` and `model_capabilities` are core read paths whose failures
 *   must reach the route's 500 handler, so their loaders rethrow (a missing
 *   `model_capabilities` table is tolerated, matching `ensureCapabilitiesTable`
 *   creating an empty table).
 * - `model_capability_overrides` / `model_context_overrides` are optional
 *   tables whose DB getters already swallow errors and return null, so their
 *   loaders do the same.
 */

export type PreloadCapabilityOverrideKey = "max_input_tokens" | "max_output_tokens" | "max_token";

export interface PreloadedContextOverride {
  provider: string;
  modelId: string;
  realContext: number;
  source: "manual" | "auto:discovery";
  refreshedAt: string;
}

export interface ModelCatalogPreload {
  /** provider -> model -> explicit `isHidden` from the customModels entry. */
  readonly customHiddenByProvider: ReadonlyMap<string, ReadonlyMap<string, boolean>>;
  /** Same as `customHiddenByProvider`, keyed by lowercased model id (case-insensitive fallback). */
  readonly customHiddenLowerByProvider: ReadonlyMap<string, ReadonlyMap<string, boolean>>;
  /**
   * provider -> model ids that have an exact `customModels` entry, whether or
   * not that entry carries `isHidden`. `getCustomModelRow()` stops at the first
   * exact match, so the case-insensitive fallback below must only apply when
   * this set has no entry for the id.
   */
  readonly customSeenByProvider: ReadonlyMap<string, ReadonlySet<string>>;
  /** provider -> model -> `isHidden` from the modelCompatOverrides entry. */
  readonly compatHiddenByProvider: ReadonlyMap<string, ReadonlyMap<string, boolean>>;
  /** provider -> modelId -> override key -> value. */
  readonly capabilityOverrides: ReadonlyMap<
    string,
    ReadonlyMap<string, ReadonlyMap<string, number>>
  >;
  /** provider -> modelId -> full context-override record. */
  readonly contextOverrides: ReadonlyMap<string, ReadonlyMap<string, PreloadedContextOverride>>;
  /** provider -> { modelId -> pricing }, the parsed `models_dev_pricing` namespace. */
  readonly modelsDevPricing: Record<string, unknown>;
  /** provider -> modelId -> raw `model_capabilities` row (mapped by the caller). */
  readonly syncedCapabilities: ReadonlyMap<string, ReadonlyMap<string, Record<string, unknown>>>;
}

const storage = new AsyncLocalStorage<ModelCatalogPreload>();

/** The snapshot active for the current async execution, or null outside a build. */
export function getActiveModelCatalogPreload(): ModelCatalogPreload | null {
  return storage.getStore() ?? null;
}

/** Run `fn` with `preload` active for this async execution chain only. */
export function runWithModelCatalogPreload<T>(preload: ModelCatalogPreload, fn: () => T): T {
  return storage.run(preload, fn);
}

function isSupportedCapabilityKey(value: unknown): value is PreloadCapabilityOverrideKey {
  return value === "max_input_tokens" || value === "max_output_tokens" || value === "max_token";
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function addHidden(
  target: Map<string, Map<string, boolean>>,
  seen: Map<string, Set<string>>,
  provider: string,
  modelId: string,
  entry: Record<string, unknown>
): void {
  let byModel = target.get(provider);
  if (!byModel) {
    byModel = new Map<string, boolean>();
    target.set(provider, byModel);
  }
  let seenIds = seen.get(provider);
  if (!seenIds) {
    seenIds = new Set<string>();
    seen.set(provider, seenIds);
  }
  // Mirror `find()`: the first entry with this id wins, whether or not it
  // carries an `isHidden` property. A later duplicate must not override it.
  if (seenIds.has(modelId)) return;
  seenIds.add(modelId);
  if (!Object.prototype.hasOwnProperty.call(entry, "isHidden")) return;
  byModel.set(modelId, Boolean(entry.isHidden));
}

/**
 * One query for both hidden-model namespaces. Ids are matched exactly, like
 * `getCustomModelRow()` and `readCompatList()`; a customModels entry with an
 * explicit `isHidden` still wins over a modelCompatOverrides entry because the
 * two maps are consulted in that order by `getModelIsHidden()`.
 *
 * Errors are NOT swallowed: a `key_value` read failure must reach the route's
 * 500 handler, exactly like the per-call path this replaces.
 */
function loadHiddenFlagMaps(): Pick<
  ModelCatalogPreload,
  | "customHiddenByProvider"
  | "customHiddenLowerByProvider"
  | "customSeenByProvider"
  | "compatHiddenByProvider"
> {
  const customHiddenByProvider = new Map<string, Map<string, boolean>>();
  const customHiddenLowerByProvider = new Map<string, Map<string, boolean>>();
  const compatHiddenByProvider = new Map<string, Map<string, boolean>>();
  const customSeen = new Map<string, Set<string>>();
  const customLowerSeen = new Map<string, Set<string>>();
  const compatSeen = new Map<string, Set<string>>();

  const rows = getDbInstance()
    .prepare(
      "SELECT namespace, key, value FROM key_value " +
        "WHERE namespace IN ('modelCompatOverrides', 'customModels')"
    )
    .all() as Array<{ namespace?: unknown; key?: unknown; value?: unknown }>;

  for (const row of rows) {
    const namespace = row.namespace;
    const provider = row.key;
    const raw = typeof row.value === "string" ? row.value : null;
    if (!isNonEmptyString(provider) || raw === null) continue;
    if (namespace !== "customModels" && namespace !== "modelCompatOverrides") continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!Array.isArray(parsed)) continue;

    const isCustom = namespace === "customModels";
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const modelId = record.id;
      if (!isNonEmptyString(modelId)) continue;

      if (isCustom) {
        addHidden(customHiddenByProvider, customSeen, provider, modelId, record);
        addHidden(
          customHiddenLowerByProvider,
          customLowerSeen,
          provider,
          modelId.toLowerCase(),
          record
        );
      } else {
        addHidden(compatHiddenByProvider, compatSeen, provider, modelId, record);
      }
    }
  }

  return {
    customHiddenByProvider,
    customHiddenLowerByProvider,
    customSeenByProvider: customSeen,
    compatHiddenByProvider,
  };
}

/**
 * One bulk read of `model_capability_overrides`. Rows are validated the same
 * way `getModelCapabilityOverride()` validates a single row: a supported key
 * and a positive integer value. Errors are swallowed because that getter
 * already returns null on any DB error.
 */
function loadCapabilityOverrides(): Map<string, Map<string, Map<string, number>>> {
  const map = new Map<string, Map<string, Map<string, number>>>();
  try {
    const rows = getDbInstance()
      .prepare(
        "SELECT provider, model_id, override_key, override_value " +
          "FROM model_capability_overrides"
      )
      .all() as Array<{
      provider?: unknown;
      model_id?: unknown;
      override_key?: unknown;
      override_value?: unknown;
    }>;

    for (const row of rows) {
      const provider = row.provider;
      const modelId = row.model_id;
      const key = row.override_key;
      if (!isNonEmptyString(provider) || !isNonEmptyString(modelId)) continue;
      if (!isSupportedCapabilityKey(key)) continue;
      const raw = typeof row.override_value === "string" ? row.override_value : null;
      if (raw === null) continue;
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!isPositiveInteger(value)) continue;

      let byModel = map.get(provider);
      if (!byModel) {
        byModel = new Map<string, Map<string, number>>();
        map.set(provider, byModel);
      }
      let byKey = byModel.get(modelId);
      if (!byKey) {
        byKey = new Map<string, number>();
        byModel.set(modelId, byKey);
      }
      byKey.set(key, value);
    }
  } catch {
    // Optional table (pre-migration); the per-call getter also returns null.
  }
  return map;
}

/**
 * One bulk read of `model_context_overrides`, keeping the raw record shape so
 * `getModelContextOverrideRecord()` returns identical values. Errors are
 * swallowed because that getter already swallows them.
 */
function loadContextOverrideRecords(): Map<string, Map<string, PreloadedContextOverride>> {
  const map = new Map<string, Map<string, PreloadedContextOverride>>();
  try {
    const rows = getDbInstance()
      .prepare(
        "SELECT provider, model_id, real_context, source, refreshed_at " +
          "FROM model_context_overrides"
      )
      .all() as Array<{
      provider?: unknown;
      model_id?: unknown;
      real_context?: unknown;
      source?: unknown;
      refreshed_at?: unknown;
    }>;

    for (const row of rows) {
      const provider = row.provider;
      const modelId = row.model_id;
      if (!isNonEmptyString(provider) || !isNonEmptyString(modelId)) continue;

      let byModel = map.get(provider);
      if (!byModel) {
        byModel = new Map<string, PreloadedContextOverride>();
        map.set(provider, byModel);
      }
      byModel.set(modelId, {
        provider,
        modelId,
        realContext: row.real_context as number,
        source: row.source === "auto:discovery" ? "auto:discovery" : "manual",
        refreshedAt: row.refreshed_at as string,
      });
    }
  } catch {
    // Optional table (pre-migration); the per-call getter also returns null.
  }
  return map;
}

/**
 * One bulk read of the `models_dev_pricing` namespace, parsed once per build.
 * A parse failure on a single row is skipped (same warning as the per-call
 * getter), but a query failure propagates: the per-call getter never catches it.
 */
function loadModelsDevPricing(): Record<string, unknown> {
  const pricing: Record<string, unknown> = {};
  const rows = getDbInstance()
    .prepare("SELECT key, value FROM key_value WHERE namespace = 'models_dev_pricing'")
    .all() as Array<{ key?: unknown; value?: unknown }>;

  for (const row of rows) {
    const key = row.key;
    const raw = typeof row.value === "string" ? row.value : null;
    if (!isNonEmptyString(key) || raw === null) continue;
    try {
      pricing[key] = JSON.parse(raw);
    } catch {
      console.warn(`[MODELS_DEV] Corrupted pricing data for provider "${key}", skipping`);
    }
  }
  return pricing;
}

/**
 * One bulk read of `model_capabilities`. A missing table is tolerated because
 * the per-call path's `ensureCapabilitiesTable()` would create an empty one;
 * every other error propagates so the route still fails closed.
 */
function loadSyncedCapabilityRows(): Map<string, Map<string, Record<string, unknown>>> {
  const map = new Map<string, Map<string, Record<string, unknown>>>();
  let rows: Array<Record<string, unknown>>;
  try {
    rows = getDbInstance().prepare("SELECT * FROM model_capabilities").all() as Array<
      Record<string, unknown>
    >;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no such table/i.test(message)) return map;
    throw error;
  }

  for (const row of rows) {
    const provider = row.provider;
    const modelId = row.model_id;
    if (!isNonEmptyString(provider) || !isNonEmptyString(modelId)) continue;
    let byModel = map.get(provider);
    if (!byModel) {
      byModel = new Map<string, Record<string, unknown>>();
      map.set(provider, byModel);
    }
    byModel.set(modelId, row);
  }
  return map;
}

/**
 * Load all inputs the catalog builder needs, one bulk query per source.
 * Core read paths rethrow so the route keeps failing closed; optional
 * migration tables degrade to empty maps like their per-call getters do.
 */
export function loadModelCatalogPreload(): ModelCatalogPreload {
  return {
    ...loadHiddenFlagMaps(),
    capabilityOverrides: loadCapabilityOverrides(),
    contextOverrides: loadContextOverrideRecords(),
    modelsDevPricing: loadModelsDevPricing(),
    syncedCapabilities: loadSyncedCapabilityRows(),
  };
}

/** Run `fn` inside a freshly loaded catalog preload scope. */
export function withModelCatalogPreload<T>(fn: () => T): T {
  return storage.run(loadModelCatalogPreload(), fn);
}
