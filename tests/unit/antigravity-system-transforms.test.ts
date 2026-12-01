/**
 * systemTransforms → Antigravity wiring (regression).
 *
 * Covers the gap that made `providers.antigravity` dead config: the base DSL
 * only runs on Anthropic-shaped `body.system`, while Antigravity ships a
 * Gemini-shaped `request.systemInstruction`. These tests pin the bridge in
 * open-sse/services/antigravitySystemTransforms.ts, including the executor
 * retry boundary (clone-on-write) and the real settings-schema boundary.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  applyAntigravitySystemTransforms,
  PROVIDER_ANTIGRAVITY,
} from "../../open-sse/services/antigravitySystemTransforms.ts";
import { applyCcBridgeTransformPipeline } from "../../open-sse/services/ccBridgeTransforms.ts";
import { AntigravityExecutor } from "../../open-sse/executors/antigravity.ts";
import {
  resetSystemTransformsConfig,
  setSystemTransformsConfig,
} from "../../open-sse/services/systemTransforms.ts";
import { updateSettingsSchema } from "../../src/shared/validation/settingsSchemas.ts";

type TextPart = Record<string, unknown> & { text?: string };

type GeminiRequest = {
  contents: Array<{ role?: string; parts: TextPart[] }>;
  systemInstruction: { role?: string; parts: TextPart[] };
  tools?: Array<Record<string, unknown>>;
};

function geminiRequest(systemText: string, userText = "hello"): GeminiRequest {
  return {
    contents: [{ role: "user", parts: [{ text: userText }] }],
    systemInstruction: { role: "system", parts: [{ text: systemText }] },
  };
}

function enableAntigravity(pipeline: unknown[]) {
  setSystemTransformsConfig({
    providers: {
      [PROVIDER_ANTIGRAVITY]: { enabled: true, pipeline },
    },
  });
}

function systemTextOf(request: Record<string, unknown>): string | undefined {
  const system = request.systemInstruction as { parts?: TextPart[] } | undefined;
  return system?.parts?.[0]?.text;
}

/** Mirrors the executor: each attempt derives a fresh body from the caller's input. */
function transformAttempt(input: GeminiRequest): string | undefined {
  const attempt = { ...input } as Record<string, unknown>;
  applyAntigravitySystemTransforms(attempt);
  return systemTextOf(attempt);
}

test.afterEach(() => resetSystemTransformsConfig());

test("replace_text rewrites the system instruction (Hermes → H3rm3s)", () => {
  enableAntigravity([
    { kind: "replace_text", match: "Hermes", replacement: "H3rm3s", allOccurrences: true },
  ]);
  const req = geminiRequest("You are Hermes Agent, an AI assistant. Hermes again.");

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, ["replace_text"]);
  assert.equal(
    req.systemInstruction.parts[0].text,
    "You are H3rm3s Agent, an AI assistant. H3rm3s again."
  );
});

test("contents are left untouched unless targets opts into messages", () => {
  enableAntigravity([
    { kind: "replace_text", match: "Hermes", replacement: "H3rm3s", allOccurrences: true },
  ]);
  const req = geminiRequest("You are Hermes Agent", "please inspect Hermes source");
  const originalContents = req.contents;

  applyAntigravitySystemTransforms(req);
  assert.match(req.systemInstruction.parts[0].text as string, /H3rm3s/);
  assert.match(req.contents[0].parts[0].text as string, /Hermes source/);
  assert.equal(req.contents, originalContents, "untargeted contents array must keep identity");

  const withMessages = geminiRequest("You are Hermes Agent", "please inspect Hermes source");
  enableAntigravity([
    {
      kind: "replace_text",
      match: "Hermes",
      replacement: "H3rm3s",
      allOccurrences: true,
      targets: ["system", "messages"],
    },
  ]);
  const result = applyAntigravitySystemTransforms(withMessages);
  assert.equal(result.targetedMessages, true);
  assert.match(withMessages.contents[0].parts[0].text as string, /H3rm3s source/);
});

