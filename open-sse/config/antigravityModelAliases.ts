import { ANTIGRAVITY_SHARED_MODELS, buildSurfaceCatalog } from "./antigravitySharedModels.ts";

export const ANTIGRAVITY_PUBLIC_MODELS = buildSurfaceCatalog(ANTIGRAVITY_SHARED_MODELS, {
  add: [], // IDE-only models (currently none)
  remove: [], // Models hidden from IDE (currently none)
});

export const ANTIGRAVITY_MODEL_ALIASES = Object.freeze({
  // Gemini Helium (released 2026-12-18). Same tier-in-id shape as the Gemini 4
  // families, but the product dropped the generation number: the upstream ids are
  // `gemini-helium-*` (never `gemini-4-helium-*`). Bare defaults to the High rung
  // (Helium's documented default), extra/max to the fourth rung.
  "gemini-helium": "gemini-helium-high",
  "gemini-helium-extra": "gemini-helium-xhigh",
  "gemini-helium-max": "gemini-helium-xhigh",
  // Gemini 4 Hydrogen. Each rung is its own upstream model id that carries its tier
  // (low|medium|high|xhigh — the catalog's fourth entry is "Extra High"), so tier ids
  // must NOT collapse onto `gemini-4-hydrogen-sonar`: sonar is a separate smaller-output
  // model (65536 vs 262144 output tokens) that does not implement XHIGH and answers 400
  // "Thinking level is unsupported: THINKING_LEVEL_XHIGH" for the fourth rung. Tier ids
  // are served by the cli client profile only; with the ide profile they answer 404 (see
  // antigravityThinkingLevels.ts → resolveAntigravityClientProfileForModel).
  "gemini-4-hydrogen": "gemini-4-hydrogen-high",
  "gemini-4-hydrogen-extra": "gemini-4-hydrogen-xhigh",
  "gemini-4-hydrogen-max": "gemini-4-hydrogen-xhigh",
  // The sibling Gemini 4 families follow the same convention: the bare family name
  // defaults to the High rung, and only Neon has a fourth rung to alias onto
  // (Carbon and Argon stop at High upstream — `gemini-4-argon-xhigh` does not exist
  // and answers 404, so no display alias may point at it).
  "gemini-4-neon": "gemini-4-neon-high",
  "gemini-4-neon-extra": "gemini-4-neon-xhigh",
  "gemini-4-neon-max": "gemini-4-neon-xhigh",
  "gemini-4-carbon": "gemini-4-carbon-high",
  "gemini-4-argon": "gemini-4-argon-high",
  // Gemini 3.8 Flash tiers are served DIRECTLY by the live Cloud Code upstream
  // (v1internal:streamGenerateContent) at their own tier ids. -high/-medium/-low are
  // accepted verbatim; only the bare display id needs a default-tier alias.
  "gemini-3.8-flash": "gemini-3.8-flash-high",
  "gpt-oss-120b": "gpt-oss-120b-medium",
  "gemini-3-pro-image-preview": "gemini-3-pro-image",
  // Legacy Claude display ids → the live upstream ids. The Antigravity OAuth backend
  // serves claude-opus-4-6-thinking and claude-sonnet-4-6 verbatim, plus the Claude 5.5
  // per-tier ids; the bare 5.5 family names default to their High rung because the tier
  // is encoded in the model id, not in a thinking config.
  "gemini-claude-sonnet-4-5": "claude-sonnet-4-6",
  "gemini-claude-sonnet-4-5-thinking": "claude-sonnet-4-6",
  "gemini-claude-opus-4-5-thinking": "claude-opus-4-6-thinking",
  "claude-opus-5-5": "claude-opus-5-5-high",
  "claude-sonnet-5-5": "claude-sonnet-5-5-high",
});

type AntigravityModelAliasMap = Record<string, string>;

/**
 * Per-request upstream-id fallback chains for callable Antigravity tiers.
 *
 * Empty today: the only chain here was for `gemini-3.1-pro-low` → `gemini-3-pro-low`,
 * and both ids retired upstream (HTTP 404, probed 2026-11-29). Keep the map (and
 * `getAntigravityModelFallbacks`) so a future tier can declare a chain without touching
 * the executor.
 */
