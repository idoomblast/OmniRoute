/**
 * Antigravity system-transforms bridge.
 *
 * The generic `systemTransforms` DSL (open-sse/services/systemTransforms.ts) is
 * wired for the native `claude` OAuth path (executors/base.ts) and the
 * `anthropic-compatible-cc-*` bridge (services/claudeCodeCompatible.ts) only.
 * Antigravity request bodies are already translated to the Gemini/Cloud Code
 * shape (`request.systemInstruction`, `request.contents`) by the time the
 * executor runs, so the base pipeline — which operates on Anthropic-shaped
 * `body.system` blocks — never reaches them.
 *
 * This module applies the same operator-configured, per-provider pipeline to
 * the Gemini-shaped envelope text. It is deliberately narrow:
 *   - text-only ops: `replace_text`, `replace_regex`, `obfuscate_words`
 *   - block-insert ops: `prepend_system_block`, `append_system_block`, which
 *     insert one new text part before/after `systemInstruction.parts`
 *   - default target is the system instruction (where third-party-agent
 *     fingerprints live); `messages` must be opted into via `op.targets`
 *   - function-call/response/inline-data parts are never rewritten, so tool
 *     payloads survive byte-for-byte
 *   - clone-on-write: the caller's shared text objects are never mutated, so
 *     executor retries and internal model fallback re-derive the same payload
 *     instead of compounding the transform
 *
 * Ops run in pipeline order and each one sees the previous op's output. A
 * block-insert op must therefore be listed AFTER any `replace_text` /
 * `replace_regex` whose match appears in its own text — otherwise the inserted
 * block is itself rewritten (or eaten) by the later op.
 *
 * Why this exists: Google slow-walks Antigravity requests whose system prompt
 * carries a literal third-party product name (e.g. "Hermes"), surfacing as a
 * 60-70s stall or a relayed 429. Verified A/B: identical 135KB payload,
 * `Hermes` -> 67-72s, `H3rm3s` -> 7-11s. Only real character substitution
 * defeats it — ZWJ obfuscation (`obfuscate_words`) is stripped upstream and
 * does NOT help, so `replace_text`/`replace_regex` is the recommended op.
 */

import { getSystemTransformsConfig } from "./systemTransforms.ts";
import type { ProviderTransformsConfig, TransformOp } from "./systemTransforms.ts";
import type { AppendSystemBlockOp, PrependSystemBlockOp } from "./ccBridgeTransforms.ts";

/** Provider key used by the settings UI / config for this executor. */
export const PROVIDER_ANTIGRAVITY = "antigravity";

type TextHolder = { text?: unknown; [key: string]: unknown };