test("explicit targets exclude the system instruction", () => {
  enableAntigravity([{ kind: "obfuscate_words", words: ["Hermes"], targets: ["messages"] }]);
  const req = geminiRequest("You are Hermes Agent", "please inspect Hermes source");
  const systemBefore = req.systemInstruction.parts[0].text;

  applyAntigravitySystemTransforms(req);

  assert.equal(req.systemInstruction.parts[0].text, systemBefore);
  assert.notEqual(req.contents[0].parts[0].text, "please inspect Hermes source");
});

test("tools are never rewritten, even when messages are targeted", () => {
  enableAntigravity([
    {
      kind: "replace_text",
      match: "Hermes",
      replacement: "H3rm3s",
      allOccurrences: true,
      targets: ["system", "messages", "tools"],
    },
  ]);
  const req = geminiRequest("You are Hermes Agent", "Hermes source");
  req.tools = [
    {
      functionDeclarations: [
        { name: "run_hermes", description: "Runs the Hermes helper", parameters: {} },
      ],
    },
  ];
  const toolsBefore = JSON.stringify(req.tools);

  applyAntigravitySystemTransforms(req);

  assert.equal(JSON.stringify(req.tools), toolsBefore);
  assert.match(req.systemInstruction.parts[0].text as string, /H3rm3s/);
  assert.match(req.contents[0].parts[0].text as string, /H3rm3s/);
});

test("non-text parts inside targeted contents survive untouched", () => {
  enableAntigravity([
    {
      kind: "replace_text",
      match: "Hermes",
      replacement: "H3rm3s",
      allOccurrences: true,
      targets: ["system", "messages"],
    },
  ]);
  const req = geminiRequest("You are Hermes Agent", "call the tool");
  req.contents.push({
    role: "model",
    parts: [
      { functionCall: { name: "run_hermes", args: { q: "Hermes" } } },
      { functionResponse: { name: "run_hermes", response: { result: "Hermes ok" } } },
      { inlineData: { mimeType: "text/plain", data: "Hermes" } },
    ],
  });

  applyAntigravitySystemTransforms(req);

  const parts = req.contents[1].parts;
  assert.deepEqual(parts[0], { functionCall: { name: "run_hermes", args: { q: "Hermes" } } });
  assert.deepEqual(parts[1], {
    functionResponse: { name: "run_hermes", response: { result: "Hermes ok" } },
  });
  assert.deepEqual(parts[2], { inlineData: { mimeType: "text/plain", data: "Hermes" } });
});

test("replace_regex honours supplied flags instead of forcing global", () => {
  enableAntigravity([{ kind: "replace_regex", pattern: "Hermes", flags: "i", replacement: "X" }]);
  const req = geminiRequest("Hermes hermes");
  applyAntigravitySystemTransforms(req);
  assert.equal(req.systemInstruction.parts[0].text, "X hermes");

  const withGlobal = geminiRequest("Hermes hermes");
  enableAntigravity([{ kind: "replace_regex", pattern: "hermes", flags: "gi", replacement: "X" }]);
  applyAntigravitySystemTransforms(withGlobal);
  assert.equal(withGlobal.systemInstruction.parts[0].text, "X X");

  const withoutFlags = geminiRequest("Hermes Hermes");
  enableAntigravity([{ kind: "replace_regex", pattern: "Hermes", replacement: "X" }]);
  applyAntigravitySystemTransforms(withoutFlags);
  assert.equal(withoutFlags.systemInstruction.parts[0].text, "X Hermes");
});

test("repeated attempts do not compound the transform (retry boundary)", () => {
  enableAntigravity([{ kind: "replace_text", match: "Hermes", replacement: "HermesX" }]);
  const input = geminiRequest("Hermes agent");
  const originalPart = input.systemInstruction.parts[0];
  const originalContents = input.contents;

  const first = transformAttempt(input);
  const second = transformAttempt(input);
  const third = transformAttempt(input);

  assert.equal(first, "HermesX agent");
  assert.equal(second, "HermesX agent");
  assert.equal(third, "HermesX agent");
  assert.equal(input.systemInstruction.parts[0], originalPart, "caller part must not be replaced");
  assert.equal(input.systemInstruction.parts[0].text, "Hermes agent");
  assert.equal(input.contents, originalContents);
  assert.equal(input.contents[0].parts[0].text, "hello");
});

