// Gemini 4 tier families on the Antigravity / Cloud Code surface.
//
// The authoritative source is the authenticated `:fetchAvailableModels` response
// fetched with the cli client profile. Live probe 2026-11-29 (consumer OAuth
// account with cli entitlement, cli 1.2.8 identity):
//
//   gemini-4-hydrogen-low | -medium | -high | -xhigh   maxOutputTokens 262144
//   gemini-4-hydrogen-sonar                           maxOutputTokens  65536  (separate model)
//   gemini-4-neon-low     | -medium | -high | -xhigh   maxOutputTokens 262144
//   gemini-4-carbon-low   | -medium | -high            maxOutputTokens 262144
//   gemini-4-argon-low    | -medium | -high            maxOutputTokens  65536
//
// Each rung is its own model id carrying its tier — same shape as Gemini 3.7/3.8 —
// NOT a `thinkingLevel` rewrite on one shared id.
//
// Three facts that are easy to get wrong:
//
//  1. `gemini-4-hydrogen-sonar` is NOT a shared family id. It is a separate,
//     smaller-output model (65536) that does NOT implement XHIGH; asking it for the
//     fourth rung answers 400 "Thinking level is unsupported: THINKING_LEVEL_XHIGH".
//     The tier ids do not answer that — they return 200 and carry the tier themselves.
//  2. The tier ids are served by the **cli** client profile only. With the ide
//     profile — the repo default — every family tier answers 404 "Requested entity
//     was not found" and the ide catalog does not list them at all (probed
//     2026-11-29: ide 21 models, cli 37).
//  3. The rung sets are NOT uniform. `hydrogen` and `neon` publish four rungs,
//     `carbon` and `argon` stop at `high`. Argon also rejects a contradictory level
//     outright: `gemini-4-argon-low` with `thinkingLevel: "xhigh"` answers 400
//     "Thinking level XHIGH is not supported for this model". So the id set stays an
//     exact enumeration and tier fields are still stripped before dispatch.
//
// Gemini Helium (released 2026-12-18) uses the same tier-in-id contract without
// the "4" prefix: `gemini-helium-{low,medium,high,xhigh}`, all at 262144 output
// (cli 1.5.19 `:fetchAvailableModels`, probed 2026-12-22). Like the Gemini 4
// families, the separate `-tiered-*` role-backing ids are NOT rungs of the plain
// family and stay out of the tier set.

// Consequences for the executor: a Gemini 4 tier id must reach the upstream with
// the cli profile, must keep its own model id (never resolve onto `-sonar`), and
// must not be handed a tier `thinkingLevel`/`thinkingBudget` that contradicts the id.

/** Client-facing tier suffix -> the default Hydrogen rung that implements it. */
export const ANTIGRAVITY_GEMINI4_TIER_MODELS = Object.freeze({
  low: "gemini-4-hydrogen-low",
  medium: "gemini-4-hydrogen-medium",
  high: "gemini-4-hydrogen-high",
  xhigh: "gemini-4-hydrogen-xhigh",
} as const);

export type AntigravityGemini4Tier = keyof typeof ANTIGRAVITY_GEMINI4_TIER_MODELS;

/** Client-facing tier suffix -> the Gemini Helium rung that implements it. */
export const ANTIGRAVITY_GEMINI_HELIUM_TIER_MODELS = Object.freeze({
  low: "gemini-helium-low",
  medium: "gemini-helium-medium",
  high: "gemini-helium-high",
  xhigh: "gemini-helium-xhigh",
} as const);

export type AntigravityGeminiHeliumTier = keyof typeof ANTIGRAVITY_GEMINI_HELIUM_TIER_MODELS;

/** Tier suffixes in ascending order, as advertised by the catalog. */
export const ANTIGRAVITY_GEMINI4_TIER_SUFFIXES = Object.freeze([
  "low",
  "medium",
  "high",
  "xhigh",
] as const);

/**
 * Rungs each Gemini 4 family actually serves, measured from the live cli catalog.
 *
 * An explicit per-family table rather than a `gemini-4-[a-z]+-(...)` wildcard:
 * `gemini-4-carbon-xhigh` and `gemini-4-argon-xhigh` do not exist upstream, and a
 * wildcard would force the cli profile on (and strip thinking fields from) ids that
 * can never answer. `gemini-4-hydrogen-tiered-*` is likewise NOT a rung of the plain
 * family — it is a separate tiered bucket — so it stays out of this table.
 */
export const ANTIGRAVITY_GEMINI4_FAMILY_TIERS = Object.freeze({
  hydrogen: ANTIGRAVITY_GEMINI4_TIER_SUFFIXES,
  neon: ANTIGRAVITY_GEMINI4_TIER_SUFFIXES,
  carbon: Object.freeze(["low", "medium", "high"] as const),
  argon: Object.freeze(["low", "medium", "high"] as const),
} as const);

export type AntigravityGemini4Family = keyof typeof ANTIGRAVITY_GEMINI4_FAMILY_TIERS | "helium";

/**
 * Every callable tier-in-id model across the Gemini 4 families and Gemini Helium.
 * Model ids carrying a reasoning tier baked into the name need the cli surface, and
 * must not be rewritten onto another id or handed a contradicting level.
 */
const GEMINI4_TIER_MODEL_IDS: ReadonlySet<string> = new Set(
  Object.entries(ANTIGRAVITY_GEMINI4_FAMILY_TIERS).flatMap(([family, tiers]) =>
    tiers.map((tier) => `gemini-4-${family}-${tier}`)
  )
);

