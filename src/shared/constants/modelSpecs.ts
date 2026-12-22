/**
 * Centralized specifications for AI Models.
 * Contains maximum token caps and thinking budgets to prevent API errors
 * when clients request more than the model supports.
 */

export interface ModelSpec {
  maxOutputTokens?: number;
  contextWindow?: number;
  defaultThinkingBudget?: number;
  thinkingBudgetCap?: number;
  thinkingOverhead?: number; // buffer de tokens para thinking
  adaptiveMaxTokens?: number; // tokens disponíveis para output quando thinking ativo
  aliases?: string[]; // IDs alternativos para este modelo
  supportsThinking?: boolean;
  supportsTools?: boolean;
  supportsVision?: boolean;
  /**
   * Model may emit tool calls in DSML XML format (`<｜DSML｜tool_calls>...`) instead of
   * native OpenAI tool_calls JSON. When true, the response sanitizer attempts to parse
   * DSML blocks from content and convert them to standard tool_calls. Strictly opt-in
   * per-model — only DeepSeek V4.1-flash is known to produce this format.
   */
  supportsDsmlToolCalls?: boolean;
  // Model defaults to adaptive thinking and REJECTS an explicit `thinking.type:"disabled"`
  // (upstream returns 400). Used to normalize the request when a combo/route substitutes
  // this model after the client already chose `disabled`. See issue #3554.
  rejectsThinkingDisabled?: boolean;
  // Model ONLY supports adaptive thinking: manual extended thinking was removed. Sending
  // `thinking.type:"enabled"` or any `thinking.budget_tokens` returns HTTP 400; reasoning
  // is steered exclusively by `output_config.effort` (low/medium/high/xhigh/max). True for
  // Claude Opus 4.7 and later (Opus 4.7/4.8/5, Fable 5). Per Anthropic's migration guide,
  // any request that tries to set a fixed thinking budget gets a 400 error.
  adaptiveThinkingOnly?: boolean;
  // The model rejects tool_choice values that require a tool call. Keep tools available,
  // but normalize a forced choice to the default auto behavior before dispatch. Fable 5.1 always runs
  // adaptive thinking, so forced tool use cannot be combined with any valid request.
  rejectsForcedToolChoice?: boolean;
  // Highest effort accepted while `thinking.type:"disabled"` is present. Claude Opus 5
  // rejects disabled thinking with xhigh/max, while accepting it through high.
  maxEffortWhenThinkingDisabled?: "high";
  // Explicit operator override for the no-thinking gateway alias (Fase 8.1). When unset,
  // the catalog auto-advertises a `no-think/…` variant for
  // Claude-family thinking-capable models that honor `disabled`. Set `true` to force the
  // variant on for any other model, or `false` to suppress it. See open-sse/utils/noThinkingAlias.ts.
  noThinkingAlias?: boolean;
  // Per-model default reasoning effort (#6879). When the incoming request carries no
  // `reasoning_effort` / `reasoning` / `thinking` field of any shape, the resolved
  // upstream model's `defaultReasoningEffort` is injected as `reasoning_effort` on the
  // OpenAI-format dispatch path before the request leaves the gateway. An explicit
  // client value — including one forwarded verbatim through a combo leg — always wins;
  // this is a no-op for it. Unset preserves current behavior (no injection). Lets an
  // operator strip-by-default a thinks-by-default model (measured: gemini-flash-lite
  // burns ~277 reasoning tokens on a plain request; `reasoning_effort:"none"` → 0)
  // without patching every client. See open-sse/services/defaultReasoningEffort.ts.
  defaultReasoningEffort?: "none" | "low" | "medium" | "high";
  // Global upstream reasoning-effort enum for strict models, keyed by model id. When a
  // model accepts ONLY a fixed set of reasoning_effort values (e.g. GLM-5.3-Flash:
  // low|high|max, rejecting xhigh and any "disable thinking" attempt), declaring it here
  // makes it apply to EVERY provider that resolves the model id — a passthrough provider
  // with no curated registry entry still honors the upstream contract, and the sanitizer
  // preserves `max` verbatim instead of normalizing it to xhigh. Registry entries
  // (`RegistryModel.supportedThinkingEfforts`) win when both exist. See
  // open-sse/config/providerModels.ts::getSupportedThinkingEfforts.
  supportedThinkingEfforts?: readonly string[];
}

const BEDROCK_CLAUDE_ALIASES = (...modelIds: string[]) => [
  ...new Set(
    modelIds.flatMap((modelId) => [
      modelId,
      `anthropic.${modelId}`,
      `eu.anthropic.${modelId}`,
      `us.anthropic.${modelId}`,
      `global.anthropic.${modelId}`,
      `bedrock/anthropic.${modelId}`,
      `bedrock/eu.anthropic.${modelId}`,
      `bedrock/us.anthropic.${modelId}`,
      `bedrock/global.anthropic.${modelId}`,
    ])
  ),
];