test("disabled provider entry is a strict no-op", () => {
  setSystemTransformsConfig({
    providers: {
      [PROVIDER_ANTIGRAVITY]: {
        enabled: false,
        pipeline: [{ kind: "replace_text", match: "Hermes", replacement: "H3rm3s" }],
      },
    },
  });
  const req = geminiRequest("You are Hermes Agent");
  const systemInstruction = req.systemInstruction;
  const before = JSON.stringify(req);

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.equal(JSON.stringify(req), before);
  assert.equal(req.systemInstruction, systemInstruction);
});

test("missing provider entry is a strict no-op", () => {
  resetSystemTransformsConfig();
  const req = geminiRequest("You are Hermes Agent");
  const before = JSON.stringify(req);

  applyAntigravitySystemTransforms(req);

  assert.equal(JSON.stringify(req), before);
});

test("structural ops that cannot address the Gemini envelope are still ignored", () => {
  enableAntigravity([
    { kind: "drop_paragraph_if_contains", needles: ["Hermes"] },
    { kind: "drop_paragraph_if_starts_with", prefixes: ["You are Hermes Agent"] },
    { kind: "drop_block_if_contains", needles: ["Hermes"] },
  ]);
  const req = geminiRequest("You are Hermes Agent");
  const before = JSON.stringify(req);

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.equal(JSON.stringify(req), before);
});

test("append_system_block adds one trailing part and leaves the original intact", () => {
  enableAntigravity([{ kind: "append_system_block", text: "appended hint" }]);
  const req = geminiRequest("You are Hermes Agent");

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, ["append_system_block"]);
  assert.equal(req.systemInstruction.parts.length, 2);
  assert.equal(req.systemInstruction.parts[0].text, "You are Hermes Agent");
  assert.equal(req.systemInstruction.parts[1].text, "appended hint");
});

test("prepend_system_block adds one leading part", () => {
  enableAntigravity([{ kind: "prepend_system_block", text: "prepended hint" }]);
  const req = geminiRequest("You are Hermes Agent");

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, ["prepend_system_block"]);
  assert.equal(req.systemInstruction.parts.length, 2);
  assert.equal(req.systemInstruction.parts[0].text, "prepended hint");
  assert.equal(req.systemInstruction.parts[1].text, "You are Hermes Agent");
});

test("append after replace survives verbatim; append before replace gets rewritten", () => {
  // The SAME block text in both orders: otherwise an implementation that always
  // hoisted insertion ahead of the replacement would still satisfy both halves
  // and the assertion could not detect the reordering it claims to pin.
  const hint = "note: hermes here";
  const replaceOps = [
    { kind: "replace_text", match: "hermes", replacement: "h3rm3s", allOccurrences: true },
    { kind: "replace_text", match: "Hermes", replacement: "H3rm3s", allOccurrences: true },
  ];

  // Ordered after the replacements: the hint is inserted last, so it is never
  // read back through a later op and keeps its literal text.
  enableAntigravity([...replaceOps, { kind: "append_system_block", text: hint }]);
  const afterReq = geminiRequest("You are Hermes Agent");
  applyAntigravitySystemTransforms(afterReq);
  assert.equal(afterReq.systemInstruction.parts[1].text, hint);

  // Ordered before them: the inserted block is pipeline input for the ops that
  // follow, so its own "hermes" is rewritten in place.
  enableAntigravity([{ kind: "append_system_block", text: hint }, ...replaceOps]);
  const beforeReq = geminiRequest("You are Hermes Agent");
  applyAntigravitySystemTransforms(beforeReq);
  assert.equal(beforeReq.systemInstruction.parts[1].text, "note: h3rm3s here");
});

