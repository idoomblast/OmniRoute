// Gemini Helium on the Antigravity / AGY (Cloud Code) surface and the Gemini API.
//
// Wire facts measured live on 2026-12-22 with a consumer Antigravity OAuth token
// through the cli client profile (`:fetchAvailableModels`, cli 1.5.19):
//   gemini-helium-low      | Gemini Helium (Low)     | maxTokens 1048576 | maxOutputTokens 262144
//   gemini-helium-medium   | Gemini Helium (Medium)  | maxTokens 1048576 | maxOutputTokens 262144
//   gemini-helium-high     | Gemini Helium (High)    | maxTokens 1048576 | maxOutputTokens 262144
//   gemini-helium-xhigh    | Gemini Helium (XHigh)   | maxTokens 1048576 | maxOutputTokens 262144
//   gemini-helium-tiered-high / -tiered-xhigh       | same caps (separate tiered bucket, not a rung)
//
// Google's Antigravity docs describe four thinking levels (Low / Medium / High
// default / Extra -> xhigh in the CLI, e.g. `--model gemini-helium-xhigh`). The
// Gemini API exposes the bare `gemini-helium` id (1,048,576 context, 65,536
// default output, $1.50/$7.50 per 1M).
// FIRST import on purpose: it must evaluate before anything that transitively loads
// `src/lib/db/core.ts`. Setting DATA_DIR in this file's body is NOT enough.
import "./_dataDirIsolation.ts";
import test from "node:test";
import assert from "node:assert/strict";

import {
  ANTIGRAVITY_MODEL_ALIASES,
  ANTIGRAVITY_PUBLIC_MODELS,
  isDiscoverableAntigravityModelId,
  resolveAntigravityModelId,
} from "../../open-sse/config/antigravityModelAliases.ts";
import {
  ANTIGRAVITY_GEMINI_HELIUM_TIER_MODELS,
  antigravityGemini4TierFromModelId,
  isAntigravityGemini4TierModel,
  parseAntigravityGemini4TierModelId,
  resolveAntigravityClientProfileForModel,
} from "../../open-sse/config/antigravityThinkingLevels.ts";
import {
  AntigravityExecutor,
  preserveAntigravityGemini4TierRequest,
} from "../../open-sse/executors/antigravity.ts";
import { getModelSpec } from "../../src/shared/constants/modelSpecs.ts";
import { getDefaultPricing } from "../../src/shared/constants/pricing.ts";
import { CLI_TOOLS } from "../../src/shared/constants/cliTools.ts";
import { AGY_PUBLIC_MODELS } from "../../open-sse/config/agyModels.ts";
import { FREE_MODEL_BUDGETS } from "../../open-sse/config/freeModelCatalog.data.ts";

const HELIUM_TIER_IDS = [
  "gemini-helium-low",
  "gemini-helium-medium",
  "gemini-helium-high",
  "gemini-helium-xhigh",
] as const;

test("every Helium rung is advertised at its live output caps on both surfaces", () => {
  for (const [provider, models] of [
    ["antigravity", ANTIGRAVITY_PUBLIC_MODELS],
    ["agy", AGY_PUBLIC_MODELS],
  ] as const) {
    for (const modelId of HELIUM_TIER_IDS) {
      const model = models.find((candidate) => candidate.id === modelId);
      assert.ok(model, `${provider}: ${modelId} missing from public catalog`);
      assert.equal(model?.contextLength, 1048576, `${provider}: ${modelId}`);
      assert.equal(model?.maxOutputTokens, 262144, `${provider}: ${modelId}`);
      assert.equal(model?.supportsReasoning, true, `${provider}: ${modelId}`);
      assert.equal(model?.supportsVision, true, `${provider}: ${modelId}`);
      assert.equal(model?.toolCalling, true, `${provider}: ${modelId}`);
    }
  }
});

test("Helium rung ids pass through the alias layer untouched", () => {
  for (const modelId of HELIUM_TIER_IDS) {
    assert.equal(resolveAntigravityModelId(modelId), modelId, `${modelId} must stay itself`);
    assert.equal(isDiscoverableAntigravityModelId(modelId), true, modelId);
  }
});