// Provider discovery/sync sources can under-report GLM-5.2 IDs as 128K.
// Keep native/bare Z.AI GLM-5.2 context authoritative, but do not blindly apply
// it to every provider-wrapped alias: hosted providers can and do cap lower.
const AUTHORITATIVE_CONTEXT_WINDOW_MODEL_IDS = new Set(["glm-5.2", "glm-5.2-high", "glm-5.2-max"]);
const AUTHORITATIVE_PROVIDER_CONTEXT_WINDOWS = new Map<string, number>([
  ["cloudflare-ai/@cf/zai-org/glm-5.2", 262144],
  // Hugging Face Router has 1M-capable backends, but bare routing can select
  // lower-context providers (notably Together at 262K), so advertise a safe floor
  // unless the caller can pin a 1M-capable backend.
  ["huggingface/zai-org/glm-5.2", 262144],
  ["opencode/glm-5.2", 1000000],
  ["opencode-zen/glm-5.2", 1000000],
  ["opencode-go/glm-5.2", 1000000],
  ["zenmux/z-ai/glm-5.2", 1000000],
  ["zenmux/z-ai/glm-5.2-free", 1000000],
]);

const GPT_5_6_MODEL_SPEC = {
  maxOutputTokens: 128000,
  contextWindow: 1050000,
  // Reserve 32K for visible response: thinking + response must both fit
  // under maxOutputTokens. A cap equal to maxOutputTokens leaves zero room
  // for the actual response when thinking consumes the full budget.
  thinkingBudgetCap: 96000,
  supportsThinking: true,
  supportsTools: true,
  supportsVision: true,
} satisfies ModelSpec;

const GEMINI_35_FLASH_MODEL_SPEC = {
  maxOutputTokens: 65536,
  contextWindow: 1048576,
  supportsThinking: false,
  supportsTools: true,
  supportsVision: true,
} satisfies ModelSpec;