test("replay recognition matches ccBridge: literal text only, no projection", () => {
  // Recognition compares what is on the wire at this pipeline position. It does
  // NOT try to recognise a shape an earlier pass inserted and a later
  // replace_text has since rewritten: predicting that means guessing which
  // rewrites already ran, and a wrong guess suppresses a legitimate insert on a
  // fresh request (the `omega` case below). The reference bridge has the same
  // property, so the two agree by construction.
  //
  // Replay is a non-issue on the request path: transformRequest() rebuilds the
  // envelope from the caller body on every attempt, and the credits retry
  // reuses the already-transformed body without re-running the pipeline.

  // The reviewer's counterexample: a fresh request holding only `omega`, with
  // append("alpha") followed by alpha -> omega, MUST insert. A projected
  // implementation saw the future spelling and wrongly suppressed it.
  enableAntigravity([
    { kind: "append_system_block", text: "alpha" },
    { kind: "replace_text", match: "alpha", replacement: "omega", allOccurrences: true },
  ]);

  for (let pass = 0; pass < 3; pass += 1) {
    const attempt = geminiRequest("omega");
    const res = applyAntigravitySystemTransforms(attempt);
    assert.deepEqual(res.appliedOpKinds, ["append_system_block", "replace_text"], `pass ${pass}`);
    assert.equal(attempt.systemInstruction.parts.length, 2);
    // Inserted first, then rewritten by the op that follows it.
    assert.equal(attempt.systemInstruction.parts[1].text, "omega");
  }
});

test("a rewrite that precedes an insert never touches the inserted block", () => {
  // A projected implementation ran every configured rewrite against generated
  // recognition strings on the request path. The sentinel matches the rule
  // EXACTLY, so speculative evaluation would visibly corrupt it.
  enableAntigravity([
    { kind: "replace_regex", pattern: "SENTINEL", replacement: "PWNED", flags: "gu" },
    { kind: "append_system_block", text: "SENTINEL hint" },
  ]);
  const req = geminiRequest("You are Hermes Agent");
  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, ["append_system_block"]);
  // The rule ran before the insert, so the inserted text must be verbatim.
  assert.equal(req.systemInstruction.parts.at(-1)?.text, "SENTINEL hint");
});

test("a non-string idempotencyKey skips its own op but not later ops", () => {
  // Malformed config must skip the offending op rather than run it unguarded.
  enableAntigravity([
    { kind: "append_system_block", text: "malformed key hint", idempotencyKey: 42 },
    { kind: "append_system_block", text: "valid later op" },
  ]);
  const req = geminiRequest("You are Hermes Agent");

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, ["append_system_block"]);
  assert.equal(req.systemInstruction.parts.length, 2);
  assert.equal(req.systemInstruction.parts[1].text, "valid later op");
});

test("an own idempotencyKey: undefined is treated as supplied, not absent", () => {
  // `in` checks property presence. The settings parser can hand a runtime caller
  // an own `idempotencyKey: undefined`; JSON transport would drop it, but for an
  // in-process caller it is still a supplied field and must not silently insert
  // unguarded.
  enableAntigravity([{ kind: "append_system_block", text: "hint", idempotencyKey: undefined }]);
  const req = geminiRequest("You are Hermes Agent");

  assert.deepEqual(applyAntigravitySystemTransforms(req).appliedOpKinds, []);
  assert.equal(req.systemInstruction.parts.length, 1);
});

test("an own parts: undefined is left alone for both insert kinds", () => {
  // `parts` presence is checked on the property, not the value. An own
  // `parts: undefined` is a present non-array and must not be overwritten.
  // JSON transport would drop the field, so this only matters for in-process
  // callers — which is exactly where the executor lives.
  for (const kind of ["prepend_system_block", "append_system_block"] as const) {
    enableAntigravity([{ kind, text: "marker" }]);
    const req: Record<string, unknown> = {
      systemInstruction: { role: "system", parts: undefined },
    };

    const result = applyAntigravitySystemTransforms(req);

    assert.deepEqual(result.appliedOpKinds, [], `${kind}: must not insert`);
    const sys = req.systemInstruction as Record<string, unknown>;
    assert.ok("parts" in sys, `${kind}: property must survive`);
    assert.equal(sys.parts, undefined, `${kind}: value must not be replaced`);
  }

  // Omitted parts is a different case and MUST still insert.
  enableAntigravity([{ kind: "append_system_block", text: "marker" }]);
  const omitted: Record<string, unknown> = { systemInstruction: { role: "system" } };
  const res = applyAntigravitySystemTransforms(omitted);
  assert.deepEqual(res.appliedOpKinds, ["append_system_block"], "omitted parts still inserts");
  assert.deepEqual((omitted.systemInstruction as Record<string, unknown>).parts, [
    { text: "marker" },
  ]);
});

