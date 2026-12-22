import assert from "node:assert/strict";
import test from "node:test";

import {
  getAntigravityModelFallbacks,
  ANTIGRAVITY_MODEL_ALIASES,
  ANTIGRAVITY_PUBLIC_MODELS,
  ANTIGRAVITY_REVERSE_MODEL_ALIASES,
  isUserCallableAntigravityModelId,
  resolveAntigravityModelId,
  toClientAntigravityModelId,
} from "../../open-sse/config/antigravityModelAliases.ts";
import { AGY_PUBLIC_MODELS, isUserCallableAgyModelId } from "../../open-sse/config/agyModels.ts";
import { FREE_MODEL_BUDGETS } from "../../open-sse/config/freeModelCatalog.data.ts";
import { getDefaultPricing } from "../../src/shared/constants/pricing.ts";
import { CLI_TOOLS } from "../../src/shared/constants/cliTools.ts";

const RETIRED_PUBLIC_MODELS = [
  "gemini-3-pro-preview",
  "gemini-3.6-flash-high",
  "gemini-3.6-flash-medium",
  "gemini-3.6-flash-low",
  "gemini-3-flash-agent",
  "gemini-3.5-flash",
  "gemini-3.5-flash-low",
  "gemini-3.5-flash-extra-low",
  "gemini-2.5-pro",
  "gemini-2.5-flash-thinking",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-computer-use-preview-10-2025",
  // Retired 2026-11-29 — every id below answered HTTP 404 from the live Cloud Code
  // backend and was removed from both surfaces.
  "gemini-3.7-flash",
  "gemini-3.7-flash-high",
  "gemini-3.7-flash-medium",
  "gemini-3.7-flash-low",
  "gemini-3.7-flash-tiered",
  "gemini-pro-agent",
  "gemini-3.1-pro-high",
  "gemini-3.1-pro-low",
] as const;

const EXPECTED_LEADING_MODEL_ORDER = [
  "gemini-helium-xhigh",
  "gemini-helium-high",
  "gemini-helium-medium",
  "gemini-helium-low",
  "gemini-4-hydrogen-xhigh",
  "gemini-4-hydrogen-high",
  "gemini-4-hydrogen-medium",
  "gemini-4-hydrogen-low",
  "gemini-4-hydrogen-sonar",
  "gemini-4-neon-xhigh",
  "gemini-4-neon-high",
  "gemini-4-neon-medium",
  "gemini-4-neon-low",
  "gemini-4-carbon-high",
  "gemini-4-carbon-medium",
  "gemini-4-carbon-low",
  "gemini-4-argon-high",
  "gemini-4-argon-medium",
  "gemini-4-argon-low",
  "gemini-3.8-flash-high",
  "gemini-3.8-flash-medium",
  "gemini-3.8-flash-low",
  "gemini-3.8-flash-tiered",
  "gemini-3-flash",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "claude-opus-4-6-thinking",
  "claude-sonnet-4-6",
  "claude-opus-5-5-high",
  "claude-opus-5-5-medium",
  "claude-opus-5-5-low",
  "claude-sonnet-5-5-high",
  "claude-sonnet-5-5-medium",
  "claude-sonnet-5-5-low",
  "gpt-oss-120b-medium",
] as const;

const ACTIVE_FLASH_MODEL_IDS = [
  "gemini-3.8-flash-high",
  "gemini-3.8-flash-medium",
  "gemini-3.8-flash-low",
] as const;

test("Antigravity and AGY place their live Gemini Flash tiers first", () => {
  for (const [provider, models, expectedOrder] of [
    ["antigravity", ANTIGRAVITY_PUBLIC_MODELS, EXPECTED_LEADING_MODEL_ORDER],
    ["agy", AGY_PUBLIC_MODELS, EXPECTED_LEADING_MODEL_ORDER],
  ] as const) {
    assert.deepEqual(
      models.slice(0, expectedOrder.length).map((model) => model.id),
      expectedOrder,
      `${provider} public catalog must place its live Gemini Flash tiers first`
    );
  }
});

test("Antigravity excludes confirmed retired models from its public chat catalog", () => {
  const publicModelIds = new Set(ANTIGRAVITY_PUBLIC_MODELS.map((model) => model.id));

  for (const modelId of RETIRED_PUBLIC_MODELS) {
    assert.equal(publicModelIds.has(modelId), false, `${modelId} must not be public`);
    assert.equal(
      isUserCallableAntigravityModelId(modelId),
      false,
      `${modelId} must not be discovered as callable`
    );
  }
});

test("AGY free-model metadata excludes unavailable Gemini 2.5 Pro", () => {
  assert.equal(
    FREE_MODEL_BUDGETS.some(
      (model) => model.provider === "agy" && model.modelId === "gemini-2.5-pro"
    ),
    false
  );
});

test("Antigravity and AGY no longer expose the retired Gemini 3.1 Pro ids", () => {
  const antigravityModels = new Map(
    ANTIGRAVITY_PUBLIC_MODELS.map((model) => [model.id, model.name])
  );
  const agyModels = new Map(AGY_PUBLIC_MODELS.map((model) => [model.id, model.name]));
  const agyFreeModels = FREE_MODEL_BUDGETS.filter((model) => model.provider === "agy");

  for (const retiredId of ["gemini-pro-agent", "gemini-3.1-pro-high", "gemini-3.1-pro-low"]) {
    assert.equal(antigravityModels.has(retiredId), false, `${retiredId} must not be public`);
    assert.equal(agyModels.has(retiredId), false, `${retiredId} must not be public on agy`);
    assert.equal(isUserCallableAntigravityModelId(retiredId), false, retiredId);
    assert.equal(isUserCallableAgyModelId(retiredId), false, retiredId);
    assert.deepEqual(getAntigravityModelFallbacks(retiredId), [], retiredId);
    assert.equal(
      agyFreeModels.some((model) => model.modelId === retiredId),
      false,
      `${retiredId} must not stay in free-model metadata`
    );
  }
});

