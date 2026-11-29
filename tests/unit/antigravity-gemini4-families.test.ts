// Gemini 4 Neon / Carbon / Argon on the Antigravity / AGY (Cloud Code) surface.
//
// Wire facts measured against the live backend on 2026-11-29 with a consumer
// Antigravity OAuth token on an entitled Pro account, cli 1.2.8 identity:
//   - `:fetchAvailableModels` (cli profile) returns 37 models, including
//     gemini-4-neon-{low,medium,high,xhigh} (262144 output),
//     gemini-4-carbon-{low,medium,high} (262144 output) and
//     gemini-4-argon-{low,medium,high} (65536 output).
//   - The same account's ide profile returns 21 models and NONE of those tier ids:
//     every one of them answers 404 "Requested entity was not found" with ide
//     headers and 200 with cli headers. Deployment backend today: cli only.
//   - The rung sets are not uniform. `gemini-4-neon-xhigh` answers 200;
//     `gemini-4-argon-xhigh` and `gemini-4-carbon-xhigh` are not in the catalog.
//     `gemini-4-argon-low` with `thinkingLevel: "xhigh"` answers 400
//     "Thinking level XHIGH is not supported for this model" — so a tier field
//     derived from reasoning_effort must still be stripped before dispatch.
//   - No `*-disabled` variants were advertised for this account. Those ids only
//     appear for accounts that are NOT entitled, and stay filtered out.
// FIRST import on purpose: it must evaluate before anything that transitively loads
// `src/lib/db/core.ts`. Setting DATA_DIR in this file's body is NOT enough — the
// body runs after every hoisted import has already resolved it.
import "./_dataDirIsolation.ts";
import test from "node:test";
import assert from "node:assert/strict";

import {
  ANTIGRAVITY_PUBLIC_MODELS,
  isDiscoverableAntigravityModelId,
  resolveAntigravityModelId,
} from "../../open-sse/config/antigravityModelAliases.ts";
import {
  ANTIGRAVITY_GEMINI4_FAMILY_TIERS,
  isAntigravityGemini4TierModel,
  parseAntigravityGemini4TierModelId,
  resolveAntigravityClientProfileForModel,
} from "../../open-sse/config/antigravityThinkingLevels.ts";
import { mergeLastKnownTiers } from "../../src/app/api/providers/[id]/models/discovery/normalizers.ts";
import { getModelSpec } from "../../src/shared/constants/modelSpecs.ts";
import { getDefaultPricing } from "../../src/shared/constants/pricing.ts";

type FamilyCase = {
  id: string;
  name: string;
  maxOutputTokens: number;
  family: "neon" | "carbon" | "argon";
  tier: string;
};

const FAMILY_MODELS: FamilyCase[] = [
  {
    id: "gemini-4-neon-xhigh",
    name: "Gemini 4 Neon (Extra High)",
    maxOutputTokens: 262144,
    family: "neon",
    tier: "xhigh",
  },
  {
    id: "gemini-4-neon-high",
    name: "Gemini 4 Neon (High)",
    maxOutputTokens: 262144,
    family: "neon",
    tier: "high",
  },
  {
    id: "gemini-4-neon-medium",
    name: "Gemini 4 Neon (Medium)",
    maxOutputTokens: 262144,
    family: "neon",
    tier: "medium",
  },
  {
    id: "gemini-4-neon-low",
    name: "Gemini 4 Neon (Low)",
    maxOutputTokens: 262144,
    family: "neon",
    tier: "low",
  },
  {
    id: "gemini-4-carbon-high",
    name: "Gemini 4 Carbon (High)",
    maxOutputTokens: 262144,
    family: "carbon",
    tier: "high",
  },
  {
    id: "gemini-4-carbon-medium",
    name: "Gemini 4 Carbon (Medium)",
    maxOutputTokens: 262144,
    family: "carbon",
    tier: "medium",
  },
  {
    id: "gemini-4-carbon-low",
    name: "Gemini 4 Carbon (Low)",
    maxOutputTokens: 262144,
    family: "carbon",
    tier: "low",
  },
  {
    id: "gemini-4-argon-high",
    name: "Gemini 4 Argon (High)",
    maxOutputTokens: 65536,
    family: "argon",
    tier: "high",
  },
  {
    id: "gemini-4-argon-medium",
    name: "Gemini 4 Argon (Medium)",
    maxOutputTokens: 65536,
    family: "argon",
    tier: "medium",
  },
  {
    id: "gemini-4-argon-low",
    name: "Gemini 4 Argon (Low)",
    maxOutputTokens: 65536,
    family: "argon",
    tier: "low",
  },
];