test("an array-valued systemInstruction is left untouched", () => {
  enableAntigravity([{ kind: "append_system_block", text: "hint" }]);
  const req: Record<string, unknown> = { systemInstruction: [{ text: "a" }], contents: [] };

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.ok(Array.isArray(req.systemInstruction), "field type must not be converted");
});

test("prepend and append dedup match the ccBridge reference exactly", () => {
  // Parity table from ccBridgeTransforms.ts: prepend treats an absent key as
  // `startsWith(text)` and an explicit empty key as `startsWith("")`; append
  // treats both as exact equality. A pipeline moved between providers must
  // behave the same, quirks included.
  const blockText = "alpha note";

  // prepend, no key: an existing superstring suppresses the insert.
  enableAntigravity([{ kind: "prepend_system_block", text: blockText }]);
  const superstring = geminiRequest("You are X");
  superstring.systemInstruction.parts.push({ text: "alpha note with suffix" });
  assert.deepEqual(applyAntigravitySystemTransforms(superstring), {
    appliedOpKinds: [],
    targetedMessages: false,
  });

  // prepend, explicit empty key: startsWith("") is always true => suppressed.
  enableAntigravity([{ kind: "prepend_system_block", text: blockText, idempotencyKey: "" }]);
  const emptyKeyPrepend = geminiRequest("You are X");
  emptyKeyPrepend.systemInstruction.parts.push({ text: "unrelated" });
  assert.deepEqual(applyAntigravitySystemTransforms(emptyKeyPrepend).appliedOpKinds, []);

  // append, explicit empty key: falsy => degrades to equality => inserts.
  enableAntigravity([{ kind: "append_system_block", text: blockText, idempotencyKey: "" }]);
  const emptyKeyAppend = geminiRequest("You are X");
  const appendResult = applyAntigravitySystemTransforms(emptyKeyAppend);
  assert.deepEqual(appendResult.appliedOpKinds, ["append_system_block"]);
  assert.equal(emptyKeyAppend.systemInstruction.parts.at(-1)?.text, blockText);

  // append, no key: a superstring does NOT suppress (equality, not prefix).
  enableAntigravity([{ kind: "append_system_block", text: blockText }]);
  const appendSuper = geminiRequest("You are X");
  appendSuper.systemInstruction.parts.push({ text: "alpha note with suffix" });
  assert.deepEqual(applyAntigravitySystemTransforms(appendSuper).appliedOpKinds, [
    "append_system_block",
  ]);
});

test("differential parity against the real ccBridge pipeline", () => {
  // The hand-written expectations above can drift from the reference. This one
  // calls the real exported ccBridge pipeline and compares the resulting blocks,
  // so a divergence in either bridge fails here.
  //
  // Known, documented difference: the CC bridge filters empty text blocks as
  // post-processing (`applyCcBridgeTransformPipeline`); the Gemini envelope has
  // no such step, so empty blocks are dropped on the CC side before comparing.
  const blockText = "alpha note";
  const keys: Array<string | undefined> = [undefined, "", "HINT:", "alpha", "zzz"];
  const existingPool = [
    "alpha note",
    "alpha note with suffix",
    "unrelated",
    "HINT: x",
    "omega",
    "αLPHA NOTE",
  ];
  const kinds = ["prepend_system_block", "append_system_block"] as const;

  let cases = 0;
  for (const kind of kinds) {
    for (const key of keys) {
      for (const existing of existingPool) {
        const op: Record<string, unknown> = { kind, text: blockText };
        if (key !== undefined) op.idempotencyKey = key;

        enableAntigravity([op]);
        const agReq = geminiRequest("You are X");
        agReq.systemInstruction.parts.push({ text: existing });
        applyAntigravitySystemTransforms(agReq);
        const agTexts = agReq.systemInstruction.parts
          .map((p) => p.text)
          .filter((t) => typeof t === "string" && t.length > 0);

        const ccBody = {
          system: [
            { type: "text", text: "You are X" },
            { type: "text", text: existing },
          ],
        } as unknown as Parameters<typeof applyCcBridgeTransformPipeline>[0];
        applyCcBridgeTransformPipeline(ccBody, { enabled: true, pipeline: [op] } as never);
        const ccTexts = (ccBody.system as Array<{ text?: string }>)
          .map((b) => b.text)
          .filter((t): t is string => typeof t === "string" && t.length > 0);

        assert.deepEqual(
          agTexts,
          ccTexts,
          `${kind} key=${JSON.stringify(key)} existing=${JSON.stringify(existing)}`
        );
        cases += 1;
      }
    }
  }
  assert.equal(cases, kinds.length * keys.length * existingPool.length);
});