test("Antigravity support catalogs expose every live Gemini 3.8 Flash tier", () => {
  const antigravityModelIds = new Set(ANTIGRAVITY_PUBLIC_MODELS.map((model) => model.id));
  const agyModelIds = new Set(AGY_PUBLIC_MODELS.map((model) => model.id));
  const cliAliases = new Set(CLI_TOOLS.antigravity.modelAliases);
  const cliModelIds = new Set(CLI_TOOLS.antigravity.defaultModels.map((model) => model.id));
  const agyFreeModelIds = new Set(
    FREE_MODEL_BUDGETS.filter((model) => model.provider === "agy").map((model) => model.modelId)
  );

  for (const modelId of ACTIVE_FLASH_MODEL_IDS) {
    assert.equal(antigravityModelIds.has(modelId), true, `${modelId} missing from Antigravity`);
    assert.equal(agyModelIds.has(modelId), true, `${modelId} missing from AGY`);
    assert.equal(cliAliases.has(modelId), true, `${modelId} missing from CLI aliases`);
    assert.equal(cliModelIds.has(modelId), true, `${modelId} missing from CLI defaults`);
    assert.equal(agyFreeModelIds.has(modelId), true, `${modelId} missing from AGY metadata`);
  }
});

test("Antigravity support catalogs no longer advertise or price any Gemini 3.1 Pro id", () => {
  const cliModelIds = CLI_TOOLS.antigravity.defaultModels.map((model) => model.id);
  const cliAliases = CLI_TOOLS.antigravity.modelAliases;
  const pricing = getDefaultPricing().ag;

  for (const retiredId of ["gemini-pro-agent", "gemini-3.1-pro-high", "gemini-3.1-pro-low"]) {
    assert.equal(cliModelIds.includes(retiredId), false, `${retiredId} must leave CLI defaults`);
    assert.equal(cliAliases.includes(retiredId), false, `${retiredId} must leave CLI aliases`);
    assert.equal(pricing[retiredId], undefined, `${retiredId} must not be priced`);
  }
});

test("Antigravity and AGY support metadata excludes retired Flash ids", () => {
  const cliAliases = CLI_TOOLS.antigravity.modelAliases;
  const cliModelIds = CLI_TOOLS.antigravity.defaultModels.map((model) => model.id);
  const agyFreeModelIds = FREE_MODEL_BUDGETS.filter((model) => model.provider === "agy").map(
    (model) => model.modelId
  );
  const pricing = getDefaultPricing().ag;

  assert.equal(cliAliases.includes("gemini-3-flash-agent"), false);
  assert.equal(cliModelIds.includes("gemini-3-flash-agent"), false);
  assert.equal(agyFreeModelIds.includes("gemini-3-flash-agent"), false);
  assert.equal(cliAliases.includes("gemini-3.5-flash-low"), false);
  // `gemini-3-flash` is a live id on the current catalog (probed 200), so it must stay
  // selectable and keep a pricing row.
  assert.equal(cliAliases.includes("gemini-3-flash"), true);
  assert.equal(cliModelIds.includes("gemini-3-flash"), true);
  assert.equal(agyFreeModelIds.includes("gemini-3-flash"), true);
  assert.ok(pricing["gemini-3-flash"]);

  for (const modelId of ACTIVE_FLASH_MODEL_IDS) {
    assert.equal(cliAliases.includes(modelId), true, `${modelId} must remain selectable`);
    assert.equal(cliModelIds.includes(modelId), true, `${modelId} must remain a CLI default`);
    assert.equal(agyFreeModelIds.includes(modelId), true, `${modelId} must remain in AGY metadata`);
    assert.ok(pricing[modelId], `${modelId} must retain Antigravity pricing`);
  }
});

test("Antigravity does not retain routing aliases for confirmed retired models", () => {
  assert.equal(Object.hasOwn(ANTIGRAVITY_MODEL_ALIASES, "gemini-3-pro-preview"), false);
  assert.equal(
    Object.hasOwn(ANTIGRAVITY_MODEL_ALIASES, "gemini-2.5-computer-use-preview-10-2025"),
    false
  );
  assert.equal(Object.hasOwn(ANTIGRAVITY_REVERSE_MODEL_ALIASES, "gemini-3.1-pro"), false);
  assert.equal(Object.hasOwn(ANTIGRAVITY_REVERSE_MODEL_ALIASES, "rev19-uic3-1p"), false);

  assert.equal(resolveAntigravityModelId("gemini-3-pro-preview"), "gemini-3-pro-preview");
  assert.equal(
    resolveAntigravityModelId("gemini-2.5-computer-use-preview-10-2025"),
    "gemini-2.5-computer-use-preview-10-2025"
  );
  assert.equal(toClientAntigravityModelId("gemini-3.1-pro"), "gemini-3.1-pro");
  assert.equal(toClientAntigravityModelId("rev19-uic3-1p"), "rev19-uic3-1p");
});
