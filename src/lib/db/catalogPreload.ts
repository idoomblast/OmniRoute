import { AsyncLocalStorage } from "node:async_hooks";
import { getDbInstance } from "./core";

/**
 * Build-local snapshot for the `/v1/models` catalog builder.
 *
 * The builder resolves capabilities, context windows, hidden flags and pricing
 * for every catalog row. Each of those lookups used to hit SQLite (and re-parse
 * the same JSON blobs) once per model, which cost ~12k synchronous queries and
 * 19-28 s of event-loop blocking on a cold catalog build.
 *
 * This module loads every input once per build and exposes it through an
 * AsyncLocalStorage scope. The domain getters consult the active snapshot when
 * one exists and fall back to their previous DB path otherwise, so behaviour
 * outside a catalog build is unchanged.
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
  /** provider -> model -> `isHidden` from the modelCompatOverrides entry. */
  readonly compatHiddenByProvider: ReadonlyMap<string, ReadonlyMap<string, boolean>>;
  /** `${provider}\0${modelId}\0${key}` -> override value. */
  readonly capabilityOverrides: ReadonlyMap<string, number>;
  /** `${provider}\0${modelId}` -> full context-override record. */
  readonly contextOverrides: ReadonlyMap<string, PreloadedContextOverride>;
  /** provider -> { model -> pricing }, the parsed `models_dev_pricing` namespace. */
  readonly modelsDevPricing: Record<string, Record<string, unknown>>;
}

const SEP = "\u0000";

const storage = new AsyncLocalStorage<ModelCatalogPreload>();

export function capabilityOverrideKey(
  provider: string,
  modelId: string,
  key: PreloadCapabilityOverrideKey
): string {
  return `${provider}${SEP}${modelId}${SEP}${key}`;
}

export function contextOverrideKey(provider: string, modelId: string): string {
  return `${provider}${SEP}${modelId}`;
}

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

function toTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function addHidden(
  target: Map<string, Map<string, boolean>>,
  provider: string,
  modelId: string,
  entry: Record<string, unknown>
): void {
  // Mirror the per-call path exactly: only an own `isHidden` property counts
  // (an explicit `null` resolves to false and still overrides the other
  // namespace), and the first entry with a given id wins.
  if (!Object.prototype.hasOwnProperty.call(entry, "isHidden")) return;
  let byModel = target.get(provider);
  if (!byModel) {
    byModel = new Map<string, boolean>();
    target.set(provider, byModel);
  }
  if (byModel.has(modelId)) return;
  byModel.set(modelId, Boolean(entry.isHidden));
}

/**
 * One query for both hidden-model namespaces. The maps stay separate so a
 * customModels entry with an explicit `isHidden` keeps winning over a
 * modelCompatOverrides entry, exactly like `getModelIsHidden()`.
 */
function loadHiddenFlagMaps(): Pick<
  ModelCatalogPreload,
  "customHiddenByProvider" | "customHiddenLowerByProvider" | "compatHiddenByProvider"
> {
  const customHiddenByProvider = new Map<string, Map<string, boolean>>();
  const customHiddenLowerByProvider = new Map<string, Map<string, boolean>>();
  const compatHiddenByProvider = new Map<string, Map<string, boolean>>();

  try {
    const rows = getDbInstance()
      .prepare(
        "SELECT namespace, key, value FROM key_value " +
          "WHERE namespace IN ('modelCompatOverrides', 'customModels')"
      )
      .all() as Array<{ namespace?: unknown; key?: unknown; value?: unknown }>;

    for (const row of rows) {
      const namespace = toTrimmedString(row.namespace);
      const provider = toTrimmedString(row.key);
      const raw = typeof row.value === "string" ? row.value : null;
      if (!provider || raw === null) continue;
      if (namespace !== "customModels" && namespace !== "modelCompatOverrides") continue;

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!Array.isArray(parsed)) continue;

      const target = namespace === "customModels" ? customHiddenByProvider : compatHiddenByProvider;
      for (const entry of parsed) {
        if (!entry || typeof entry !== "object") continue;
        const record = entry as Record<string, unknown>;
        const modelId = toTrimmedString(record.id);
        if (!modelId) continue;
        addHidden(target, provider, modelId, record);
        if (namespace === "customModels") {
          // getCustomModelRow() falls back to a case-insensitive id match.
          addHidden(customHiddenLowerByProvider, provider, modelId.toLowerCase(), record);
        }
      }
    }
  } catch {
    // DB unavailable or pre-migration: empty maps fall back to per-model reads.
  }

  return { customHiddenByProvider, customHiddenLowerByProvider, compatHiddenByProvider };
}