export const ANTIGRAVITY_PRO_FALLBACK_CHAINS: Readonly<Record<string, readonly string[]>> =
  Object.freeze({});

/**
 * Return the ordered upstream-id fallback chain for `modelId` (the requested id first), or
 * `[]` when the model has no chain (flash, claude, plain pro, etc.). Pure — safe to unit test
 * and to call on every request (returns `[]` cheaply off the happy path's hot models).
 */
export function getAntigravityModelFallbacks(modelId: string): readonly string[] {
  if (!modelId) return [];
  return ANTIGRAVITY_PRO_FALLBACK_CHAINS[modelId] ?? [];
}

export const ANTIGRAVITY_REVERSE_MODEL_ALIASES: AntigravityModelAliasMap = Object.freeze({
  "gemini-3-pro-image": "gemini-3-pro-image-preview",
});

const CLIENT_VISIBLE_MODEL_NAMES = Object.freeze(
  ANTIGRAVITY_PUBLIC_MODELS.reduce<Record<string, string>>((acc, model) => {
    acc[model.id] = model.name;
    return acc;
  }, {})
);

const PUBLIC_MODEL_IDS = new Set(ANTIGRAVITY_PUBLIC_MODELS.map((model) => model.id));
const UPSTREAM_PUBLIC_MODEL_IDS = new Set(
  ANTIGRAVITY_PUBLIC_MODELS.map((model) => resolveAntigravityModelId(model.id))
);

// The authenticated Antigravity `:fetchAvailableModels` response is the source of truth for
// the models enabled for the current account and client version. Keep only known non-chat
// surfaces out of that live catalog; do not require every newly launched chat model to be
// added to this static fallback catalog first.
const ANTIGRAVITY_NON_CHAT_MODEL_IDS = new Set([
  "gemini-3-pro-image-preview",
  "gemini-3.1-flash-image",
  "gemini-3.1-flash-tts-preview",
  "gemini-2.5-flash-preview-tts",
  "tab_flash_lite_preview",
  "tab_jump_flash_lite_preview",
]);

// Non-chat models that still expose user-facing quota buckets. Keep these out of
// chat discovery while allowing Provider Limits to surface their live quota.
const ANTIGRAVITY_QUOTA_VISIBLE_NON_CHAT_MODEL_IDS = new Set([
  "gemini-3-pro-image-preview",
  "gemini-3.1-flash-image",
]);

const ANTIGRAVITY_RETIRED_MODEL_IDS = new Set([
  "gemini-3-pro-preview",
  "gemini-3.1-pro",
  "gemini-3.6-flash-high",
  "gemini-3.6-flash-medium",
  "gemini-3.6-flash-low",
  "gemini-3-flash-agent",
  "gemini-3.5-flash",
  "gemini-3.5-flash-extra-low",
  "gemini-3.5-flash-low",
  "gemini-3.5-flash-high",
  "gemini-3.5-flash-medium",
  "gemini-3.5-flash-preview",
  "gemini-2.5-pro",
  "gemini-2.5-flash-thinking",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-computer-use-preview-10-2025",
  // Retired 2026-11-29 — all of these answered HTTP 404 from the live Cloud Code
  // upstream when probed through the gateway (the Gemini 3.7 Flash line and the
  // Gemini 3.1 Pro ids it replaced). `gemini-3.1-pro-high` is the client-facing
  // alias for `gemini-pro-agent`, so it retires with it.
  "gemini-3.7-flash",
  "gemini-3.7-flash-high",
  "gemini-3.7-flash-medium",
  "gemini-3.7-flash-low",
  "gemini-3.7-flash-tiered",
  "gemini-pro-agent",
  "gemini-3.1-pro-high",
  "gemini-3.1-pro-low",
]);

const ANTIGRAVITY_NON_CHAT_MODEL_PATTERN =
  /(?:^|[-_])(image|imagen|audio|tts|embedding|embed|video|veo)(?:[-_]|$)/i;