export const MODEL_SPECS: Record<string, ModelSpec> = {
  // Public API limits; Codex's smaller window lives in its provider registry.
  "gpt-6.1-sol": {
    ...GPT_5_6_MODEL_SPEC,
    aliases: ["openai/gpt-6.1-sol"],
  },
  // Public model limits; the Codex registry supplies its smaller OAuth window.
  // https://developers.openai.com/api/docs/models/gpt-6-astra
  "gpt-6-astra": {
    ...GPT_5_6_MODEL_SPEC,
    aliases: ["openai/gpt-6-astra"],
  },
  // #15023: Sol and Luna were missing from the spec map; the public API context
  // window is 1,050,000 (same as Astra). Without an entry, getModelSpec() returned
  // undefined and any spec-aware path (capability filter, compaction guard) fell
  // back to 128k, the same wrong value advertised by the importer.
  "gpt-6-sol": {
    ...GPT_5_6_MODEL_SPEC,
    aliases: ["openai/gpt-6-sol"],
  },
  "gpt-6-luna": {
    ...GPT_5_6_MODEL_SPEC,
    aliases: ["openai/gpt-6-luna"],
  },
  "gpt-5.6": {
    ...GPT_5_6_MODEL_SPEC,
    aliases: ["openai/gpt-5.6"],
  },
  "gpt-5.6-sol": {
    ...GPT_5_6_MODEL_SPEC,
    aliases: ["openai/gpt-5.6-sol"],
  },
  "gpt-5.6-terra": {
    ...GPT_5_6_MODEL_SPEC,
    aliases: ["openai/gpt-5.6-terra"],
  },
  "gpt-5.6-luna": {
    ...GPT_5_6_MODEL_SPEC,
    aliases: ["openai/gpt-5.6-luna"],
  },

  "gpt-5.5": {
    maxOutputTokens: 128000,
    contextWindow: 1050000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  "gpt-5.4": {
    maxOutputTokens: 131072,
    contextWindow: 409600,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["openai/gpt-5.4"],
  },

  // ── GPT-4o family ──────────────────────────────────────────────
  "gpt-4o-mini": {
    maxOutputTokens: 16384,
    contextWindow: 128000,
    supportsThinking: false,
    supportsTools: true,
    supportsVision: true,
    aliases: ["openai/gpt-4o-mini"],
  },
  "gpt-4o": {
    maxOutputTokens: 16384,
    contextWindow: 128000,
    supportsThinking: false,
    supportsTools: true,
    supportsVision: true,
    aliases: ["openai/gpt-4o"],
  },

  // ── Gemini 2.5 and 3.5 Flash series ──────────────────────────────
  "gemini-2.5-flash": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    // #3842: real Google max thinking budget for 2.5-flash is 24576; declaring the
    // cap makes capThinkingBudget() actually clamp instead of passing values through.
    thinkingBudgetCap: 24576,
    supportsThinking: false,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-3.5-flash-extra-low": {
    ...GEMINI_35_FLASH_MODEL_SPEC,
    thinkingBudgetCap: 0,
  },
  "gemini-3.5-flash-low": { ...GEMINI_35_FLASH_MODEL_SPEC },
  "gemini-3-flash-agent": {
    ...GEMINI_35_FLASH_MODEL_SPEC,
    thinkingBudgetCap: 0,
  },

  // ── Gemini 3.6 Flash (retired upstream tiers kept only for back-compat) ───
  // The model id itself selects the upstream reasoning tier. Antigravity
  // still rejects client-supplied thinking parameters, so keep the explicit-parameter
  // capability aligned with the existing Gemini 3.5 tier ids.
  "gemini-3.6-flash-high": { ...GEMINI_35_FLASH_MODEL_SPEC },
  "gemini-3.6-flash-medium": { ...GEMINI_35_FLASH_MODEL_SPEC },
  "gemini-3.6-flash-low": { ...GEMINI_35_FLASH_MODEL_SPEC },
  // Gemini 3.5 Flash Lite — served live by the Antigravity backend (probed 200).
  "gemini-3.5-flash-lite": {
    maxOutputTokens: 65535,
    contextWindow: 1048576,
    supportsThinking: false,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Gemini 4 Hydrogen (current Antigravity Cloud Code live tiers) ────────
  // ONE spec per reasoning rung, exactly like Gemini 3.7/3.8: the catalog
  // (`:fetchAvailableModels` with the cli client profile) advertises
  // gemini-4-hydrogen-{low,medium,high,xhigh} at maxOutputTokens 262144, where
  // `xhigh` is the catalog's "Extra High" rung (thinkingLevel sentinel 100).
  // `gemini-4-hydrogen-sonar` is a DISTINCT smaller-output model (65536) that does
  // not implement XHIGH. Tier ids are served by the cli client profile only (ide
  // answers 404). See open-sse/config/antigravityThinkingLevels.ts.
  "gemini-4-hydrogen-xhigh": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    // The client-facing "extra"/"max" names are the fourth rung, so they carry the
    // XHigh spec — classifying them under Low made metadata lookups disagree with
    // the id the executor actually sends.
    aliases: ["gemini-4-hydrogen-extra", "gemini-4-hydrogen-max"],
  },
  "gemini-4-hydrogen-high": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-hydrogen-medium": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-hydrogen-low": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-hydrogen-sonar": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Gemini Helium (released 2026-12-18, Antigravity Cloud Code / API) ──────
  // Same tier-in-id shape as Gemini 4 but the product dropped the "4": the live
  // cli catalog advertises `gemini-helium-{low,medium,high,xhigh}` at 262144
  // output (1.5.19 probe, 2026-12-22). Default rung is High; `gemini-helium` is
  // the bare id used by the Gemini API. Tier ids are served by the cli client
  // profile only (same rule as Gemini 4).
  "gemini-helium-xhigh": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["gemini-helium-extra", "gemini-helium-max"],
  },
  "gemini-helium-high": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-helium-medium": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-helium-low": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-helium": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Gemini 4 Neon / Carbon / Argon (same live tier surface) ──────
  // One spec per rung: the tier lives in the model id, so none of these carry a
  // `defaultThinkingBudget` — a budget forwarded alongside the id can contradict it
  // (argon rejects `xhigh` outright with HTTP 400). Output caps come from the live
  // catalog: 262144 for Neon/Carbon, 65536 for Argon. Tier ids are served by the cli
  // client profile only (ide answers 404).
  "gemini-4-neon-xhigh": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["gemini-4-neon-extra", "gemini-4-neon-max"],
  },
  "gemini-4-neon-high": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-neon-medium": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-neon-low": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-carbon-high": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-carbon-medium": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-carbon-low": {
    maxOutputTokens: 262144,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-argon-high": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-argon-medium": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-4-argon-low": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Gemini 3.8 Flash (current Antigravity/AGY live tiers) ─────────
  // Served directly at its own tier ids by the live Cloud Code upstream.
  "gemini-3.8-flash-high": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    defaultThinkingBudget: 24576,
    thinkingBudgetCap: 24576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-3.8-flash-medium": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    defaultThinkingBudget: 8192,
    thinkingBudgetCap: 24576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-3.8-flash-low": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    defaultThinkingBudget: 1024,
    thinkingBudgetCap: 24576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "gemini-3.8-flash": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    defaultThinkingBudget: 8192,
    thinkingBudgetCap: 24576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["gemini-3.8-flash-tiered"],
  },
  "gemini-3.8-flash-tiered": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    defaultThinkingBudget: 8192,
    thinkingBudgetCap: 24576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Gemini 3 Flash series ───────────────────────────────────────
  "gemini-3-flash": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    defaultThinkingBudget: 0,
    thinkingBudgetCap: 0,
    supportsThinking: false,
    supportsTools: true,
    supportsVision: true,
    aliases: ["gemini-3-flash-preview", "gemini-3.1-flash-lite-preview"],
  },

  // ── Gemini 3.1 Pro ───────────────────────────────────────────────
  "gemini-3.1-pro": {
    maxOutputTokens: 65535,
    contextWindow: 1048576,
    defaultThinkingBudget: 24576,
    thinkingBudgetCap: 32768,
    thinkingOverhead: 1000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: [
      "gemini-pro-agent",
      "gemini-3.1-pro-high",
      "gemini-3-pro-high",
      "gemini-3-pro-preview",
      "gemini-3.1-pro-preview",
      "gemini-3.1-pro-preview-customtools",
    ],
  },

  // ── Gemini 3.1 Pro Low (deprecated, kept for back-compat) ────────
  "gemini-3.1-pro-low": {
    maxOutputTokens: 65535,
    contextWindow: 1048576,
    defaultThinkingBudget: 8192,
    thinkingBudgetCap: 16000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["gemini-3-pro-low"],
  },

  // ── Gemini 3.5 Flash ─────────────────────────────────────────────
  "gemini-3.5-flash": {
    ...GEMINI_35_FLASH_MODEL_SPEC,
    aliases: ["gemini-3.5-flash-high"],
  },

  // ── Claude Opus 4.5 ─────────────────────────────────────────────
  "claude-opus-4-5": {
    maxOutputTokens: 32768,
    contextWindow: 200000,
    defaultThinkingBudget: 10000,
    thinkingBudgetCap: 32000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Claude Sonnet 4.5 ───────────────────────────────────────────
  "claude-sonnet-4-5": {
    maxOutputTokens: 64000,
    contextWindow: 200000,
    thinkingBudgetCap: 62000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: BEDROCK_CLAUDE_ALIASES("claude-sonnet-4-5", "claude-sonnet-4-5-20250929"),
  },

  // ── Claude Opus 4.5 (full ID — overrides prefix match on claude-opus-4-5) ──
  "claude-opus-4-5-20251101": {
    maxOutputTokens: 64000,
    contextWindow: 200000,
    defaultThinkingBudget: 10000,
    thinkingBudgetCap: 32000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Claude Sonnet 4.6 ───────────────────────────────────────────
  "claude-sonnet-4-6": {
    maxOutputTokens: 64000,
    contextWindow: 1000000,
    thinkingBudgetCap: 62000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: BEDROCK_CLAUDE_ALIASES("claude-sonnet-4-6", "claude-sonnet-4.6"),
  },

  // ── Claude Sonnet 5 ─────────────────────────────────────────────
  "claude-sonnet-5": {
    // 1M context, 128K max output. Adaptive-thinking-only (manual
    // budget_tokens / thinking.type:"enabled" return 400; effort-steered);
    // unlike Fable 5 it still accepts thinking.type:"disabled".
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    defaultThinkingBudget: 32000,
    thinkingBudgetCap: 120000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    adaptiveThinkingOnly: true,
    aliases: BEDROCK_CLAUDE_ALIASES("claude-sonnet-5"),
  },

  // ── Claude Haiku 5.5 ────────────────────────────────────────────
  // Adaptive-thinking-only, like Sonnet 5.5: `thinking.type:"enabled"` returns
  // 400 ("use thinking.type.adaptive and output_config.effort"). Haiku 4.5 and
  // earlier still accept manual budgets, so this spec must NOT be widened to
  // the /haiku/ family. Limits from the gateway catalog (context 1M, output 128K).
  "claude-haiku-5-5": {
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    adaptiveThinkingOnly: true,
    supportedThinkingEfforts: ["low", "medium", "high", "xhigh", "max"],
    aliases: BEDROCK_CLAUDE_ALIASES("claude-haiku-5-5", "claude-haiku-5.5"),
  },

  // ── Claude Sonnet 5.5 ───────────────────────────────────────────
  "claude-sonnet-5-5": {
    // Same shape as Sonnet 5, but it rejects thinking.type:"disabled"
    // (use between_tools) and forced tool_choice (any/tool).
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    defaultThinkingBudget: 32000,
    thinkingBudgetCap: 120000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    adaptiveThinkingOnly: true,
    rejectsThinkingDisabled: true,
    rejectsForcedToolChoice: true,
    aliases: BEDROCK_CLAUDE_ALIASES("claude-sonnet-5-5"),
  },

  // ── Claude Sonnet 5.5 (Antigravity per-tier ids) ────────────────
  // The Antigravity backend serves Claude 5.5 with the tier encoded in the model id
  // (`-high` / `-medium` / `-low`) instead of an effort field, so each rung needs its
  // own spec key. Same wire envelope as the family id above.
  "claude-sonnet-5-5-high": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "claude-sonnet-5-5-medium": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "claude-sonnet-5-5-low": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Claude Opus 4.6 ─────────────────────────────────────────────
  "claude-opus-4-6": {
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    // Anthropic accepts thinking.budget_tokens in [1024, 128000]; cap
    // a bit below to leave headroom for the visible response within
    // max_tokens (thinking + response must both fit under max_tokens).
    defaultThinkingBudget: 32000,
    thinkingBudgetCap: 120000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: BEDROCK_CLAUDE_ALIASES("claude-opus-4-6", "claude-opus-4.6"),
  },

  // ── Claude Opus 4.7 ─────────────────────────────────────────────
  "claude-opus-4-7": {
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    // Opus 4.7 removed manual extended thinking: a fixed `thinking.budget_tokens`
    // (or `thinking.type:"enabled"`) returns 400. Reasoning is adaptive-only and
    // steered by `output_config.effort`. defaultThinkingBudget/thinkingBudgetCap
    // are retained only as caps for any legacy budget path; the request flow
    // collapses manual thinking to adaptive before dispatch (see adaptiveThinkingOnly).
    defaultThinkingBudget: 32000,
    thinkingBudgetCap: 120000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    adaptiveThinkingOnly: true,
    aliases: BEDROCK_CLAUDE_ALIASES("claude-opus-4-7", "claude-opus-4.7"),
  },

  // ── Claude Fable 5.1 ────────────────────────────────────────────
  "claude-fable-5-1": {
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    defaultThinkingBudget: 32000,
    thinkingBudgetCap: 120000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    rejectsThinkingDisabled: true,
    adaptiveThinkingOnly: true,
    rejectsForcedToolChoice: true,
    aliases: BEDROCK_CLAUDE_ALIASES("claude-fable-5-1"),
  },

  // ── Claude Fable 5 ──────────────────────────────────────────────
  "claude-fable-5": {
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    defaultThinkingBudget: 32000,
    thinkingBudgetCap: 120000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    // Fable 5 defaults to adaptive thinking and rejects `thinking.type:"disabled"` (#3554).
    rejectsThinkingDisabled: true,
    // …and, like Opus 4.7+, rejects manual budgets/`type:"enabled"` (adaptive-only).
    adaptiveThinkingOnly: true,
    aliases: BEDROCK_CLAUDE_ALIASES("claude-fable-5"),
  },

  // ── Claude Opus 5.5 ─────────────────────────────────────────────
  "claude-opus-5-5": {
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    defaultThinkingBudget: 32000,
    thinkingBudgetCap: 120000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    rejectsThinkingDisabled: true,
    adaptiveThinkingOnly: true,
    rejectsForcedToolChoice: true,
    defaultReasoningEffort: "medium",
    aliases: BEDROCK_CLAUDE_ALIASES("claude-opus-5-5", "claude-opus-5.5"),
  },
  // Antigravity serves Claude Opus 5.5 with the tier inside the model id
  // (`-high` / `-medium` / `-low`), so each rung needs its own spec key. The wire
  // envelope matches the Antigravity Claude rows above (no manual thinking budget).
  "claude-opus-5-5-high": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "claude-opus-5-5-medium": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "claude-opus-5-5-low": {
    maxOutputTokens: 65536,
    contextWindow: 1048576,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Claude Opus 5 ───────────────────────────────────────────────
  "claude-opus-5": {
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    defaultThinkingBudget: 32000,
    thinkingBudgetCap: 120000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    adaptiveThinkingOnly: true,
    maxEffortWhenThinkingDisabled: "high",
    aliases: BEDROCK_CLAUDE_ALIASES("claude-opus-5"),
  },

  // ── Claude Opus 4.8 ─────────────────────────────────────────────
  "claude-opus-4-8": {
    maxOutputTokens: 128000,
    contextWindow: 1000000,
    // Opus 4.8 inherits Opus 4.7's adaptive thinking constraints: no fixed
    // thinking budget requests, with effort controlled by output_config.
    defaultThinkingBudget: 32000,
    thinkingBudgetCap: 120000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    adaptiveThinkingOnly: true,
    aliases: BEDROCK_CLAUDE_ALIASES("claude-opus-4-8", "claude-opus-4.8", "claude-opus-4.8-fast"),
  },

  // ── Claude Sonnet 4.5 ───────────────────────────────────────────
  "claude-sonnet-4-5-20250929": {
    maxOutputTokens: 64000,
    contextWindow: 200000,
    thinkingBudgetCap: 62000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["claude-sonnet-4.5"],
  },

  // ── Claude Haiku 4.5 ────────────────────────────────────────────
  "claude-haiku-4-5-20251001": {
    maxOutputTokens: 64000,
    contextWindow: 200000,
    thinkingBudgetCap: 62000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["claude-haiku-4.5"],
  },

  // ── Kimi K3 (Moonshot API — 1M context/output, native vision) ────
  // `k3` is the Kimi Coding / kimi-coding-apikey wire id (#8250).
  "kimi-k3": {
    maxOutputTokens: 1048576,
    contextWindow: 1048576,
    thinkingBudgetCap: 32768,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["k3"],
  },

  // ── Kimi K2.6 (Moonshot API — 262K native) ──────────────────────
  "kimi-k2.6": {
    maxOutputTokens: 262144,
    contextWindow: 262144,
    thinkingBudgetCap: 32768,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["kimi-k2.6-thinking"],
  },

  // ── Kimi K2.7 Code (Moonshot — 262K native, parity with K2.6) ───
  // #3761: importing this via Ollama Cloud's sparse /v1/models gave it no caps, so it
  // fell back to the 128K/8K defaults and lost vision/thinking. Pin the real values.
  "kimi-k2.7-code": {
    maxOutputTokens: 262144,
    contextWindow: 262144,
    thinkingBudgetCap: 32768,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["kimi-k2.7", "kimi-k2.7-code-thinking", "kimi-k2.7-code-highspeed"],
  },

  // ── Kimi K2.5 (Moonshot — 262K native, parity with K2.6) ────────
  "kimi-k2.5": {
    maxOutputTokens: 262144,
    contextWindow: 262144,
    thinkingBudgetCap: 32768,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["kimi-k2.5-thinking"],
  },

  // ── Qwen3.x Plus / Max (Bailian — multimodal text/image/video, 1M context) ─
  "qwen3-max": {
    maxOutputTokens: 65536,
    contextWindow: 1000000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    aliases: ["qwen3.7-max", "qwen3-max-2026-01-23"],
  },
  "qwen3.8-max-preview": {
    maxOutputTokens: 65536,
    contextWindow: 1000000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "qwen3.6-plus": {
    maxOutputTokens: 65536,
    contextWindow: 1000000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },
  "qwen3.5-plus": {
    maxOutputTokens: 65536,
    contextWindow: 1000000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
  },

  // ── Xiaomi MiMo V2.5 (1M context, consensus across 7+ sync sources) ──
  // Vision: ONLY mimo-v2.5 and mimo-v2-omni accept images per Xiaomi's docs
  // (mimo.mi.com .../image-understanding). The *-pro chat models are TEXT-ONLY;
  // models.dev mislabels them (hermes-agent#18884) — a hard override in
  // src/lib/modelCapabilities.ts also beats that wrong synced attachment.
  "mimo-v2.5-pro": {
    maxOutputTokens: 131072,
    contextWindow: 1048576,
    supportsTools: true,
    supportsVision: false,
  },
  "mimo-v2.5": {
    maxOutputTokens: 131072,
    contextWindow: 1048576,
    supportsTools: true,
    supportsVision: true,
  },
  "mimo-v2-pro": {
    maxOutputTokens: 131072,
    contextWindow: 262144,
    supportsTools: true,
    supportsVision: false,
  },
  "mimo-v2-omni": {
    maxOutputTokens: 131072,
    contextWindow: 262144,
    supportsTools: true,
    supportsVision: true,
  },
  "mimo-v2-flash": {
    maxOutputTokens: 65536,
    contextWindow: 262144,
    supportsTools: true,
  },

  // ── Z.AI GLM-5.2 (1M context, 128K max output, strict effort tiers) ──
  // Same strict low|high|max enum as the GLM-5.3 family: Zhipu's top reasoning
  // tier is literally "max", not "xhigh" (ollama-cloud GLM 5.2 accepts
  // low|medium|high|max|none and rejects xhigh — see reasoningEffort.ts
  // supportsMaxEffortForProvider). Declared globally so EVERY provider
  // resolving a glm-5.2* id (zai, glm, qwen-cloud, decart/zai-org passthrough,
  // …) inherits the strict enum and the sanitizer preserves `max` verbatim
  // instead of normalizing it to xhigh.
  "glm-5.2": {
    maxOutputTokens: 131072,
    contextWindow: 1000000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
    supportedThinkingEfforts: ["low", "high", "max"],
  },
  "glm-5.2-high": {
    maxOutputTokens: 131072,
    contextWindow: 1000000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
    supportedThinkingEfforts: ["low", "high", "max"],
  },
  "glm-5.2-max": {
    maxOutputTokens: 131072,
    contextWindow: 1000000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
    supportedThinkingEfforts: ["low", "high", "max"],
  },

  // ── Z.AI GLM-5.x (200K context, 128K max output) ─────────────────
  "glm-5.1": {
    maxOutputTokens: 128000,
    contextWindow: 200000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
  },
  "glm-5": {
    maxOutputTokens: 128000,
    contextWindow: 200000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
  },

  // ── Z.AI GLM-5.3-Flash (native multimodal, strict effort tiers) ──
  // First native multimodal model in the GLM-5 series (vision handled via
  // VISION_MODEL_ID_FRAGMENTS "glm-5.3-flash"). Always runs in thinking mode
  // upstream and only accepts reasoning_effort {low, high, max} — it REJECTS
  // xhigh and any "disable thinking" attempt (HTTP 400). Declared globally so
  // every provider resolving this model id (bai, z.ai, …) inherits the strict
  // enum without a per-provider registry entry (sanitizer preserves `max`
  // verbatim instead of normalizing it to xhigh).
  "glm-5.3": {
    maxOutputTokens: 131072,
    contextWindow: 1000000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
    supportedThinkingEfforts: ["low", "high", "max"],
  },
  "glm-5.3-flash": {
    maxOutputTokens: 131072,
    contextWindow: 1000000,
    thinkingBudgetCap: 38912,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    supportedThinkingEfforts: ["low", "high", "max"],
  },

  // ── MiniMax M3 (1M context, 512K max output) ─────────────────────
  // max output verified against MiniMax docs / OpenRouter / Artificial
  // Analysis (Nov 2025 launch): 1,048,576-token context, up to 512K output.
  "minimax-m3": {
    maxOutputTokens: 512000,
    contextWindow: 1048576,
    thinkingBudgetCap: 32768,
    supportsThinking: true,
    supportsTools: true,
    aliases: ["MiniMax-M3", "MiniMaxAI/MiniMax-M3"],
  },

  // ── MiniMax M2.x (200K context family) ───────────────────────────
  "minimax-m2.7": {
    maxOutputTokens: 131072,
    contextWindow: 204800,
    thinkingBudgetCap: 32768,
    supportsThinking: true,
    supportsTools: true,
    aliases: ["MiniMax-M2.7", "MiniMaxAI/MiniMax-M2.7"],
  },
  "minimax-m2.5": {
    maxOutputTokens: 131072,
    contextWindow: 200000,
    thinkingBudgetCap: 32768,
    supportsThinking: true,
    supportsTools: true,
    aliases: ["MiniMax-M2.5"],
  },

  // ── DeepSeek V4 (1M context, 384K max output) ────────────────────
  // The DeepSeek V4 family thinks up to `max` (its top reasoning tier is
  // literally "max", not "xhigh"). Declared globally (same pattern as
  // GLM-5.3-Flash above) so EVERY provider resolving a deepseek-v4* id —
  // bai, deepseek, opencode-go, the -vision-exp/-free variants (matched by
  // prefix in getCanonicalModelSpecId) — inherits the strict enum and the
  // sanitizer preserves `max` verbatim instead of normalizing it to xhigh.
  "deepseek-v4-pro": {
    maxOutputTokens: 384000,
    contextWindow: 1000000,
    // Reserve 4K for visible response: thinking + response must both fit
    // under maxOutputTokens. A cap equal to maxOutputTokens leaves zero room
    // for the actual response when thinking consumes the full budget.
    thinkingBudgetCap: 380000,
    supportsThinking: true,
    supportsTools: true,
    supportedThinkingEfforts: ["low", "high", "max"],
  },
  "deepseek-v4-flash": {
    maxOutputTokens: 384000,
    contextWindow: 1000000,
    thinkingBudgetCap: 380000,
    supportsThinking: true,
    supportsTools: true,
    supportedThinkingEfforts: ["low", "high", "max"],
  },

  // ── DeepSeek V4.1-Flash (native multimodal, 2026-09-10) ──────────
  // First DeepSeek Flash with native visual understanding (JPEG/PNG/GIF/WebP,
  // api-docs.deepseek.com/guides/vision). The official API model string is
  // `deepseek-flash`; the V4 family ids (deepseek-v4-flash,
  // deepseek-v4-flash-vision-exp) are retired and temporarily route here.
  // Thinking is enabled by default with effort {low, high, max} (thinking_mode
  // guide); 1M context / 384K max output, same envelope as the V4 family.
  // Declared globally so EVERY provider resolving a deepseek-v4.1-flash* id —
  // native deepseek, bai, custom:*, aggregator namespaces matched by the
  // `deepseek-v4.1-flash` VISION_MODEL_ID_FRAGMENTS heuristic — inherits the
  // vision flag and the strict enum (sanitizer preserves `max` verbatim).
  "deepseek-v4.1-flash": {
    maxOutputTokens: 384000,
    contextWindow: 1000000,
    // Reserve 4K for visible response: thinking + response must both fit
    // under maxOutputTokens (same rationale as the V4 family above).
    thinkingBudgetCap: 380000,
    supportsThinking: true,
    supportsTools: true,
    supportsVision: true,
    supportsDsmlToolCalls: true,
    supportedThinkingEfforts: ["low", "high", "max"],
    aliases: ["deepseek-flash", "deepseek-v4.1-flash-expires-on-0910"],
  },

  // ── Tencent Hunyuan 3 Preview ────────────────────────────────────
  "hy3-preview": {
    maxOutputTokens: 262144,
    contextWindow: 262144,
    thinkingBudgetCap: 32768,
    supportsThinking: true,
    supportsTools: true,
  },

  // Defaults
  __default__: {},
};

export function getCanonicalModelSpecId(modelId: string): string | null {
  if (MODEL_SPECS[modelId]) return modelId;

  // Case-insensitive lookups: upstream model ids are often capitalized
  // (e.g. "MiniMax-M2.7") while specs/aliases use lowercase ids (#3141).
  const lower = modelId.toLowerCase();

  // Exact match (case-insensitive)
  for (const canonical of Object.keys(MODEL_SPECS)) {
    if (canonical.toLowerCase() === lower) return canonical;
  }

  // Buscas por alias (case-insensitive)
  for (const [canonical, spec] of Object.entries(MODEL_SPECS)) {
    if (spec.aliases?.some((alias) => alias.toLowerCase() === lower)) return canonical;
  }

  // Prefix matching (case-insensitive): pick the MOST SPECIFIC (longest) key
  // that is a prefix — insertion order must not matter. E.g. "glm-5.3-flash-vision"
  // must resolve to "glm-5.3-flash" (len 12), not "glm-5" (len 5). Short generic
  // keys ("glm-5") must never shadow longer family specs ("glm-5.3-flash", "glm-5.3").
  let bestPrefixKey: string | null = null;
  let bestPrefixLen = -1;
  for (const key of Object.keys(MODEL_SPECS)) {
    if (key === "__default__") continue;
    const k = key.toLowerCase();
    if (lower.startsWith(k) && k.length > bestPrefixLen) {
      bestPrefixKey = key;
      bestPrefixLen = k.length;
    }
  }
  if (bestPrefixKey) return bestPrefixKey;

  return null;
}

export function getModelSpec(modelId: string): ModelSpec | undefined {
  const canonical = getCanonicalModelSpecId(modelId);
  return canonical ? MODEL_SPECS[canonical] : undefined;
}

export function getAuthoritativeContextWindow(modelId: string | null | undefined): number | null {
  if (typeof modelId !== "string" || modelId.length === 0) return null;
  const normalized = modelId.toLowerCase();
  for (const canonical of AUTHORITATIVE_CONTEXT_WINDOW_MODEL_IDS) {
    if (canonical.toLowerCase() === normalized)
      return MODEL_SPECS[canonical]?.contextWindow ?? null;
  }
  return null;
}

export function getAuthoritativeProviderContextWindow(
  provider: string | null | undefined,
  modelId: string | null | undefined
): number | null {
  if (typeof provider !== "string" || typeof modelId !== "string") return null;
  const key = `${provider}/${modelId}`.toLowerCase();
  return AUTHORITATIVE_PROVIDER_CONTEXT_WINDOWS.get(key) ?? null;
}

/**
 * Normalize a request's `thinking` field against the (possibly combo-substituted) target model.
 *
 * A combo/route can swap the upstream model AFTER the client already chose its `thinking`
 * value. Claude Code sends `thinking:{type:"disabled"}` for internal title/name-generation
 * calls — valid for opus/sonnet, but claude-fable-5 defaults to adaptive thinking and rejects
 * `type:"disabled"` with an upstream 400. When the resolved target model is flagged
 * `rejectsThinkingDisabled`, drop the now-invalid `thinking` so the model uses its adaptive
 * default instead of hard-failing. Models that accept `disabled` are left untouched, and any
 * non-`disabled` thinking (enabled/adaptive) is always preserved. See issue #3554.
 */
export function normalizeThinkingForModel<T extends Record<string, unknown>>(
  body: T,
  modelId: string
): T {
  const thinking = body?.thinking as Record<string, unknown> | undefined;
  if (
    thinking &&
    typeof thinking === "object" &&
    thinking.type === "disabled" &&
    getModelSpec(modelId)?.rejectsThinkingDisabled
  ) {
    const { thinking: _omitted, ...rest } = body as Record<string, unknown>;
    return normalizeForcedToolChoiceForModel(rest as T, modelId);
  }
  return normalizeForcedToolChoiceForModel(body, modelId);
}

/**
 * Normalize tool-choice constraints that a resolved model cannot accept.
 *
 * Claude Fable 5.1 always uses adaptive thinking and rejects tool choices that force
 * either any tool or one named tool. Preserve the declared tools and every unrelated
 * request field, but drop the choice to select the default `auto` behavior so routing a
 * request to Fable 5.1 does not turn a recoverable preference into an upstream 400.
 */
export function normalizeForcedToolChoiceForModel<T extends Record<string, unknown>>(
  body: T,
  modelId: string
): T {
  if (!getModelSpec(modelId)?.rejectsForcedToolChoice) return body;

  const toolChoice = body.tool_choice;
  const forced =
    toolChoice === "required" ||
    toolChoice === "any" ||
    (toolChoice !== null &&
      typeof toolChoice === "object" &&
      !Array.isArray(toolChoice) &&
      ["any", "tool", "function"].includes(
        String((toolChoice as Record<string, unknown>).type || "").toLowerCase()
      ));
  if (!forced) return body;

  const { tool_choice: _omitted, ...rest } = body;
  return rest as T;
}

export function capMaxOutputTokens(modelId: string, requested?: number): number | undefined {
  const spec = getModelSpec(modelId);
  const cap = spec?.maxOutputTokens;
  const hasRequested = typeof requested === "number" && Number.isFinite(requested);
  if (typeof cap !== "number") return hasRequested ? requested : undefined;
  return hasRequested ? Math.min(requested, cap) : cap;
}

export function getDefaultThinkingBudget(modelId: string): number {
  return getModelSpec(modelId)?.defaultThinkingBudget ?? 0;
}

/**
 * True when the resolved model only supports adaptive thinking and rejects manual
 * extended thinking. For these models (Claude Opus 4.7+/Fable 5) a `thinking.type:"enabled"`
 * or any `thinking.budget_tokens` is a hard 400 — reasoning must be steered via
 * `output_config.effort`. Used by the request flow to collapse manual thinking to
 * `{type:"adaptive"}` before dispatch. Matches dated/Bedrock aliases via getModelSpec.
 */
export function isAdaptiveThinkingOnly(modelId: string | null | undefined): boolean {
  if (typeof modelId !== "string" || modelId.length === 0) return false;
  return getModelSpec(modelId)?.adaptiveThinkingOnly === true;
}

export function getMaxEffortWhenThinkingDisabled(
  modelId: string | null | undefined
): "high" | null {
  if (typeof modelId !== "string" || modelId.length === 0) return null;
  return getModelSpec(modelId)?.maxEffortWhenThinkingDisabled ?? null;
}

export function capThinkingBudget(modelId: string, budget: number): number {
  const cap = getModelSpec(modelId)?.thinkingBudgetCap ?? budget;
  return Math.min(budget, cap);
}

export function resolveModelAlias(modelId: string): string {
  for (const [canonical, spec] of Object.entries(MODEL_SPECS)) {
    if (spec.aliases?.includes(modelId)) return canonical;
  }
  return modelId;
}