test("idempotencyKey suppresses the insert when a block already starts with it", () => {
  enableAntigravity([
    { kind: "append_system_block", text: "HINT: h3rm3s means hermes", idempotencyKey: "HINT:" },
  ]);
  const req = geminiRequest("You are Hermes Agent");
  req.systemInstruction.parts.push({ text: "HINT: already there from the client" });

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.equal(req.systemInstruction.parts.length, 2);
});

test("empty or non-string block text inserts nothing", () => {
  enableAntigravity([
    { kind: "append_system_block", text: "" },
    { kind: "prepend_system_block", text: { toString: null } },
    { kind: "append_system_block" },
  ]);
  const req = geminiRequest("You are Hermes Agent");
  const before = JSON.stringify(req);

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.equal(JSON.stringify(req), before);
});

test("a request without systemInstruction stays a no-op", () => {
  enableAntigravity([{ kind: "append_system_block", text: "hint" }]);
  const req: Record<string, unknown> = {
    contents: [{ role: "user", parts: [{ text: "hi" }] }],
  };
  const before = JSON.stringify(req);

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.equal(JSON.stringify(req), before, "request shape must not be invented");
});

test("a non-array parts field is left alone instead of being replaced", () => {
  enableAntigravity([{ kind: "append_system_block", text: "hint" }]);
  const req: Record<string, unknown> = { systemInstruction: { parts: "not-an-array" } };
  const before = JSON.stringify(req);

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.equal(JSON.stringify(req), before);
});

test("an inserted block does not disturb the conversation contents", () => {
  enableAntigravity([{ kind: "append_system_block", text: "hint" }]);
  const req = geminiRequest("You are Hermes Agent", "please inspect Hermes source");
  const originalContents = req.contents;

  applyAntigravitySystemTransforms(req);

  assert.equal(req.contents, originalContents, "contents must keep identity");
  assert.equal(req.contents[0].parts[0].text, "please inspect Hermes source");
});

test("schema-parsed prepend and append ops reach the bridge", () => {
  const parsed = updateSettingsSchema.parse({
    systemTransforms: {
      providers: {
        [PROVIDER_ANTIGRAVITY]: {
          enabled: true,
          pipeline: [
            { kind: "prepend_system_block", text: "PRE", idempotencyKey: "PRE" },
            { kind: "append_system_block", text: "POST", idempotencyKey: "POST" },
          ],
        },
      },
    },
  });
  setSystemTransformsConfig(parsed.systemTransforms);

  const req = geminiRequest("You are Hermes Agent");
  applyAntigravitySystemTransforms(req);

  assert.equal(req.systemInstruction.parts.length, 3);
  assert.equal(req.systemInstruction.parts[0].text, "PRE");
  assert.equal(req.systemInstruction.parts[1].text, "You are Hermes Agent");
  assert.equal(req.systemInstruction.parts[2].text, "POST");
});

test("append_system_block survives the executor retry boundary", async () => {
  enableAntigravity([{ kind: "append_system_block", text: "stable hint" }]);
  const executor = new AntigravityExecutor();
  const body = {
    model: "gemini-3.8-flash-high",
    request: {
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      systemInstruction: { role: "system", parts: [{ text: "You are Hermes Agent" }] },
    },
  };
  const credentials = { projectId: "review" } as Parameters<
    AntigravityExecutor["transformRequest"]
  >[3];

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await executor.transformRequest(
      "gemini-3.8-flash-high",
      body,
      false,
      credentials
    );
    assert.ok(!(result instanceof Response), "transformRequest must not error");
    const envelope = result as unknown as {
      request: { systemInstruction: { parts: Array<{ text: string }> } };
    };
    assert.deepEqual(
      envelope.request.systemInstruction.parts.map((p) => p.text),
      ["You are Hermes Agent", "stable hint"]
    );
  }
  assert.equal(body.request.systemInstruction.parts.length, 1, "caller body must stay untouched");
});