const FAMILY_TIER_IDS = FAMILY_MODELS.map((entry) => entry.id);

test("the sibling families are advertised at their live output caps", () => {
  for (const entry of FAMILY_MODELS) {
    const model = ANTIGRAVITY_PUBLIC_MODELS.find((candidate) => candidate.id === entry.id);
    assert.ok(model, `${entry.id} missing from ANTIGRAVITY_PUBLIC_MODELS`);
    assert.equal(model?.name, entry.name, entry.id);
    assert.equal(model?.contextLength, 1048576, entry.id);
    assert.equal(model?.maxOutputTokens, entry.maxOutputTokens, entry.id);
    assert.equal(model?.supportsReasoning, true, entry.id);
    assert.equal(model?.toolCalling, true, entry.id);
  }
});

test("tier ids pass through the alias layer untouched", () => {
  for (const modelId of FAMILY_TIER_IDS) {
    assert.equal(isDiscoverableAntigravityModelId(modelId), true, modelId);
    assert.equal(resolveAntigravityModelId(modelId), modelId, `${modelId} must stay itself`);
  }
});

test("display family names resolve onto the High rung, extra/max only where XHIGH exists", () => {
  assert.equal(resolveAntigravityModelId("gemini-4-neon"), "gemini-4-neon-high");
  assert.equal(resolveAntigravityModelId("gemini-4-neon-extra"), "gemini-4-neon-xhigh");
  assert.equal(resolveAntigravityModelId("gemini-4-neon-max"), "gemini-4-neon-xhigh");
  assert.equal(resolveAntigravityModelId("gemini-4-carbon"), "gemini-4-carbon-high");
  assert.equal(resolveAntigravityModelId("gemini-4-argon"), "gemini-4-argon-high");
  // Carbon and Argon have no fourth rung upstream: no alias may point at one.
  for (const id of [
    "gemini-4-carbon-extra",
    "gemini-4-carbon-max",
    "gemini-4-argon-extra",
    "gemini-4-argon-max",
  ]) {
    assert.equal(resolveAntigravityModelId(id), id, `${id} must have no alias`);
    assert.equal(isAntigravityGemini4TierModel(resolveAntigravityModelId(id)), false, id);
  }
});

test("every sibling tier id is forced onto the cli surface, and only those", () => {
  for (const modelId of FAMILY_TIER_IDS) {
    assert.equal(resolveAntigravityClientProfileForModel(modelId), "cli", modelId);
    assert.equal(resolveAntigravityClientProfileForModel(`antigravity/${modelId}`), "cli", modelId);
  }
  // Non-tier ids keep the connection's configured profile.
  for (const modelId of [
    "gemini-4-hydrogen-sonar",
    "gemini-4-hydrogen-tiered-high",
    "gemini-4-argon-xhigh",
    "gemini-4-carbon-xhigh",
    "gemini-3.8-flash-high",
  ]) {
    assert.equal(resolveAntigravityClientProfileForModel(modelId), null, modelId);
  }
});

test("family and rung parse out of the id, with the rung table respected", () => {
  for (const entry of FAMILY_MODELS) {
    const parsed = parseAntigravityGemini4TierModelId(entry.id);
    assert.deepEqual(parsed, { family: entry.family, tier: entry.tier }, entry.id);
  }
  assert.deepEqual(parseAntigravityGemini4TierModelId("gemini-4-hydrogen-xhigh"), {
    family: "hydrogen",
    tier: "xhigh",
  });
  for (const id of [
    "gemini-4-hydrogen-sonar",
    "gemini-4-hydrogen-tiered-xhigh",
    "gemini-4-argon-xhigh",
    "gemini-4-carbon-xhigh",
    "gemini-4-neon",
    "gemini-4-neon-disabled",
  ]) {
    assert.equal(parseAntigravityGemini4TierModelId(id), null, id);
  }
});

