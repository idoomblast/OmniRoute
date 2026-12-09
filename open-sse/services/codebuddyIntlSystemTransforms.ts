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
 *           writing an Anthropic header into an OpenAI body).
 *
 * Target selection (per ORIGINAL holder, before mapping onto the synthetic
 * `system` field):
 *   - no `targets`              → the op runs on BOTH holders.
 *   - `targets` has "system"    → top-level `system` holder only.
 *   - `targets` has "messages"  → `messages[role=system]` holders only.
 *   - `targets` names neither   → the op is ignored for this body, including an
 *     explicit empty list (e.g. ["tools"], []). Non-system messages and `tools`
 *     are never rewritten by this adapter.
 * Because each holder is rewritten as its own synthetic body, a selected op is
 * re-pointed at `system` for that pass; the operator's declared scope decides
 * *which holder* runs it, never whether the generic pipeline can reach it.
 *
 * Non-text content parts: only `type === "text"` parts are rewritable. Parts of
 * any other type (image_url, tool_use, …) — even ones that carry their own
 * `text` metadata field — are shielded from the pipeline and re-inserted
 * byte-for-byte in their original relative position. This is required because
 * the shared `obfuscate_words` op rewrites any block with a string `text`,
 * regardless of `type`; the base ops already skip non-text blocks. The shared
 * ops themselves are NOT modified: they also serve the Claude/CC paths.
 *
 * Empty text: an explicit empty string is equivalent to `[{type:"text",text:""}]`
 * and is rewritable (e.g. `replace_regex: "^$"`, or a prepend/append block).
 * `content === undefined` is different — such a message is left alone.
 *
 * Inherited quirk (documented, not compensated): the shared paragraph-drop ops
 * re-split every text block on /\n\n+/ and rejoin with "\n\n", so irregular
 * blank-line runs can be normalised even when no paragraph matches (e.g.
 * " \n\n\n  " → " \n\n  "). That lives in ccBridgeTransforms.ts and applies to
 * every provider using the DSL.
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

/**
 * Enumerable symbol used to tag a shielded (non-text) part with its original
 * object. Object spread copies enumerable symbols, so the tag survives the
 * pipeline's internal `{ ...block }` normalisation; JSON never serialises it.
 */
const PART_ORIGIN = Symbol("codebuddy-intl:part-origin");

type JsonRecord = Record<string, unknown>;
/** A synthetic block that carries a shielded (non-text) part in its symbol slot. */
type ShieldedBlock = JsonRecord & { [PART_ORIGIN]: unknown };

export interface CodeBuddyIntlTransformResult {
  /** The (possibly new) body. Same reference when nothing is configured. */
  body: JsonRecord;
  /** Op kinds the generic pipeline actually ran, deduped, in holder order (top-level `system` first, then `messages`). */
  appliedOpKinds: string[];
  /** True when at least one system prompt actually changed. */
  changed: boolean;
}

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** True when the operator configured a non-empty, enabled pipeline for this provider. */
export function hasCodeBuddyIntlSystemTransforms(
  resolved: CodeBuddyIntlTransformsSnapshot = snapshotCodeBuddyIntlTransforms()
): boolean {
  const config = resolved.config;
  return !!config?.enabled && Array.isArray(config.pipeline) && config.pipeline.length > 0;
}

/**
 * The provider's operator pipeline as it was at one instant. `execute()` takes
 * one snapshot per request and hands it to every attempt, so a Settings edit
 * that lands between the first request and the sensitive-content retry cannot
 * change the system prompts of the retry.
 */
export interface CodeBuddyIntlTransformsSnapshot {
  config: ProviderTransformsConfig | undefined;
}

// Shared by every request while no pipeline is configured, so the hot path allocates nothing.
// It stays pinned for the request's lifetime: a Settings save cannot activate transforms on
// that request's retry.
const ABSENT_SNAPSHOT: CodeBuddyIntlTransformsSnapshot = Object.freeze({ config: undefined });

export function snapshotCodeBuddyIntlTransforms(): CodeBuddyIntlTransformsSnapshot {
  const config = getProviderTransformsConfig(PROVIDER_CODEBUDDY_INTL);
  return config ? { config } : ABSENT_SNAPSHOT;
}

/** Which original system-prompt holder an op is being selected for. */
type Holder = "system" | "messages";

/**
 * Resolve one operator pipeline into the ops that address `holder`.
 *
 * `inject_billing_header` writes an Anthropic header block — meaningless here,
 * so it is dropped for every holder. Selected ops are re-pointed at `system`
 * because each holder is rewritten through its own synthetic Anthropic body.
 */
function selectOpsForHolder(pipeline: TransformOp[], holder: Holder): TransformOp[] {
  const selected: TransformOp[] = [];
  for (const op of pipeline) {
    if (!isRecord(op) || op.kind === "inject_billing_header") continue;
    const raw = (op as { targets?: unknown }).targets;
    let applies: boolean;
    if (raw === undefined || raw === null) applies = true;
    else if (!Array.isArray(raw)) applies = false;
    else applies = raw.includes(holder);
    if (!applies) continue;
    selected.push({ ...(op as JsonRecord), targets: ["system"] } as unknown as TransformOp);
  }
  return selected;
}

