/**
 * systemTransforms → CodeBuddy International wiring.
 *
 * The generic DSL (open-sse/services/systemTransforms.ts) is Anthropic-shaped:
 * it rewrites `body.system` (string | text blocks) and ignores `messages`.
 * This executor's body is OpenAI-shaped — the system prompt lives in
 * `messages[role=system].content` (string or `[{type:"text",text}]`) and only
 * optionally in a top-level `system`. Running the generic pipeline on the raw
 * body therefore does NOTHING to the prompt (and invents an empty `system`
 * field), which is exactly the "dead config" gap Antigravity hit.
 *
 * This adapter bridges the same operator setting to the OpenAI envelope: each
 * system prompt is lifted into a synthetic Anthropic-shaped body, handed to the
 * real `applySystemTransformPipeline("codebuddy-intl", …)` entry point, and
 * written back in its original string-vs-blocks shape.
 *
 * Coverage on this provider:
 *   WORKS — replace_text, replace_regex, obfuscate_words,
 *           drop_paragraph_if_contains, drop_paragraph_if_starts_with,
 *           drop_block_if_contains, prepend_system_block, append_system_block.
 *   IGNORED — inject_billing_header (Anthropic-wire-only; skipped rather than
 *           writing an Anthropic header into an OpenAI body), and any op whose
 *           explicit `targets` list names neither `system` nor `messages`
 *           (e.g. ["tools"] or []). Non-system messages and `tools` are never
 *           rewritten.
 *
 * Zero-cost when unconfigured: `hasCodeBuddyIntlSystemTransforms()` is a single
 * map lookup, and `applyCodeBuddyIntlSystemTransforms()` returns the SAME body
 * reference without cloning. When configured it clones only `system` and
 * `messages` — never `tools` — so the caller's input stays untouched.
 */

import { applySystemTransformPipeline, getProviderTransformsConfig } from "./systemTransforms.ts";
import type { ProviderTransformsConfig, TransformOp } from "./systemTransforms.ts";

/** Provider key used by the settings UI / config for this executor. */
export const PROVIDER_CODEBUDDY_INTL = "codebuddy-intl";

const SEPARATOR = "\n\n";

type JsonRecord = Record<string, unknown>;

export interface CodeBuddyIntlTransformResult {
  /** The (possibly new) body. Same reference when nothing is configured. */
  body: JsonRecord;
  /** Op kinds the generic pipeline actually ran, deduped, in pipeline order. */
  appliedOpKinds: string[];
  /** True when at least one system prompt actually changed. */
  changed: boolean;
}

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** True when the operator configured a non-empty, enabled pipeline for this provider. */
export function hasCodeBuddyIntlSystemTransforms(): boolean {
  const config = getProviderTransformsConfig(PROVIDER_CODEBUDDY_INTL);
  return !!config?.enabled && Array.isArray(config.pipeline) && config.pipeline.length > 0;
}

function targetsAllow(op: TransformOp): boolean {
  const raw = (op as { targets?: unknown }).targets;
  if (raw === undefined || raw === null) return true;
  if (!Array.isArray(raw)) return false;
  return raw.includes("system") || raw.includes("messages");
}

/** `inject_billing_header` writes an Anthropic header block — meaningless here. */
function appliesToOpenAIBody(op: TransformOp): boolean {
  if (!op || typeof op !== "object") return false;
  if (op.kind === "inject_billing_header") return false;
  return targetsAllow(op);
}

function contentToBlocks(content: unknown): JsonRecord[] | null {
  if (typeof content === "string") {
    return content.length > 0 ? [{ type: "text", text: content }] : [];
  }
  if (Array.isArray(content)) {
    return content.filter(isRecord).map((block) => ({ ...block }));
  }
  return null;
}

function blocksToContent(blocks: unknown, original: unknown): unknown {
  if (typeof original === "string") {
    return (Array.isArray(blocks) ? blocks : [])
      .filter(isRecord)
      .map((block) => (typeof block.text === "string" ? block.text : ""))
      .filter((text) => text.length > 0)
      .join(SEPARATOR);
  }
  return Array.isArray(blocks) ? blocks : [];
}

interface HolderResult {
  content: unknown;
  changed: boolean;
  appliedOpKinds: string[];
}

/**
 * Run the operator pipeline against one system-prompt holder.
 *
 * The holder keeps its string-vs-blocks shape, and an unchanged holder is
 * returned by reference so the caller can skip writing it back.
 */
function rewriteHolder(content: unknown, config: ProviderTransformsConfig): HolderResult {
  const blocks = contentToBlocks(content);
  if (blocks === null) return { content, changed: false, appliedOpKinds: [] };

  // Synthetic Anthropic-shaped body: the only field the generic DSL walks.
  const scratch: JsonRecord = { system: blocks };
  const result = applySystemTransformPipeline(PROVIDER_CODEBUDDY_INTL, scratch, {
    providers: { [PROVIDER_CODEBUDDY_INTL]: config },
  });
  const next = blocksToContent(scratch.system, content);

  if (typeof content === "string") {
    return next === content
      ? { content, changed: false, appliedOpKinds: result.appliedOpKinds }
      : { content: next, changed: true, appliedOpKinds: result.appliedOpKinds };
  }
  const changed = JSON.stringify(content) !== JSON.stringify(next);
  return {
    content: changed ? next : content,
    changed,
    appliedOpKinds: result.appliedOpKinds,
  };
}

/**
 * Apply the operator-configured pipeline for `codebuddy-intl` to an
 * OpenAI-shaped body. No-op (same reference, no clone) when unconfigured.
 */
export function applyCodeBuddyIntlSystemTransforms(
  body: JsonRecord | null | undefined
): CodeBuddyIntlTransformResult {
  const unchanged = { body: body as JsonRecord, appliedOpKinds: [], changed: false };
  if (!isRecord(body)) return unchanged;

  const providerConfig = getProviderTransformsConfig(PROVIDER_CODEBUDDY_INTL);
  if (
    !providerConfig?.enabled ||
    !Array.isArray(providerConfig.pipeline) ||
    providerConfig.pipeline.length === 0
  ) {
    return unchanged;
  }

  const pipeline = providerConfig.pipeline.filter(appliesToOpenAIBody);
  if (pipeline.length === 0) return unchanged;
  const config: ProviderTransformsConfig = { enabled: true, pipeline };

  // Clone only the fields the pipeline can touch; `tools` is never rewritten.
  const next: JsonRecord = { ...body };
  const appliedOpKinds: string[] = [];
  let changed = false;

  if (body.system !== undefined) {
    const result = rewriteHolder(body.system, config);
    appliedOpKinds.push(...result.appliedOpKinds);
    if (result.changed) {
      next.system = result.content;
      changed = true;
    }
  }

  if (Array.isArray(body.messages)) {
    let messagesChanged = false;
    const messages = body.messages.map((message) => {
      if (!isRecord(message) || message.role !== "system" || message.content === undefined) {
        return message;
      }
      const result = rewriteHolder(message.content, config);
      appliedOpKinds.push(...result.appliedOpKinds);
      if (!result.changed) return message;
      messagesChanged = true;
      return { ...message, content: result.content };
    });
    if (messagesChanged) {
      next.messages = messages;
      changed = true;
    }
  }

  const kinds = [...new Set(appliedOpKinds)];
  return { body: changed ? next : body, appliedOpKinds: kinds, changed };
}