test("the declared rung table matches what the catalog advertises", () => {
  assert.deepEqual([...ANTIGRAVITY_GEMINI4_FAMILY_TIERS.neon], ["low", "medium", "high", "xhigh"]);
  assert.deepEqual([...ANTIGRAVITY_GEMINI4_FAMILY_TIERS.carbon], ["low", "medium", "high"]);
  assert.deepEqual([...ANTIGRAVITY_GEMINI4_FAMILY_TIERS.argon], ["low", "medium", "high"]);
});

test("specs carry the per-family output cap and the Neon XHigh aliases", () => {
  for (const entry of FAMILY_MODELS) {
    const spec = getModelSpec(entry.id);
    assert.ok(spec, `${entry.id} must resolve to a MODEL_SPECS entry`);
    assert.equal(spec?.maxOutputTokens, entry.maxOutputTokens, entry.id);
    assert.equal(spec?.contextWindow, 1048576, entry.id);
  }
  assert.equal(getModelSpec("gemini-4-neon-extra")?.maxOutputTokens, 262144);
  assert.equal(getModelSpec("gemini-4-neon-max")?.maxOutputTokens, 262144);
  const lowAliases = (getModelSpec("gemini-4-neon-low") as { aliases?: string[] })?.aliases;
  assert.equal(lowAliases, undefined, "Neon Low must not advertise the extra/max aliases");
});

test("all three families have an ag/<id> pricing row", () => {
  const pricing = getDefaultPricing().ag;
  const expected: Record<string, { input: number; output: number; cached: number }> = {
    neon: { input: 3, output: 15, cached: 0.15 },
    carbon: { input: 2, output: 10, cached: 0.1 },
    argon: { input: 2, output: 10, cached: 0.1 },
  };
  for (const entry of FAMILY_MODELS) {
    const row = pricing[entry.id];
    assert.ok(row, `ag/${entry.id} must have a pricing row`);
    const want = expected[entry.family];
    assert.equal(row.input, want.input, entry.id);
    assert.equal(row.output, want.output, entry.id);
    assert.equal(row.cached, want.cached, entry.id);
  }
});