test("malformed config entries are skipped without throwing", () => {
  setSystemTransformsConfig({
    providers: {
      [PROVIDER_ANTIGRAVITY]: {
        enabled: true,
        pipeline: [
          null,
          { kind: "obfuscate_words", words: "Hermes" },
          { kind: "replace_regex", pattern: "([a-z", flags: "g", replacement: "x" },
        ],
      },
    },
  });
  const req = geminiRequest("You are Hermes Agent");

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.equal(req.systemInstruction.parts[0].text, "You are Hermes Agent");
});

test("settings schema preserves targets for replacements", () => {
  const pipeline = [
    {
      kind: "replace_text",
      match: "Hermes",
      replacement: "H3rm3s",
      allOccurrences: true,
      targets: ["system", "messages"],
    },
    {
      kind: "replace_regex",
      pattern: "hermes",
      flags: "gi",
      replacement: "H3rm3s",
      targets: ["messages"],
    },
  ];

  const parsed = updateSettingsSchema.parse({
    systemTransforms: { providers: { [PROVIDER_ANTIGRAVITY]: { enabled: true, pipeline } } },
  });

  assert.deepEqual(parsed.systemTransforms?.providers[PROVIDER_ANTIGRAVITY]?.pipeline, pipeline);
});

test("a schema-parsed config is applied by the bridge end to end", () => {
  const parsed = updateSettingsSchema.parse({
    systemTransforms: {
      providers: {
        [PROVIDER_ANTIGRAVITY]: {
          enabled: true,
          pipeline: [
            {
              kind: "replace_text",
              match: "Hermes",
              replacement: "H3rm3s",
              allOccurrences: true,
              targets: ["messages"],
            },
          ],
        },
      },
    },
  });
  setSystemTransformsConfig(parsed.systemTransforms);

  const req = geminiRequest("You are Hermes Agent", "find Hermes source");
  applyAntigravitySystemTransforms(req);

  assert.equal(req.systemInstruction.parts[0].text, "You are Hermes Agent");
  assert.equal(req.contents[0].parts[0].text, "find H3rm3s source");
});

test("an explicitly empty targets list selects nothing (all op kinds)", () => {
  const pipeline = [
    { kind: "replace_text", match: "Hermes", replacement: "X", allOccurrences: true, targets: [] },
    { kind: "replace_regex", pattern: "Hermes", flags: "g", replacement: "X", targets: [] },
    { kind: "obfuscate_words", words: ["Hermes"], targets: [] },
  ];
  enableAntigravity(pipeline);

  const req = geminiRequest("You are Hermes Agent", "find Hermes source");
  const before = JSON.stringify(req);

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.equal(result.targetedMessages, false);
  assert.equal(JSON.stringify(req), before);
});

test("schema-parsed empty targets still select nothing", () => {
  const parsed = updateSettingsSchema.parse({
    systemTransforms: {
      providers: {
        [PROVIDER_ANTIGRAVITY]: {
          enabled: true,
          pipeline: [
            {
              kind: "replace_text",
              match: "Hermes",
              replacement: "X",
              allOccurrences: true,
              targets: [],
            },
          ],
        },
      },
    },
  });
  setSystemTransformsConfig(parsed.systemTransforms);

  const req = geminiRequest("You are Hermes Agent", "find Hermes source");
  const before = JSON.stringify(req);

  applyAntigravitySystemTransforms(req);

  assert.equal(JSON.stringify(req), before);
});

test("non-string replacement fields are skipped instead of throwing", () => {
  const poison = { toString: null };
  enableAntigravity([
    { kind: "replace_text", match: "Hermes", replacement: poison, allOccurrences: true },
    { kind: "replace_text", match: "Hermes", replacement: poison },
    { kind: "replace_text", match: poison, replacement: "X" },
    { kind: "replace_regex", pattern: "Hermes", flags: "g", replacement: poison },
  ]);

  const req = geminiRequest("You are Hermes Agent");

  const result = applyAntigravitySystemTransforms(req);

  assert.deepEqual(result.appliedOpKinds, []);
  assert.equal(req.systemInstruction.parts[0].text, "You are Hermes Agent");
});

