/**
 * Antigravity fallback-chain guard.
 *
 * The only chain this mechanism ever carried was `gemini-3.1-pro-low` →
 * `gemini-3-pro-low`. Both ids retired upstream on 2026-11-29 (every Antigravity
 * Cloud Code id in the Gemini 3.1 Pro line answers HTTP 404), so the map is empty
 * today. These tests keep the mechanism honest: an empty map must make the executor
 * issue exactly one upstream call, and a retired id must surface the upstream error
 * instead of being silently rewritten onto a live model.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  ANTIGRAVITY_PRO_FALLBACK_CHAINS,
  getAntigravityModelFallbacks,
} from "../../open-sse/config/antigravityModelAliases.ts";
import { AntigravityExecutor } from "../../open-sse/executors/antigravity.ts";
import { seedAntigravityIdeVersionCache } from "../../open-sse/services/antigravityVersion.ts";

type ErrorPayload = {
  error: { code?: string; message: string };
};

function make400(modelId: string): Response {
  return new Response(
    JSON.stringify({ error: { code: 400, message: `Model not found: ${modelId}` } }),
    { status: 400, headers: { "Content-Type": "application/json" } }
  );
}

/** Extract the upstream model id from the serialized request envelope. */
function envelopeModel(init: RequestInit | undefined): string {
  try {
    return JSON.parse(String(init?.body)).model as string;
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Pure helper
// ---------------------------------------------------------------------------

test("no fallback chain is declared for a retired or unknown id", () => {
  for (const modelId of [
    "gemini-3.1-pro-low",
    "gemini-3.1-pro-high",
    "gemini-pro-agent",
    "gemini-3.7-flash-tiered",
    "gemini-2.5-flash",
    "claude-sonnet-4-6",
    "",
  ]) {
    assert.deepEqual(getAntigravityModelFallbacks(modelId), [], modelId);
  }
});

test("every declared chain still starts with its own key and has no duplicates", () => {
  for (const [key, chain] of Object.entries(ANTIGRAVITY_PRO_FALLBACK_CHAINS)) {
    assert.equal(chain[0], key, `chain for ${key} must start with itself`);
    assert.equal(new Set(chain).size, chain.length, `chain for ${key} must have no duplicates`);
  }
});

// ---------------------------------------------------------------------------
// Behavioral: empty chain means exactly one upstream attempt
// ---------------------------------------------------------------------------

test("a retired Pro id makes exactly one upstream call and surfaces the 400", async () => {
  const executor = new AntigravityExecutor();
  const originalFetch = globalThis.fetch;
  seedAntigravityIdeVersionCache("2.1.1");
  const modelsTried: string[] = [];

  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const m = envelopeModel(init);
    modelsTried.push(m);
    return make400(m);
  }) as typeof fetch;

  try {
    const result = await executor.execute({
      model: "antigravity/gemini-3.1-pro-low",
      body: { request: { contents: [] } },
      stream: false,
      credentials: { accessToken: "token", projectId: "project-1" },
      log: { debug() {}, warn() {}, info() {} },
    });
    const payload = (await result.response.json()) as ErrorPayload;

    assert.equal(result.response.status, 400, "upstream failure must surface as 400");
    assert.ok(payload.error, "must carry an error object");
    assert.equal(typeof payload.error.message, "string");
    assert.ok(!payload.error.message.includes("at /"), "no raw stack trace (hard rule #12)");
    // One id, one attempt: no chain, and specifically no rewrite onto gemini-3-pro-low.
    assert.deepEqual(modelsTried, ["gemini-3.1-pro-low"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a non-Pro model that 400s also makes exactly one upstream call", async () => {
  const executor = new AntigravityExecutor();
  const originalFetch = globalThis.fetch;
  seedAntigravityIdeVersionCache("2.1.1");
  const modelsTried: string[] = [];

  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    modelsTried.push(envelopeModel(init));
    return make400(envelopeModel(init));
  }) as typeof fetch;

  try {
    const result = await executor.execute({
      model: "antigravity/gemini-2.5-flash",
      body: { request: { contents: [] } },
      stream: false,
      credentials: { accessToken: "token", projectId: "project-1" },
      log: { debug() {}, warn() {}, info() {} },
    });

    assert.equal(result.response.status, 400);
    assert.deepEqual(modelsTried, ["gemini-2.5-flash"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AbortError from a standard Error (not DOMException) propagates immediately", async () => {
  const executor = new AntigravityExecutor();
  const originalFetch = globalThis.fetch;
  seedAntigravityIdeVersionCache("2.1.1");
  // Signal is NOT aborted -- this exercises the Error.name === "AbortError" path.
  const controller = new AbortController();

  globalThis.fetch = (async () => {
    const err = new Error("The operation was aborted");
    err.name = "AbortError";
    throw err;
  }) as typeof fetch;

  try {
    await assert.rejects(
      () =>
        executor.execute({
          model: "antigravity/claude-opus-5-5-high",
          body: { request: { contents: [] } },
          stream: false,
          credentials: { accessToken: "token", projectId: "project-1" },
          signal: controller.signal,
          log: { debug() {}, warn() {}, info() {} },
        }),
      (err: Error) => {
        assert.equal(err.name, "AbortError", "must propagate as AbortError");
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