test("bare Helium defaults to High, extra/max land on the fourth rung", () => {
  assert.equal(resolveAntigravityModelId("gemini-helium"), "gemini-helium-high");
  assert.equal(resolveAntigravityModelId("gemini-helium-extra"), "gemini-helium-xhigh");
  assert.equal(resolveAntigravityModelId("gemini-helium-max"), "gemini-helium-xhigh");
  assert.equal(ANTIGRAVITY_MODEL_ALIASES["gemini-helium"], "gemini-helium-high");
});

test("Helium tier detection covers the four rungs and nothing else", () => {
  for (const modelId of HELIUM_TIER_IDS) {
    assert.equal(isAntigravityGemini4TierModel(modelId), true, modelId);
    assert.equal(isAntigravityGemini4TierModel(`antigravity/${modelId}`), true, modelId);
    assert.equal(isAntigravityGemini4TierModel(`agy/${modelId}`), true, modelId);
  }
  // Not tier ids: bare family, display aliases, the separate tiered bucket, and
  // other families.
  for (const id of [
    "gemini-helium",
    "gemini-helium-extra",
    "gemini-helium-max",
    "gemini-helium-tiered-high",
    "gemini-helium-tiered-xhigh",
    "gemini-helium-disabled",
    "gemini-4-hydrogen-xhigh",
  ]) {
    if (HELIUM_TIER_IDS.includes(id as (typeof HELIUM_TIER_IDS)[number])) continue;
    assert.equal(
      isAntigravityGemini4TierModel(id),
      id.startsWith("gemini-4-"),
      `${id} tier classification`
    );
  }
});

test("Helium rungs parse to family helium with their rung", () => {
  for (const modelId of HELIUM_TIER_IDS) {
    const tier = modelId.replace("gemini-helium-", "");
    assert.deepEqual(parseAntigravityGemini4TierModelId(modelId), {
      family: "helium",
      tier,
    });
    assert.equal(antigravityGemini4TierFromModelId(modelId), tier, modelId);
    assert.equal(
      ANTIGRAVITY_GEMINI_HELIUM_TIER_MODELS[
        tier as keyof typeof ANTIGRAVITY_GEMINI_HELIUM_TIER_MODELS
      ],
      modelId
    );
  }
  assert.equal(parseAntigravityGemini4TierModelId("gemini-helium-tiered-high"), null);
  assert.equal(parseAntigravityGemini4TierModelId("gemini-helium"), null);
});

test("Helium tier ids are forced onto the cli client profile, and only those", () => {
  for (const modelId of HELIUM_TIER_IDS) {
    assert.equal(resolveAntigravityClientProfileForModel(modelId), "cli", modelId);
    assert.equal(resolveAntigravityClientProfileForModel(`antigravity/${modelId}`), "cli", modelId);
  }
  for (const modelId of [
    "gemini-helium",
    "gemini-helium-tiered-high",
    "gemini-helium-tiered-xhigh",
    "gemini-3.8-flash-high",
  ]) {
    assert.equal(resolveAntigravityClientProfileForModel(modelId), null, modelId);
  }
});

test("preserveAntigravityGemini4TierRequest strips derived level and budget for Helium", () => {
  const request: Record<string, unknown> = {
    generationConfig: {
      maxOutputTokens: 262144,
      thinkingConfig: { thinkingBudget: 32768, thinkingLevel: "high", includeThoughts: true },
    },
  };

  preserveAntigravityGemini4TierRequest(request, "gemini-helium-xhigh");

  const thinkingConfig = (request.generationConfig as Record<string, unknown>)
    .thinkingConfig as Record<string, unknown>;
  assert.equal("thinkingLevel" in thinkingConfig, false);
  assert.equal("thinkingBudget" in thinkingConfig, false);
  assert.equal(thinkingConfig.includeThoughts, true);
});

