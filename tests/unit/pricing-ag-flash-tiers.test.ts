import test from "node:test";
import assert from "node:assert/strict";

import { getDefaultPricing } from "../../src/shared/constants/pricing.ts";

// Antigravity exposes Gemini 3.5 Flash via three public client IDs in
// ANTIGRAVITY_PUBLIC_MODELS (`open-sse/config/antigravityModelAliases.ts`):
//   - gemini-3.5-flash-extra-low → "Gemini 3.5 Flash (Low)" — upstream Low tier
//   - gemini-3-flash-agent   → "Gemini 3.5 Flash (High)"   — upstream High tier
//   - gemini-3.5-flash-low   → "Gemini 3.5 Flash (Medium)" — upstream Medium tier
//   - gemini-pro-agent       → "Gemini 3.1 Pro (High)"     — upstream Pro High alias
// All three were missing pricing rows in `ag` (DEFAULT_PRICING.ag), so
// getPricingForModel("ag", id) returned null and downstream cost / quota
// calculations silently fell back to $0. Each row matches its upstream quota tier.

for (const [modelId, tier] of [
  ["gemini-3.5-flash-extra-low", "Low"],
  ["gemini-3.5-flash-low", "Medium"],
  ["gemini-3-flash-agent", "High"],
] as const) {
  test(`ag/${modelId} matches the Gemini 3.5 Flash (${tier}) tier`, () => {
    const p = getDefaultPricing().ag[modelId];
    assert.ok(p);
    assert.equal(p.input, 0.5);
    assert.equal(p.output, 3.0);
    assert.equal(p.cached, 0.03);
    assert.equal(p.reasoning, 4.5);
    assert.equal(p.cache_creation, 0.5);
  });
}

// Gemini 3.1 Pro (gemini-pro-agent / gemini-3.1-pro-low / gemini-3.1-pro-high) retired
// upstream on 2026-11-29; its pricing rows were removed with the model line. The test
// that used to pin the Pro row now asserts the ids are gone (see the retired-ids test).

// Gemini 3.6 Flash (released 2026-07-21) ships three public client IDs in
// ANTIGRAVITY_PUBLIC_MODELS (`open-sse/config/antigravityModelAliases.ts`) and
// MODEL_SPECS (`src/shared/constants/modelSpecs.ts`), but was missing pricing
// rows in `ag` (DEFAULT_PRICING.ag) — cost / quota calculations silently fell
// back to $0. Pricing: $1.50 input / $7.50 output / $0.15 cached per MTok
// (Google's 2026-07-21 announcement). Thinking tokens billed at output rate.
for (const tier of ["low", "medium", "high"]) {
  test(`ag/gemini-3.6-flash-${tier} has a non-null pricing row`, () => {
    const p = getDefaultPricing().ag[`gemini-3.6-flash-${tier}`];
    assert.ok(p, `expected a pricing row for ag/gemini-3.6-flash-${tier}`);
    assert.equal(p.input, 1.5);
    assert.equal(p.output, 7.5);
    assert.equal(p.cached, 0.15);
    assert.equal(p.reasoning, 7.5);
    assert.equal(p.cache_creation, 1.5);
  });
}

// Gemini 3.7 Flash retired upstream on 2026-11-29 (every id answers HTTP 404 from the
// live Cloud Code backend) and its pricing rows were removed with it. What replaced it
// on the live catalog — 3.8 Flash, 3 Flash, the Flash Lite ids and the Claude 5.5 tiers
// — must keep a non-null row so cost / quota never falls back to $0.
for (const [modelId, expected] of [
  ["gemini-3.8-flash", { input: 1.5, output: 7.5, cached: 0.15, reasoning: 7.5 }],
  ["gemini-3.8-flash-tiered", { input: 1.5, output: 7.5, cached: 0.15, reasoning: 7.5 }],
  ["gemini-3-flash", { input: 0.75, output: 4.5, cached: 0.075, reasoning: 4.5 }],
  ["gemini-3.5-flash-lite", { input: 0.25, output: 1.5, cached: 0.03, reasoning: 1.5 }],
  ["gemini-3.1-flash-lite", { input: 0.25, output: 1.5, cached: 0.03, reasoning: 1.5 }],
] as const) {
  test(`ag/${modelId} has a non-null pricing row`, () => {
    const p = getDefaultPricing().ag[modelId];
    assert.ok(p, `expected a pricing row for ag/${modelId}`);
    assert.equal(p.input, expected.input);
    assert.equal(p.output, expected.output);
    assert.equal(p.cached, expected.cached);
    assert.equal(p.reasoning, expected.reasoning);
  });
}

// Claude 5.5 reaches Antigravity with the tier inside the id, so each rung is its own
// priced model.
for (const [modelId, expected] of [
  ["claude-opus-5-5-high", { input: 4.0, output: 20.0, cached: 0.4, reasoning: 30.0 }],
  ["claude-opus-5-5-medium", { input: 4.0, output: 20.0, cached: 0.4, reasoning: 30.0 }],
  ["claude-opus-5-5-low", { input: 4.0, output: 20.0, cached: 0.4, reasoning: 30.0 }],
  ["claude-sonnet-5-5-high", { input: 2.0, output: 10.0, cached: 0.2, reasoning: 15.0 }],
  ["claude-sonnet-5-5-medium", { input: 2.0, output: 10.0, cached: 0.2, reasoning: 15.0 }],
  ["claude-sonnet-5-5-low", { input: 2.0, output: 10.0, cached: 0.2, reasoning: 15.0 }],
] as const) {
  test(`ag/${modelId} has a non-null pricing row`, () => {
    const p = getDefaultPricing().ag[modelId];
    assert.ok(p, `expected a pricing row for ag/${modelId}`);
    assert.equal(p.input, expected.input);
    assert.equal(p.output, expected.output);
    assert.equal(p.cached, expected.cached);
    assert.equal(p.reasoning, expected.reasoning);
  });
}

test("retired Antigravity ids have no pricing row left behind", () => {
  const pricing = getDefaultPricing().ag;
  for (const retiredId of [
    "gemini-3.7-flash",
    "gemini-3.7-flash-high",
    "gemini-3.7-flash-medium",
    "gemini-3.7-flash-low",
    "gemini-3.7-flash-tiered",
    "gemini-pro-agent",
    "gemini-3.1-pro-high",
    "gemini-3.1-pro-low",
  ]) {
    assert.equal(pricing[retiredId], undefined, `${retiredId} must not be priced`);
  }
});