test("a degraded cli sweep keeps sibling tiers, not just Hydrogen", () => {
  const merged = mergeLastKnownTiers(
    [{ id: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)" }],
    [
      { id: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
      { id: "gemini-4-argon-low", name: "Gemini 4 Argon (Low)" },
      { id: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)" },
      { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite" },
    ]
  );
  assert.deepEqual(
    merged.map((model) => model.id),
    ["gemini-3.8-flash-high", "gemini-4-neon-high", "gemini-4-argon-low"]
  );
});

test("transformRequest keeps a sibling tier id and strips the derived level", async () => {
  const { AntigravityExecutor } = await import("../../open-sse/executors/antigravity.ts");
  const executor = new AntigravityExecutor();

  const result = await executor.transformRequest(
    "antigravity/gemini-4-argon-low",
    {
      request: {
        contents: [{ role: "user", parts: [{ text: "Hello" }] }],
        generationConfig: {
          // Supply BOTH derived fields so the fixture proves each one is stripped:
          // Argon rejects a contradicting level outright (400 THINKING_LEVEL_XHIGH).
          thinkingConfig: {
            thinkingLevel: "xhigh",
            thinkingBudget: 24576,
            includeThoughts: true,
          },
        },
      },
    },
    true,
    { projectId: "project-1" }
  );
  if (result instanceof Response) throw new Error("Unexpected Response from transformRequest");
  assert.equal(result.model, "gemini-4-argon-low");
  const thinkingConfig = (
    result.request as { generationConfig?: { thinkingConfig?: Record<string, unknown> } }
  ).generationConfig?.thinkingConfig;
  // Argon rejects a contradicting level outright (400 THINKING_LEVEL_XHIGH), so the
  // derived level/budget must be gone while includeThoughts survives.
  assert.equal("thinkingLevel" in (thinkingConfig ?? {}), false);
  assert.equal("thinkingBudget" in (thinkingConfig ?? {}), false);
  assert.equal(thinkingConfig?.includeThoughts, true);

  // A display alias must travel as the rung it points at, never as the bare name.
  const aliased = await executor.transformRequest(
    "antigravity/gemini-4-neon-extra",
    { request: { contents: [{ role: "user", parts: [{ text: "Hello" }] }] } },
    true,
    { projectId: "project-1" }
  );
  if (aliased instanceof Response) throw new Error("Unexpected Response from transformRequest");
  assert.equal(aliased.model, "gemini-4-neon-xhigh");
});

test("the routed antigravity/agy providers reach the sibling pricing rows", async () => {
  const { getPricingForModel } = await import("../../src/lib/db/settings/pricing.ts");
  for (const provider of ["antigravity", "agy", "ag"]) {
    const row = await getPricingForModel(provider, "gemini-4-neon-xhigh");
    assert.ok(row, `${provider}/gemini-4-neon-xhigh must resolve`);
    assert.equal(row?.input, 3, provider);
    assert.equal(row?.output, 15, provider);

    const bare = await getPricingForModel(provider, "gemini-4-argon");
    assert.ok(bare, `${provider}/gemini-4-argon must resolve through its alias`);
    assert.equal(bare?.input, 2, provider);
    assert.equal(bare?.output, 10, provider);
  }
});

test("quota buckets for the sibling families stay visible on both surfaces", async () => {
  // The cli `:retrieveUserQuota` response reports a bucket per tier (probed
  // 2026-11-29: 37 buckets, including every Neon/Carbon/Argon rung), and the ide
  // connection merges that cli reading. Visibility is keyed on the catalog, so a
  // tier missing from ANTIGRAVITY_PUBLIC_MODELS would silently lose its quota row.
  const { isUsageQuotaKeyAllowed, normalizeUsageQuotaKey, sanitizeUsageQuotasForProvider } =
    await import("../../src/lib/usage/providerLimits/quotaNormalize.ts");
  const { AGY_PUBLIC_MODELS } = await import("../../open-sse/config/agyModels.ts");

  const agyPublicIds = new Set(AGY_PUBLIC_MODELS.map((model) => model.id));
  for (const modelId of FAMILY_TIER_IDS) {
    assert.equal(isUsageQuotaKeyAllowed("antigravity", modelId), true, modelId);
    assert.equal(isUsageQuotaKeyAllowed("agy", modelId), true, modelId);
    assert.equal(normalizeUsageQuotaKey("antigravity", modelId), modelId, modelId);
    assert.equal(normalizeUsageQuotaKey("agy", modelId), modelId, modelId);
    // Advertised on the CLI surface too — that catalog is what `agy/` routes on.
    assert.equal(agyPublicIds.has(modelId), true, `${modelId} missing from AGY_PUBLIC_MODELS`);
  }

  // A disabled bucket must not survive normalization on EITHER surface: the AGY
  // admission predicate is deliberately permissive about newly launched models, so
  // this boundary is the only place that rejects unentitled buckets for both.
  for (const provider of ["antigravity", "agy"]) {
    const sanitized = sanitizeUsageQuotasForProvider(provider, {
      quotas: {
        "gemini-4-neon-high": { remaining: 0.9, quotaSource: "retrieveUserQuota" },
        "gemini-4-carbon-low": { remaining: 0.9, quotaSource: "retrieveUserQuota" },
        // An unentitled account's disabled bucket must not surface a quota row.
        "gemini-4-carbon-disabled": { remaining: 0, quotaSource: "retrieveUserQuota" },
        "gemini-4-neon-disabled": { remaining: 0, quotaSource: "fetchAvailableModels" },
      },
    });
    assert.deepEqual(
      Object.keys(sanitized.quotas as Record<string, unknown>).sort(),
      ["gemini-4-carbon-low", "gemini-4-neon-high"],
      provider
    );
    assert.equal(normalizeUsageQuotaKey(provider, "gemini-4-argon-disabled"), null, provider);
  }
});
