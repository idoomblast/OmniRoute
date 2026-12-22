---
title: "Gemini Helium (Antigravity / AGY + Gemini API)"
version: 3.8.49
lastUpdated: 2026-12-22
---

# Gemini Helium (Antigravity / AGY + Gemini API)

Gemini Helium (`gemini-helium`, no generation number) is Google's 2026-12-18
successor to Gemini 4 Hydrogen. On Antigravity / Cloud Code it is tiered **by
model id**, like the Gemini 4 families, and the tier ids are served by the **cli**
client profile.

## API specs (Gemini API / AI Studio)

- Model ID: `gemini-helium`
- Context window: 1,048,576 tokens (unified input, thinking, output)
- Max output: 65,536 tokens per request by default (up to 1,048,576 shared
  across the unified window)
- Thinking levels: `minimal`, `low`, `medium`, `high` (default), `xhigh`
  (`minimal` is API-only; Antigravity does not offer it)
- Pricing: $1.50 input / $7.50 output / $0.075 implicit-cached per 1M tokens
  (same as Hydrogen); implicit caching only

## Antigravity catalog (`:fetchAvailableModels`, cli profile)

Live probe 2026-12-22 (consumer OAuth token, cli 1.5.19 identity) returns four
Helium rungs, all at **maxTokens 1,048,576** and **maxOutputTokens 262,144**:

| Upstream id            | Tier                 |
| ---------------------- | -------------------- |
| `gemini-helium-low`    | Low                  |
| `gemini-helium-medium` | Medium               |
| `gemini-helium-high`   | High (default)       |
| `gemini-helium-xhigh`  | Extra High (`xhigh`) |

The same response also lists `gemini-helium-tiered-high` and
`gemini-helium-tiered-xhigh` — separate tiered-bucket ids (like
`gemini-4-hydrogen-tiered-*`), not rungs of the plain family. They stay out of the
static catalog and out of the tier set.

Key rules:

1. **No `4` prefix.** The API model is `gemini-helium`, never `gemini-4-helium`;
   the tier ids are `gemini-helium-*`.
2. **Antigravity has four levels, not five.** `minimal` is API-only; the model
   selector offers Low / Medium / High (default) / Extra (`xhigh` in the CLI,
   e.g. `--model gemini-helium-xhigh`).
3. **Tier ids use the cli profile**, like the Gemini 4 tier ids (`gemini-4-*`).
   `resolveAntigravityClientProfileForModel()` forces `"cli"` for them so an ide
   connection does not send the tier id with an ide fingerprint.
4. **The tier lives in the id.** `preserveAntigravityGemini4TierRequest()` drops
   the `thinkingLevel` / `thinkingBudget` the translator derived from
   `reasoning_effort`, keeping `includeThoughts` intact.

## How OmniRoute wires it

- `open-sse/config/antigravitySharedModels.ts` — four catalog entries
  (`gemini-helium-{low,medium,high,xhigh}`), leading the shared catalog.
- `open-sse/config/antigravityModelAliases.ts` — bare `gemini-helium` → High;
  `gemini-helium-extra` / `-max` → `gemini-helium-xhigh`; tier ids pass through.
- `open-sse/config/antigravityThinkingLevels.ts` — tier-in-id detection +
  `ANTIGRAVITY_GEMINI_HELIUM_TIER_MODELS`, parse family `helium`, cli-profile
  resolver.
- `open-sse/executors/antigravity.ts` —
  `preserveAntigravityGemini4TierRequest()` strips contradicted tier fields.
- `open-sse/translator/request/openai-to-gemini.ts` — skips the thinking-budget
  cap bump for Helium tier ids.
- `src/shared/constants/modelSpecs.ts` — 1M context / 262144 output specs for the
  four rungs plus the bare `gemini-helium` API id; `-extra` / `-max` aliases on
  `gemini-helium-xhigh`.
- `src/shared/constants/pricing/oauth-subscriptions.ts` — `ag` rows at
  $1.50 / $7.50 / $0.075 for every Helium rung.
- `src/shared/constants/pricing/frontier-labs.ts` — `gemini` namespace row for
  the bare `gemini-helium` API id.
- `src/shared/constants/cliTools.ts` — Antigravity CLI tool aliases/defaults.
- `open-sse/config/freeModelCatalog.data.ts` — `agy` free-model rows.
- `open-sse/config/providers/registry/{gemini,vertex}/index.ts` — bare
  `gemini-helium` in both provider catalogs.
- `open-sse/services/providerCostData.ts` — cost fallback rows.
- `open-sse/services/antigravityQuotaFamily.ts` — a Helium (or Gemini 4) rung
  quota lookup falls back to its technical `-tiered-<rung>` bucket when the exact
  plain bucket is absent, so quota exhaustion on one form never reads healthy
  through the other.
- Discovery (`src/app/api/providers/[id]/models/discovery/normalizers.ts`) and
  Provider Limits (`src/lib/usage/providerLimits.ts`) retain Helium tier rows
  when the cli sweep/quota supplement fails.

Coverage: `tests/unit/antigravity-gemini-helium.test.ts` (plus the existing
Gemini 4 suites for shared tier helpers).