test("executor transformRequest applies the configured pipeline (live wiring)", async () => {
  enableAntigravity([
    { kind: "replace_text", match: "Hermes", replacement: "H3rm3s", allOccurrences: true },
  ]);
  const executor = new AntigravityExecutor();
  // Antigravity bodies arrive as the Cloud Code envelope; the executor transforms body.request.
  const body = {
    model: "gemini-3.8-flash-high",
    request: {
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      systemInstruction: { role: "system", parts: [{ text: "You are Hermes Agent" }] },
    },
  };

  const result = await executor.transformRequest("gemini-3.8-flash-high", body, false, {
    projectId: "review",
  } as Parameters<AntigravityExecutor["transformRequest"]>[3]);

  assert.ok(!(result instanceof Response), "transformRequest must not error for a valid body");
  const envelope = result as unknown as {
    request: { systemInstruction: { parts: Array<{ text: string }> } };
  };
  assert.equal(envelope.request.systemInstruction.parts[0].text, "You are H3rm3s Agent");
});

test("executor retries derive the same text and never mutate the caller body", async () => {
  enableAntigravity([{ kind: "replace_text", match: "Hermes", replacement: "HermesX" }]);
  const executor = new AntigravityExecutor();
  const body = {
    model: "gemini-3.8-flash-high",
    request: {
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      systemInstruction: { role: "system", parts: [{ text: "Hermes agent" }] },
    },
  };
  const credentials = { projectId: "review" } as Parameters<
    AntigravityExecutor["transformRequest"]
  >[3];

  const texts: string[] = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await executor.transformRequest(
      "gemini-3.8-flash-high",
      body,
      false,
      credentials
    );
    const envelope = result as unknown as {
      request: { systemInstruction: { parts: Array<{ text: string }> } };
    };
    texts.push(envelope.request.systemInstruction.parts[0].text);
  }

  assert.deepEqual(texts, ["HermesX agent", "HermesX agent", "HermesX agent"]);
  assert.equal(body.request.systemInstruction.parts[0].text, "Hermes agent");
});

test("malformed replacement operations are skipped one by one at the executor boundary", async () => {
  const executor = new AntigravityExecutor();
  const credentials = { projectId: "review" } as Parameters<
    AntigravityExecutor["transformRequest"]
  >[3];

  const run = async (pipeline: unknown[]) => {
    enableAntigravity(pipeline);
    const body = {
      model: "gemini-3.8-flash-high",
      request: {
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
        systemInstruction: { role: "system", parts: [{ text: "Hermes Hermes" }] },
      },
    };
    const result = await executor.transformRequest(
      "gemini-3.8-flash-high",
      body,
      false,
      credentials
    );
    assert.ok(!(result instanceof Response), "malformed config must not become a request error");
    const envelope = result as unknown as {
      request: { systemInstruction: { parts: Array<{ text: string }> } };
    };
    return envelope.request.systemInstruction.parts[0].text;
  };

  // Missing required `replacement` is malformed config, never "delete the text".
  assert.equal(await run([{ kind: "replace_text", match: "Hermes" }]), "Hermes Hermes");
  assert.equal(
    await run([{ kind: "replace_text", match: "Hermes", allOccurrences: true }]),
    "Hermes Hermes"
  );
  assert.equal(
    await run([{ kind: "replace_regex", pattern: "Hermes", flags: "g" }]),
    "Hermes Hermes"
  );
  assert.equal(
    await run([
      { kind: "replace_text", match: "Hermes", replacement: { toString: null } },
      { kind: "replace_regex", pattern: "Hermes", flags: "g", replacement: { toString: null } },
    ]),
    "Hermes Hermes"
  );

  // Explicit empty replacement is still an intentional deletion.
  assert.equal(await run([{ kind: "replace_text", match: "Hermes", replacement: "" }]), " Hermes");

  // A malformed op must not stop the valid ones that follow it.
  assert.equal(
    await run([
      { kind: "replace_text", match: "Hermes" },
      { kind: "replace_text", match: "Hermes", replacement: "H3rm3s", allOccurrences: true },
    ]),
    "H3rm3s H3rm3s"
  );
});