/**
 * Convert a holder's content into synthetic Anthropic blocks.
 *
 * Text parts are cloned (the pipeline may rewrite them). Every other part —
 * including a non-record entry — is replaced by an opaque, symbol-tagged
 * stand-in that no op can rewrite; `blocksToContent` restores the original.
 * Returns null when the holder is not a shape this adapter can rewrite.
 */
function contentToBlocks(content: unknown): JsonRecord[] | null {
  if (typeof content === "string") {
    // "" is a real, rewritable holder (see the empty-text contract above).
    return [{ type: "text", text: content }];
  }
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (!isRecord(part) || part.type !== "text" || typeof part.text !== "string") {
        return shieldPart(part);
      }
      return { ...part };
    });
  }
  return null;
}

/** Opaque stand-in for a non-text part: no string `text`, tagged with its origin. */
function shieldPart(part: unknown): JsonRecord {
  if (!isRecord(part)) return { [PART_ORIGIN]: part } as ShieldedBlock;
  const shielded: JsonRecord = { ...part };
  // `obfuscate_words` rewrites any block with a string `text` regardless of
  // `type`; removing it keeps this part out of every shared op's reach. A
  // non-string `text` (malformed payload) is left alone — no op touches it.
  if (typeof shielded.text === "string") delete shielded.text;
  (shielded as ShieldedBlock)[PART_ORIGIN] = part;
  return shielded;
}

/**
 * Write synthetic blocks back in the holder's original string-vs-blocks shape.
 *
 * String holders join their text blocks with the DSL's paragraph separator,
 * skipping empty ones so an originally-empty prompt never gains a leading or
 * trailing "\n\n". Array holders keep every shielded part at its original
 * position and emit the (possibly rewritten) text blocks around them.
 */
function blocksToContent(blocks: unknown, original: unknown): unknown {
  const list = Array.isArray(blocks) ? blocks.filter(isRecord) : [];
  if (typeof original === "string") {
    return list
      .map((block) => (typeof block.text === "string" ? block.text : ""))
      .filter((text) => text.length > 0)
      .join(SEPARATOR);
  }
  const out: unknown[] = [];
  for (const block of list) {
    if (Object.prototype.hasOwnProperty.call(block, PART_ORIGIN)) {
      out.push((block as ShieldedBlock)[PART_ORIGIN]);
    } else if (typeof block.text === "string") {
      out.push(block);
    }
  }
  return out;
}

interface HolderResult {
  content: unknown;
  changed: boolean;
  appliedOpKinds: string[];
}

/**
 * Run one holder's selected pipeline against its synthetic body.
 *
 * The holder keeps its string-vs-blocks shape, and an unchanged holder is
 * returned by reference so the caller can skip writing it back.
 */
function rewriteHolder(
  content: unknown,
  pipeline: TransformOp[],
  providerConfig: ProviderTransformsConfig
): HolderResult {
  if (pipeline.length === 0) return { content, changed: false, appliedOpKinds: [] };
  const blocks = contentToBlocks(content);
  if (blocks === null) return { content, changed: false, appliedOpKinds: [] };

  // Synthetic Anthropic-shaped body: the only field the generic DSL walks.
  const scratch: JsonRecord = { system: blocks };
  const result = applySystemTransformPipeline(PROVIDER_CODEBUDDY_INTL, scratch, {
    providers: { [PROVIDER_CODEBUDDY_INTL]: { ...providerConfig, pipeline } },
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
 *
 * Ops are selected separately for each original holder (see the targets
 * contract in the module header), so an op scoped to one holder can never
 * rewrite the other one.
 */
export function applyCodeBuddyIntlSystemTransforms(
  body: JsonRecord | null | undefined,
  resolved: CodeBuddyIntlTransformsSnapshot = snapshotCodeBuddyIntlTransforms()
): CodeBuddyIntlTransformResult {
  const unchanged = { body: body as JsonRecord, appliedOpKinds: [], changed: false };
  if (!isRecord(body)) return unchanged;

  const providerConfig = resolved.config;
  if (
    !providerConfig?.enabled ||
    !Array.isArray(providerConfig.pipeline) ||
    providerConfig.pipeline.length === 0
  ) {
    return unchanged;
  }

  const systemPipeline = selectOpsForHolder(providerConfig.pipeline, "system");
  const messagesPipeline = selectOpsForHolder(providerConfig.pipeline, "messages");
  if (systemPipeline.length === 0 && messagesPipeline.length === 0) return unchanged;

  // Clone only the fields the pipeline can touch; `tools` is never rewritten.
  const next: JsonRecord = { ...body };
  const appliedOpKinds: string[] = [];
  let changed = false;

  if (body.system !== undefined) {
    const result = rewriteHolder(body.system, systemPipeline, providerConfig);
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
      const result = rewriteHolder(message.content, messagesPipeline, providerConfig);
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