/**
 * One bulk read of `model_capability_overrides`. Rows are validated the same
 * way `getModelCapabilityOverride()` validates a single row: a supported key
 * and a positive integer value.
 */
function loadCapabilityOverrides(): Map<string, number> {
  const map = new Map<string, number>();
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
      const provider = toTrimmedString(row.provider);
      const modelId = toTrimmedString(row.model_id);
      const key = row.override_key;
      if (!provider || !modelId || !isSupportedCapabilityKey(key)) continue;
      const raw = typeof row.override_value === "string" ? row.override_value : null;
      if (raw === null) continue;
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!isPositiveInteger(value)) continue;
      map.set(capabilityOverrideKey(provider, modelId, key), value);
    }
  } catch {
    // Missing table (pre-migration) — leave the map empty.
  }
  return map;
}

/** One bulk read of `model_context_overrides`, keeping the full record shape. */
function loadContextOverrideRecords(): Map<string, PreloadedContextOverride> {
  const map = new Map<string, PreloadedContextOverride>();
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
      const provider = toTrimmedString(row.provider);
      const modelId = toTrimmedString(row.model_id);
      if (!provider || !modelId || !isPositiveInteger(row.real_context)) continue;
      map.set(contextOverrideKey(provider, modelId), {
        provider,
        modelId,
        realContext: row.real_context,
        source: row.source === "auto:discovery" ? "auto:discovery" : "manual",
        refreshedAt: typeof row.refreshed_at === "string" ? row.refreshed_at : "",
      });
    }
  } catch {
    // Missing table (pre-migration) — leave the map empty.
  }
  return map;
}

/** One bulk read of the `models_dev_pricing` namespace, parsed once per build. */
function loadModelsDevPricing(): Record<string, Record<string, unknown>> {
  const pricing: Record<string, Record<string, unknown>> = {};
  try {
    const rows = getDbInstance()
      .prepare("SELECT key, value FROM key_value WHERE namespace = 'models_dev_pricing'")
      .all() as Array<{ key?: unknown; value?: unknown }>;

    for (const row of rows) {
      const key = toTrimmedString(row.key);
      const raw = typeof row.value === "string" ? row.value : null;
      if (!key || raw === null) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          pricing[key] = parsed as Record<string, unknown>;
        }
      } catch {
        console.warn(`[MODELS_DEV] Corrupted pricing data for provider "${key}", skipping`);
      }
    }
  } catch {
    // DB unavailable — leave pricing empty.
  }
  return pricing;
}

/**
 * Load all inputs the catalog builder needs, one bulk query per source.
 * Every loader is failure-tolerant: a missing table yields an empty snapshot
 * and the getters fall back to their previous per-call DB path.
 */
export function loadModelCatalogPreload(): ModelCatalogPreload {
  return {
    ...loadHiddenFlagMaps(),
    capabilityOverrides: loadCapabilityOverrides(),
    contextOverrides: loadContextOverrideRecords(),
    modelsDevPricing: loadModelsDevPricing(),
  };
}

/** Run `fn` inside a freshly loaded catalog preload scope. */
export function withModelCatalogPreload<T>(fn: () => T): T {
  return storage.run(loadModelCatalogPreload(), fn);
}