interface TargetSelection {
  system: boolean;
  contents: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function resolveConfig(providerId: string): ProviderTransformsConfig | undefined {
  const config = getSystemTransformsConfig();
  if (!config || !config.providers) return undefined;
  return config.providers[providerId];
}

/**
 * Explicit `targets` are honoured verbatim, including an explicitly empty list
 * (which selects nothing). Only a missing/non-array value falls back to the
 * Antigravity default of system-only: rewriting conversation text is
 * destructive and was never the intent of this bridge.
 */
function resolveTargets(op: TransformOp): TargetSelection {
  const raw = (op as { targets?: unknown }).targets;
  if (raw === undefined || raw === null) {
    return { system: true, contents: false };
  }
  if (!Array.isArray(raw)) {
    // Malformed config: select nothing rather than guessing a scope.
    return { system: false, contents: false };
  }
  return { system: raw.includes("system"), contents: raw.includes("messages") };
}

/**
 * Clone-on-write over a parts array. Untouched (or non-text) parts keep their
 * original identity, and the input array is never mutated.
 */
function rewriteTextParts(
  parts: unknown[],
  transform: (text: string) => string
): { parts: unknown[]; changed: boolean } {
  let changed = false;
  const next = parts.map((part) => {
    const holder = asRecord(part) as TextHolder | null;
    if (!holder || typeof holder.text !== "string") return part;
    const text = transform(holder.text);
    if (text === holder.text) return part;
    changed = true;
    return { ...holder, text };
  });
  return { parts: changed ? next : parts, changed };
}

/**
 * Apply `transform` to the selected text holders. Returns true when at least one
 * text part changed. Assignments only happen on change, so an unconfigured or
 * no-match request stays byte- and reference-identical.
 */
function applyToRequest(
  request: Record<string, unknown>,
  selection: TargetSelection,
  transform: (text: string) => string
): boolean {
  let changed = false;

  if (selection.system) {
    const systemInstruction = asRecord(request.systemInstruction);
    const parts = systemInstruction?.parts;
    if (systemInstruction && Array.isArray(parts)) {
      const result = rewriteTextParts(parts, transform);
      if (result.changed) {
        request.systemInstruction = { ...systemInstruction, parts: result.parts };
        changed = true;
      }
    }
  }

  if (selection.contents && Array.isArray(request.contents)) {
    let contentsChanged = false;
    const nextContents = (request.contents as unknown[]).map((content) => {
      const holder = asRecord(content);
      if (!holder || !Array.isArray(holder.parts)) return content;
      const result = rewriteTextParts(holder.parts, transform);
      if (!result.changed) return content;
      contentsChanged = true;
      return { ...holder, parts: result.parts };
    });
    if (contentsChanged) {
      request.contents = nextContents;
      changed = true;
    }
  }

  return changed;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Elements of the configured pipeline that rewrite plain text. Block-insert and
 * structural ops are excluded: they address a `parts` array, not a string.
 */
function collectTextTransforms(pipeline: unknown[]): Array<(text: string) => string> {
  const transforms: Array<(text: string) => string> = [];
  for (const raw of pipeline) {
    if (!raw || typeof raw !== "object") continue;
    const op = raw as TransformOp;
    const transform = buildTextTransform(op);
    if (!transform) continue;
    // Only system-targeted ops can reach a block inserted into
    // `systemInstruction`; a messages-only op must not influence recognition.
    if (!resolveTargets(op).system) continue;
    transforms.push(transform);
  }
  return transforms;
}

/**
 * Every shape a string can take as it travels through the pipeline.
 *
 * Recognition cannot rely on the literal inserted text alone. Ops are applied
 * sequentially over the whole `parts` array, so a block inserted on one pass is
 * rewritten by any `replace_text` that runs after it, and gets rewritten again
 * by the earlier ops on every later pass. After the first pass the block holds
 * the pipeline's fixed-point form of the text, not the text itself, so matching
 * only the literal would insert a second copy. Enumerating the intermediate
 * forms keeps a replay convergent.
 */
function projectTextVariants(
  seed: string,
  transforms: Array<(text: string) => string>,
  passes = 4
): string[] {
  const seen = new Set<string>([seed]);
  let current = seed;
  for (let pass = 0; pass < passes; pass += 1) {
    let next = current;
    for (const transform of transforms) next = transform(next);
    if (next === current) break;
    seen.add(next);
    current = next;
  }
  return [...seen];
}

/**
 * Insert one text part at the head or tail of `systemInstruction.parts`.
 *
 * Idempotency matters here because the same pipeline runs again on every
 * executor retry and again on an internal model fallback: without a guard the
 * hint would be prepended/appended once per attempt and the payload would grow
 * unbounded across a retry chain.
 *
 * Semantics are parity with the Anthropic-shaped pipeline
 * (`ccBridgeTransforms.ts`), including its intentional asymmetry:
 *
 * | `idempotencyKey` | prepend                       | append                    |
 * | ---------------- | ----------------------------- | ------------------------- |
 * | non-empty string | `startsWith(key)`             | `startsWith(key)`         |
 * | empty string     | `startsWith("")` => suppressed | falls back to exact match |
 * | absent           | `startsWith(text)`            | exact match               |
 *
 * The empty-string row is inherited from the reference implementation, not
 * chosen here: `applyPrependSystemBlock` uses `??` (empty string is a value, so
 * every block matches) while `applyAppendSystemBlock` uses `?` (empty string is
 * falsy, so it degrades to equality). Reproducing it keeps a pipeline that is
 * moved between providers behaving identically.
 *
 * A supplied `idempotencyKey` that is not a string is malformed config, and
 * malformed config must skip its own op rather than silently running without a
 * guard. Returns true when a part was actually inserted.
 */
function insertSystemBlock(
  request: Record<string, unknown>,
  text: unknown,
  idempotencyKey: unknown,
  position: "prepend" | "append",
  transforms: Array<(text: string) => string>
): boolean {
  if (typeof text !== "string" || text.length === 0) return false;
  // A present but non-string key is malformed; skipping the op is the only
  // option that neither invents a guard nor inserts unguarded.
  if (idempotencyKey !== undefined && typeof idempotencyKey !== "string") return false;

  const systemInstruction = asRecord(request.systemInstruction);
  // No system prompt in the envelope => nothing to insert into. Fabricating a
  // `systemInstruction` here would change the request shape for a request that
  // legitimately had none, so this stays a no-op.
  if (!systemInstruction) return false;
  // `asRecord` accepts any object, arrays included. An array-valued
  // `systemInstruction` is not a Gemini envelope, and spreading it into an
  // object would silently convert the field's type — leave it alone.
  if (Array.isArray(systemInstruction)) return false;

  // A `parts` field that exists but is not an array is malformed config/data;
  // leave it alone rather than replacing it.
  const existing = systemInstruction.parts;
  if (existing !== undefined && !Array.isArray(existing)) return false;
  const parts: unknown[] = Array.isArray(existing) ? existing : [];

  const keyed = typeof idempotencyKey === "string";
  // Prepend treats an empty key as a real prefix (`??`), append as absent (`?`).
  const useKey = keyed && (position === "prepend" || idempotencyKey.length > 0);
  const markers = useKey
    ? projectTextVariants(idempotencyKey as string, transforms)
    : projectTextVariants(text, transforms);
  // Prepend's fallback is a prefix test; append's is exact equality.
  const usePrefix = useKey || position === "prepend";

  const alreadyPresent = parts.some((part) => {
    const holder = asRecord(part) as TextHolder | null;
    const partText = holder?.text;
    if (typeof partText !== "string") return false;
    return usePrefix
      ? markers.some((marker) => partText.startsWith(marker))
      : markers.includes(partText);
  });
  if (alreadyPresent) return false;

  const block = { text };
  const next = position === "prepend" ? [block, ...parts] : [...parts, block];
  request.systemInstruction = { ...systemInstruction, parts: next };
  return true;
}

const ZWJ = "\u200d";

/** Mirrors the base DSL's ZWJ insertion (kept for config parity; ineffective upstream). */
function obfuscateWord(word: string): string {
  if (word.length <= 1) return word;
  return word[0] + ZWJ + word.slice(1);
}

/**
 * Replacement strings are interpolated, not just compared: a non-string value
 * (e.g. an object whose `toString` is null) throws from `String.prototype.replace`
 * and would abort the whole request.
 *
 * `replacement` is a required field in the settings schema, so a missing value is
 * malformed config — skip the op, never treat it as deletion. Only an explicit
 * empty string deletes text.
 */
function readReplacement(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function buildTextTransform(op: TransformOp): ((text: string) => string) | null {
  switch (op.kind) {
    case "replace_text": {
      const match = op.match;
      if (typeof match !== "string" || match.length === 0) return null;
      const replacement = readReplacement(op.replacement);
      if (replacement === null) return null;
      const all = op.allOccurrences === true;
      return (text) =>
        all ? text.split(match).join(replacement) : text.replace(match, replacement);
    }
    case "replace_regex": {
      const pattern = op.pattern;
      if (typeof pattern !== "string" || pattern.length === 0) return null;
      const flags = op.flags === undefined ? "u" : op.flags;
      if (typeof flags !== "string") return null;
      const replacement = readReplacement(op.replacement);
      if (replacement === null) return null;
      // Parity with the generic DSL (ccBridgeTransforms.ts applyReplaceRegex):
      // supplied flags are used verbatim and `u` is the default. Never inject
      // `g` — that would turn a first-occurrence rule into a global rewrite.
      let regex: RegExp;
      try {
        regex = new RegExp(pattern, flags);
      } catch {
        return null;
      }
      return (text) => text.replace(regex, replacement);
    }
    case "obfuscate_words": {
      if (!Array.isArray(op.words)) return null;
      const words = op.words.filter(
        (word): word is string => typeof word === "string" && word.length > 0
      );
      if (words.length === 0) return null;
      const regexes = words.map((word) => new RegExp(escapeRegex(word), "gi"));
      return (text) => regexes.reduce((acc, re) => acc.replace(re, obfuscateWord), text);
    }
    default:
      // Structural ops (paragraph drops, billing injection, …) are meaningless
      // on the Gemini envelope; ignore rather than corrupt the payload.
      return null;
  }
}

export interface AntigravitySystemTransformResult {
  /** Op kinds that actually changed at least one text part. */
  appliedOpKinds: string[];
  /** True when an op explicitly targeted conversation contents. */
  targetedMessages: boolean;
}

/**
 * Apply the operator-configured pipeline for `providerId` (default
 * `antigravity`) to a Gemini/Cloud Code request. Returns what changed. The
 * caller's input objects are never mutated — only the `request` passed in, and
 * only where a text part actually changed. No-op when the provider entry is
 * missing or disabled.
 */
export function applyAntigravitySystemTransforms(
  request: Record<string, unknown> | null | undefined,
  providerId: string = PROVIDER_ANTIGRAVITY
): AntigravitySystemTransformResult {
  const result: AntigravitySystemTransformResult = { appliedOpKinds: [], targetedMessages: false };
  if (!request || typeof request !== "object") return result;

  const providerConfig = resolveConfig(providerId);
  if (!providerConfig || !providerConfig.enabled) return result;
  if (!Array.isArray(providerConfig.pipeline)) return result;

  // Hoisted: every block-insert op needs the same set, and rebuilding it per op
  // would be quadratic in pipeline length.
  const textTransforms = collectTextTransforms(providerConfig.pipeline);

  for (const op of providerConfig.pipeline) {
    if (!op || typeof op !== "object") continue;

    // Block-insert ops do not transform text, they add one. Handled before
    // buildTextTransform() so they are not mistaken for the structural no-ops
    // that still fall through to `default: return null` (paragraph drops,
    // billing injection).
    if (op.kind === "prepend_system_block" || op.kind === "append_system_block") {
      const blockOp = op as PrependSystemBlockOp | AppendSystemBlockOp;
      try {
        const inserted = insertSystemBlock(
          request,
          blockOp.text,
          blockOp.idempotencyKey,
          op.kind === "prepend_system_block" ? "prepend" : "append",
          textTransforms
        );
        if (inserted) result.appliedOpKinds.push(op.kind);
      } catch {
        continue;
      }
      continue;
    }

    const transform = buildTextTransform(op);
    if (!transform) continue;
    const selection = resolveTargets(op);
    if (selection.contents) result.targetedMessages = true;
    if (!selection.system && !selection.contents) continue;
    // Config can arrive through the runtime setter, not only the validated
    // settings API. A single bad op must never abort the request.
    try {
      if (applyToRequest(request, selection, transform)) result.appliedOpKinds.push(op.kind);
    } catch {
      continue;
    }
  }

  return result;
}