test("transformRequest keeps the requested Helium tier id end to end", async () => {
  const executor = new AntigravityExecutor();
  const result = await executor.transformRequest(
    "antigravity/gemini-helium-xhigh",
    {
      request: {
        contents: [{ role: "user", parts: [{ text: "Hello" }] }],
        generationConfig: { thinkingConfig: { thinkingBudget: 24576, includeThoughts: true } },
      },
    },
    true,
    { projectId: "project-1" }
  );

  if (result instanceof Response) throw new Error("Unexpected Response from transformRequest");
  assert.equal(result.model, "gemini-helium-xhigh");
  const thinkingConfig = (
    result.request as { generationConfig?: { thinkingConfig?: Record<string, unknown> } }
  ).generationConfig?.thinkingConfig;
  assert.equal("thinkingLevel" in (thinkingConfig ?? {}), false);
  assert.equal("thinkingBudget" in (thinkingConfig ?? {}), false);
  assert.equal(thinkingConfig?.includeThoughts, true);

  // The display alias must travel as the rung it points at.
  const aliased = await executor.transformRequest(
    "antigravity/gemini-helium-extra",
    { request: { contents: [{ role: "user", parts: [{ text: "Hello" }] }] } },
    true,
    { projectId: "project-1" }
  );
  if (aliased instanceof Response) throw new Error("Unexpected Response from transformRequest");
  assert.equal(aliased.model, "gemini-helium-xhigh");
});

test("Helium ids carry specs at 1M context / 262144 output", () => {
  for (const modelId of [...HELIUM_TIER_IDS, "gemini-helium"]) {
    const spec = getModelSpec(modelId);
    assert.ok(spec, `${modelId} must resolve to a MODEL_SPECS entry`);
    assert.equal(spec?.contextWindow, 1048576, modelId);
    assert.equal(spec?.maxOutputTokens, 262144, modelId);
  }
  assert.equal(getModelSpec("gemini-helium-extra")?.maxOutputTokens, 262144);
  assert.equal(getModelSpec("gemini-helium-max")?.maxOutputTokens, 262144);
});

test("the executor output cap follows the Helium spec, not the 16384 fallback", async () => {
  const { resolveAntigravityOutputCap } =
    await import("../../open-sse/executors/antigravityOutputCap.ts");
  for (const modelId of HELIUM_TIER_IDS) {
    assert.equal(resolveAntigravityOutputCap(modelId), 262144, modelId);
  }
  // The bare API id resolves through the alias layer to the High rung, so the cap
  // lookup also lands on the 262144 Helium spec.
  assert.equal(resolveAntigravityOutputCap("gemini-helium"), 262144);
});

test("Helium ids have ag/ and gemini/ pricing rows at Hydrogen rates", () => {
  const agPricing = getDefaultPricing().ag;
  for (const modelId of HELIUM_TIER_IDS) {
    const row = agPricing[modelId];
    assert.ok(row, `ag/${modelId} must have a pricing row`);
    assert.equal(row.input, 1.5, modelId);
    assert.equal(row.output, 7.5, modelId);
    assert.equal(row.cached, 0.075, modelId);
  }
  const geminiPricing = getDefaultPricing().gemini;
  const row = geminiPricing["gemini-helium"];
  assert.ok(row, "gemini/gemini-helium must have a pricing row");
  assert.equal(row.input, 1.5);
  assert.equal(row.output, 7.5);
  assert.equal(row.cached, 0.075);
});

test("routed antigravity/agy providers reach the Helium pricing rows", async () => {
  const { getPricingForModel } = await import("../../src/lib/db/settings/pricing.ts");
  for (const provider of ["antigravity", "agy", "ag"]) {
    const row = await getPricingForModel(provider, "gemini-helium-xhigh");
    assert.ok(row, `${provider}/gemini-helium-xhigh must resolve`);
    assert.equal(row?.input, 1.5, provider);
    assert.equal(row?.output, 7.5, provider);

    const bare = await getPricingForModel(provider, "gemini-helium");
    assert.ok(bare, `${provider}/gemini-helium must resolve through its alias`);
    assert.equal(bare?.input, 1.5, provider);
    assert.equal(bare?.output, 7.5, provider);
  }
});

test("Helium appears in the Antigravity CLI support metadata and free catalog", () => {
  const cliAliases = new Set(CLI_TOOLS.antigravity.modelAliases);
  const cliModelIds = new Set(CLI_TOOLS.antigravity.defaultModels.map((model) => model.id));
  const freeIds = new Set(
    FREE_MODEL_BUDGETS.filter((model) => model.provider === "agy").map((model) => model.modelId)
  );
  for (const modelId of HELIUM_TIER_IDS) {
    assert.equal(cliAliases.has(modelId), true, `${modelId} missing from CLI aliases`);
    assert.equal(cliModelIds.has(modelId), true, `${modelId} missing from CLI defaults`);
    assert.equal(freeIds.has(modelId), true, `${modelId} missing from AGY free metadata`);
  }
});