export function resolveAntigravityModelId(modelId: string): string {
  if (!modelId) return modelId;
  // Own-property lookup: a plain object literal also carries `constructor`,
  // `__proto__`, `toString`, and friends. Returning those (or a non-string) for a
  // caller that expects a model id makes `findKeyInsensitive` iterate a function and
  // throw. Unknown ids must always come back as themselves.
  if (!Object.prototype.hasOwnProperty.call(ANTIGRAVITY_MODEL_ALIASES, modelId)) {
    return modelId;
  }
  const mapped = (ANTIGRAVITY_MODEL_ALIASES as AntigravityModelAliasMap)[modelId];
  return typeof mapped === "string" && mapped ? mapped : modelId;
}

export function toClientAntigravityModelId(modelId: string): string {
  if (!modelId) return modelId;
  if (!Object.prototype.hasOwnProperty.call(ANTIGRAVITY_REVERSE_MODEL_ALIASES, modelId)) {
    return modelId;
  }
  const mapped = ANTIGRAVITY_REVERSE_MODEL_ALIASES[modelId];
  return typeof mapped === "string" && mapped ? mapped : modelId;
}

// Retired/hidden upstream preview buckets that must be dropped from client-facing usage.
const ANTIGRAVITY_DROPPED_QUOTA_BUCKETS = new Set<string>([
  "gemini-3.5-flash-preview",
  "gemini-3-flash-preview",
]);

/**
 * Keep Antigravity quota buckets in the upstream model-id namespace used by the public
 * catalog, or return `null` when a retired preview bucket should be hidden from clients.
 */
export function toClientAntigravityQuotaModelId(modelId: string): string | null {
  if (!modelId) return null;
  if (
    ANTIGRAVITY_DROPPED_QUOTA_BUCKETS.has(modelId) ||
    ANTIGRAVITY_RETIRED_MODEL_IDS.has(modelId)
  ) {
    return null;
  }
  return toClientAntigravityModelId(modelId);
}

export function getClientVisibleAntigravityModelName(
  modelId: string,
  fallbackName?: string
): string {
  return CLIENT_VISIBLE_MODEL_NAMES[modelId] || fallbackName || modelId;
}

export function isUserCallableAntigravityModelId(modelId: string): boolean {
  if (!modelId) return false;
  const clientId = toClientAntigravityModelId(modelId);
  const upstreamId = resolveAntigravityModelId(modelId);
  return PUBLIC_MODEL_IDS.has(clientId) || UPSTREAM_PUBLIC_MODEL_IDS.has(upstreamId);
}

/**
 * Return whether a model reported by Antigravity's authenticated live catalog is eligible for
 * chat discovery. The upstream response already applies account/subscription gating and marks
 * internal entries with `isInternal`; this predicate only excludes known non-chat surfaces.
 */
export function isDiscoverableAntigravityModelId(modelId: string): boolean {
  const id = modelId.trim();
  if (!id || ANTIGRAVITY_NON_CHAT_MODEL_IDS.has(id) || ANTIGRAVITY_RETIRED_MODEL_IDS.has(id)) {
    return false;
  }
  return !ANTIGRAVITY_NON_CHAT_MODEL_PATTERN.test(id);
}

/**
 * Return whether an Antigravity model quota should be visible to users. Quota
 * visibility is intentionally broader than chat discovery: image-only models
 * are callable through /v1/images/generations and have their own live quota
 * buckets, but must remain excluded from the chat model catalog.
 */
export function isUserVisibleAntigravityQuotaModelId(modelId: string): boolean {
  const id = modelId.trim();
  if (!id) return false;
  return (
    isDiscoverableAntigravityModelId(id) || ANTIGRAVITY_QUOTA_VISIBLE_NON_CHAT_MODEL_IDS.has(id)
  );
}

/**
 * Return whether the id is a quota-bearing NON-CHAT surface (image models). The quota
 * sanitizer keeps these rows but must not fall back to `isDiscoverable...`, which accepts
 * any unknown chat-looking id: that would let arbitrary junk keys through the boundary.
 */
export function isAntigravityQuotaVisibleNonChatModelId(modelId: string): boolean {
  if (typeof modelId !== "string") return false;
  return ANTIGRAVITY_QUOTA_VISIBLE_NON_CHAT_MODEL_IDS.has(modelId.trim());
}
