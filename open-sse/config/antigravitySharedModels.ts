// Shared Antigravity model catalog — single source of truth for both surfaces.
//
// `agy` (CLI) and `antigravity` (IDE) share the same backend. Adding a model
// to both surfaces = one edit here. Each surface can still diverge via an
// explicit add/remove delta in its own file (currently both deltas are empty).
//
// Every id below was probed live against the Antigravity Cloud Code backend
// (2026-11-29, consumer OAuth account with cli entitlement): ids that answered
// HTTP 404 are retired upstream and must not be listed here — see
// ANTIGRAVITY_RETIRED_MODEL_IDS in antigravityModelAliases.ts.

export const ANTIGRAVITY_SHARED_MODELS = Object.freeze([
  // Gemini Helium — released 2026-12-18 as the Gemini 4 Hydrogen successor, with
  // no "4" prefix in the id. Google's Antigravity docs list four thinking levels
  // for it (Low / Medium / High default / Extra -> xhigh in the CLI, e.g.
  // `--model gemini-helium-xhigh`), and the Gemini API exposes the bare
  // `gemini-helium` id. Tier ids are served by the cli client profile only,
  // exactly like the Gemini 4 tier families below — see antigravityThinkingLevels.ts.
  // Every rung advertises 1048576 maxTokens / 262144 maxOutputTokens in the cli
  // `:fetchAvailableModels` catalog (probed 2026-12-22).
  {
    id: "gemini-helium-xhigh",
    name: "Gemini Helium (XHigh)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-helium-high",
    name: "Gemini Helium (High)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-helium-medium",
    name: "Gemini Helium (Medium)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-helium-low",
    name: "Gemini Helium (Low)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  // Gemini 4 Hydrogen — one model id per reasoning rung, exactly like Gemini
  // 3.7/3.8. The authoritative catalog (`:fetchAvailableModels` with the cli client
  // profile) advertises Low/Medium/High/Extra High (`xhigh`) as separate ids at
  // maxOutputTokens 262144, plus `gemini-4-hydrogen-sonar` as a distinct
  // smaller-output model (65536). Tier ids are served by the cli client profile only
  // (ide answers 404) — see antigravityThinkingLevels.ts. The sibling families
  // (Neon/Carbon/Argon) are listed below on the same terms; the `*-disabled`
  // variants only appear for accounts that are NOT entitled to them.
  {
    id: "gemini-4-hydrogen-xhigh",
    name: "Gemini 4 Hydrogen (Extra High)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-hydrogen-high",
    name: "Gemini 4 Hydrogen (High)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-hydrogen-medium",
    name: "Gemini 4 Hydrogen (Medium)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-hydrogen-low",
    name: "Gemini 4 Hydrogen (Low)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  // `gemini-4-hydrogen-sonar` is a separate, smaller-output model (65536) that does
  // not implement xhigh. It is advertised by the ide catalog and answers 200 on
  // generation, so it stays public as its own id.
  {
    id: "gemini-4-hydrogen-sonar",
    name: "Gemini 4 Hydrogen (Sonar)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  // Gemini 4 Neon / Carbon / Argon — the rest of the Gemini 4 tier surface.
  // Same shape as Hydrogen: one id per rung, tier baked into the id, served by the
  // cli client profile only (ide answers 404). Probed live 2026-11-29 against an
  // entitled Pro account: every id below answered 200 at the declared output cap,
  // and the cli catalog reports no `*-disabled` variants for that account. Rung sets
  // are not uniform — Neon has four rungs, Carbon and Argon stop at High.
  {
    id: "gemini-4-neon-xhigh",
    name: "Gemini 4 Neon (Extra High)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-neon-high",
    name: "Gemini 4 Neon (High)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-neon-medium",
    name: "Gemini 4 Neon (Medium)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-neon-low",
    name: "Gemini 4 Neon (Low)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-carbon-high",
    name: "Gemini 4 Carbon (High)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-carbon-medium",
    name: "Gemini 4 Carbon (Medium)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-carbon-low",
    name: "Gemini 4 Carbon (Low)",
    contextLength: 1048576,
    maxOutputTokens: 262144,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-argon-high",
    name: "Gemini 4 Argon (High)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-argon-medium",
    name: "Gemini 4 Argon (Medium)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-4-argon-low",
    name: "Gemini 4 Argon (Low)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  // Gemini 3.8 Flash tiers. Served directly at these ids by the live upstream — no
  // shared "-tiered" endpoint exists for 3.8 (unlike 3.7). The `-tiered` id is what
  // tiered-only accounts see in their live catalog, so it stays listed as the
  // routable target for those accounts.
  {
    id: "gemini-3.8-flash-high",
    name: "Gemini 3.8 Flash (High)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-3.8-flash-medium",
    name: "Gemini 3.8 Flash (Medium)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-3.8-flash-low",
    name: "Gemini 3.8 Flash (Low)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-3.8-flash-tiered",
    name: "Gemini 3.8 Flash (Tiered)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  // Gemini 3 Flash — still served live (probed 200); it is the id the older
  // client profiles report for the non-tiered Flash surface.
  {
    id: "gemini-3-flash",
    name: "Gemini 3 Flash",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "gemini-3.1-flash-lite",
    name: "Gemini 3.1 Flash Lite",
    contextLength: 1048576,
    maxOutputTokens: 65535,
    toolCalling: true,
  },
  {
    id: "gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash Lite",
    contextLength: 1048576,
    maxOutputTokens: 65535,
    toolCalling: true,
  },
  // Claude (Antigravity backend). Discussion #3184 confirmed these are
  // user-callable through both the agy and antigravity OAuth providers.
  {
    id: "claude-opus-4-6-thinking",
    name: "Claude Opus 4.6 (Thinking)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "claude-sonnet-4-6",
    name: "Claude Sonnet 4.6 (Thinking)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  // Claude 5.5 tiers on the Antigravity backend. Advertised by the live
  // `:fetchAvailableModels` catalog and served at these exact ids (probed 200 on
  // 2026-11-29); the tier is encoded in the id, so they must not collapse onto a
  // single `claude-opus-5-5` / `claude-sonnet-5-5` id.
  {
    id: "claude-opus-5-5-high",
    name: "Claude Opus 5.5 (High)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "claude-opus-5-5-medium",
    name: "Claude Opus 5.5 (Medium)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "claude-opus-5-5-low",
    name: "Claude Opus 5.5 (Low)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "claude-sonnet-5-5-high",
    name: "Claude Sonnet 5.5 (High)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "claude-sonnet-5-5-medium",
    name: "Claude Sonnet 5.5 (Medium)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  {
    id: "claude-sonnet-5-5-low",
    name: "Claude Sonnet 5.5 (Low)",
    contextLength: 1048576,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    toolCalling: true,
  },
  // GPT-OSS
  {
    id: "gpt-oss-120b-medium",
    name: "GPT-OSS 120B (Medium)",
    contextLength: 131072,
    maxOutputTokens: 32768,
    supportsReasoning: true,
    toolCalling: true,
  },
]);

/**
 * Build a surface-specific catalog from the shared base plus an explicit delta.
 * This preserves the ability for agy/antigravity to diverge in the future while
 * keeping today's single-edit maintenance path.
 */
export function buildSurfaceCatalog<T extends { id: string }>(
  base: readonly T[],
  delta: { add?: readonly T[]; remove?: readonly string[] } = {}
): readonly T[] {
  const removed = new Set(delta.remove ?? []);
  const added = delta.add ?? [];
  const filtered = base.filter((m) => !removed.has(m.id));
  return Object.freeze([...filtered, ...added]);
}