const GEMINI_HELIUM_TIER_MODEL_IDS: ReadonlySet<string> = new Set(
  Object.values(ANTIGRAVITY_GEMINI_HELIUM_TIER_MODELS)
);

export function isAntigravityGemini4TierModel(modelId: string | null | undefined): boolean {
  if (typeof modelId !== "string") return false;
  const bare = (modelId.trim().split("/").pop() ?? "").toLowerCase();
  return GEMINI4_TIER_MODEL_IDS.has(bare) || GEMINI_HELIUM_TIER_MODEL_IDS.has(bare);
}

/**
 * `gemini-4-carbon-disabled`, `gemini-4-argon-disabled`, and `gemini-4-neon-disabled`
 * are advertised by the cli catalog for accounts that are NOT entitled to them. They
 * carry no quota and answer 404 on generation, so they must never reach the public
 * catalog. Entitled accounts get the plain ids instead (probe 2026-11-29 saw no
 * `*-disabled` entries at all on an entitled Pro account).
 *
 * Lives here rather than in the discovery normalizer because both the write path
 * (discovery) and the read path (`/v1/models` synced rows) have to reject them: a row
 * synced before this rule existed would otherwise stay visible indefinitely.
 */
export function isDisabledAntigravityModelId(modelId: string | null | undefined): boolean {
  if (typeof modelId !== "string") return false;
  return /-disabled$/i.test(modelId.trim());
}

/**
 * Split a tier id into its family and rung, or null when the id is not a callable
 * tier id. `gemini-4-hydrogen-sonar`, the `-tiered-*` variants, bare family
 * ids, and rungs a family does not serve (`gemini-4-argon-xhigh`) all return null.
 * Gemini Helium's four rungs (`gemini-helium-{low,medium,high,xhigh}`) parse to
 * family `helium` with their rung.
 */
export function parseAntigravityGemini4TierModelId(
  modelId: string | null | undefined
): { family: AntigravityGemini4Family; tier: string } | null {
  if (!isAntigravityGemini4TierModel(modelId)) return null;
  const bare = (modelId as string).trim().split("/").pop()!.toLowerCase();
  if (bare.startsWith("gemini-helium-")) {
    return {
      family: "helium",
      tier: bare.slice("gemini-helium-".length),
    };
  }
  const rest = bare.slice("gemini-4-".length);
  const separator = rest.lastIndexOf("-");
  if (separator <= 0) return null;
  return {
    family: rest.slice(0, separator) as AntigravityGemini4Family,
    tier: rest.slice(separator + 1),
  };
}

/**
 * The tier a Gemini 4 tier id encodes, or null when the id does not encode one.
 * Accepts the exact per-family rungs in `GEMINI4_TIER_MODEL_IDS` (Hydrogen and Neon
 * low/medium/high/xhigh; Carbon and Argon low/medium/high). `gemini-4-hydrogen-sonar`,
 * the `-tiered-*` variants, bare family ids, `*-disabled` ids, and any rung a family
 * does not serve return null. The family is available through
 * `parseAntigravityGemini4TierModelId`.
 */
export function antigravityGemini4TierFromModelId(
  modelId: string | null | undefined
): AntigravityGemini4Tier | null {
  const parsed = parseAntigravityGemini4TierModelId(modelId);
  return parsed ? (parsed.tier as AntigravityGemini4Tier) : null;
}

/**
 * Resolve a client tier request onto a real upstream id for the Hydrogen family.
 *
 * `extra` / `extra-high` / `max` are accepted for client compatibility and mean the
 * fourth rung, which the catalog calls `xhigh` ("Extra High"). Unknown names return
 * null so the caller falls through to the model id the client actually sent.
 */
export function antigravityGemini4TierModelForTier(tier: string | null | undefined): string | null {
  if (typeof tier !== "string") return null;
  switch (tier.trim().toLowerCase()) {
    case "low":
    case "minimal":
      return ANTIGRAVITY_GEMINI4_TIER_MODELS.low;
    case "medium":
      return ANTIGRAVITY_GEMINI4_TIER_MODELS.medium;
    case "high":
      return ANTIGRAVITY_GEMINI4_TIER_MODELS.high;
    case "extra":
    case "extra-high":
    case "xhigh":
    case "max":
    case "ultra":
      return ANTIGRAVITY_GEMINI4_TIER_MODELS.xhigh;
    default:
      return null;
  }
}

/**
 * The client profile that can actually serve this model.
 *
 * Returns `"cli"` for the Gemini 4 / Gemini Helium tier ids because the ide
 * surface answers 404 for them, and null for everything else so the caller keeps
 * the configured profile. Deliberately narrow: only the ids proven
 * ide-incompatible are forced, so a connection's fingerprint stays stable for
 * every other model.
 */
export function resolveAntigravityClientProfileForModel(
  modelId: string | null | undefined
): "cli" | null {
  return isAntigravityGemini4TierModel(modelId) ? "cli" : null;
}

/**
 * Thinking budget thresholds that map onto the four rungs. Kept for the case where
 * a client expresses intent as `reasoning_effort` rather than a tier id.
 */
export function antigravityGemini4TierForBudget(
  budget: number | null | undefined
): AntigravityGemini4Tier {
  if (typeof budget !== "number" || !Number.isFinite(budget)) return "high";
  if (budget <= 4096) return "low";
  if (budget <= 8192) return "medium";
  if (budget <= 24576) return "high";
  // Anything above the high rung is a request for the top tier, which this family
  // serves as its own id rather than as a bigger budget.
  return "xhigh";
}
