// Regression: streamed call_logs.ttft_ms must cover request start → first chunk
// carrying user-visible output, not just stream-start → first forwarded chunk.
// Production case 1798216939418-aa68da recorded 2 ms while the request spent
// ~4.2 s before the upstream request and the first output arrived at +4.279 s.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-ttft-request-start-"));
process.env.DATA_DIR = TEST_DATA_DIR;

const core = await import("../../src/lib/db/core.ts");
const { handleChatCore } = await import("../../open-sse/handlers/chatCore.ts");
const { sseChunkCarriesOutput } = await import("../../open-sse/utils/sseOutputSignal.ts");
const { createPassthroughStreamWithLogger } = await import("../../open-sse/utils/stream.ts");
const { requestTtftMs } = await import("../../open-sse/utils/streamTiming.ts");

const originalFetch = globalThis.fetch;

const PRE_RESPONSE_DELAY_MS = 250;
const CONTENT_DELAY_MS = 250;
const TAIL_DELAY_MS = 200;

test.after(() => {
  globalThis.fetch = originalFetch;
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function chatChunk(delta: Record<string, unknown>): string {
  const chunk = {
    id: "chatcmpl-ttft",
    object: "chat.completion.chunk",
    created: 1,
    model: "test-model",
    choices: [{ index: 0, delta, finish_reason: null }],
  };
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

function finishChunk(): string {
  const chunk = {
    id: "chatcmpl-ttft",
    object: "chat.completion.chunk",
    created: 1,
    model: "test-model",
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
  };
  return `data: ${JSON.stringify(chunk)}\n\n` + "data: [DONE]\n\n";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("sseChunkCarriesOutput ignores role-only lifecycle frames", () => {
  assert.equal(sseChunkCarriesOutput(chatChunk({ role: "assistant" })), false);
  assert.equal(sseChunkCarriesOutput(chatChunk({ reasoning_content: "Let" })), true);
  assert.equal(sseChunkCarriesOutput(chatChunk({ content: "Hello" })), true);
  assert.equal(
    sseChunkCarriesOutput(
      `data: ${JSON.stringify({
        type: "response.output_text.delta",
        delta: "Hello",
      })}\n\n`
    ),
    true
  );
  assert.equal(
    sseChunkCarriesOutput(
      `event: content_block_delta\ndata: ${JSON.stringify({
        type: "content_block_delta",
        delta: { type: "text_delta", text: "Hi" },
      })}\n\n`
    ),
    true
  );
});

test("stream completion exposes firstOutputMs after role-only frames", async () => {
  let payload: { ttft?: number | null; firstOutputMs?: number | null } | null = null;
  const transform = createPassthroughStreamWithLogger(
    "test-provider",
    null,
    null,
    "test-model",
    "conn-1",
    { model: "test-model" },
    (result) => {
      payload = result as typeof payload;
    }
  );
  const writer = transform.writable.getWriter();
  const reader = transform.readable.getReader();
  const encoder = new TextEncoder();
  const drain = (async () => {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  })();

  await writer.write(encoder.encode(chatChunk({ role: "assistant" })));
  await sleep(70);
  await writer.write(encoder.encode(chatChunk({ content: "Hello" })));
  await sleep(20);
  await writer.write(encoder.encode(finishChunk()));
  await writer.close();
  await drain;

  assert.ok(payload, "onComplete should fire");
  assert.equal(typeof payload.firstOutputMs, "number");
  assert.ok(payload.ttft != null && payload.ttft < payload.firstOutputMs);
  assert.ok(
    (payload.firstOutputMs as number) - (payload.ttft as number) >= 45,
    `firstOutputMs ${payload.firstOutputMs} should include the 70 ms gap after role-only (ttft ${payload.ttft})`
  );
});

test("requestTtftMs adds the pre-stream offset to first-output time", () => {
  // Production log 1798216939418-aa68da: ~4.277 s to stream start + 2 ms to first output.
  assert.equal(requestTtftMs(4277, 2), 4279);
  assert.equal(requestTtftMs(4187, 92), 4279);
  assert.equal(requestTtftMs(null, 2), undefined);
  assert.equal(requestTtftMs(4277, null), undefined);
});

test("call_logs.ttft_ms includes pre-provider wait and skips role-only frame", async () => {
  const encoder = new TextEncoder();
  globalThis.fetch = (async () => {
    await sleep(PRE_RESPONSE_DELAY_MS);
    return new Response(
      new ReadableStream({
        async start(controller) {
          controller.enqueue(encoder.encode(chatChunk({ role: "assistant" })));
          await sleep(CONTENT_DELAY_MS);
          controller.enqueue(encoder.encode(chatChunk({ content: "Hello" })));
          await sleep(TAIL_DELAY_MS);
          controller.enqueue(encoder.encode(finishChunk()));
          controller.close();
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream" } }
    );
  }) as typeof globalThis.fetch;

  try {
    const body = {
      model: "gpt-4o-mini",
      stream: true,
      messages: [{ role: "user", content: "hi" }],
    };
    const log = { debug() {}, info() {}, warn() {}, error() {} };
    const result = await handleChatCore({
      body: structuredClone(body),
      modelInfo: { provider: "openai", model: "gpt-4o-mini", extendedContext: false },
      credentials: { apiKey: "sk-test", providerSpecificData: {} },
      log,
      clientRawRequest: {
        endpoint: "/v1/chat/completions",
        body: structuredClone(body),
        headers: new Headers({ accept: "text/event-stream" }),
      },
      connectionId: "openai-conn",
    } as never);
    assert.equal((result as { success: boolean }).success, true);
    const response = (result as { response: Response }).response;
    const reader = response.body!.getReader();
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }

    let row: { ttft_ms: number | null; duration: number } | null = null;
    for (let i = 0; i < 120 && !row; i++) {
      row = core
        .getDbInstance()
        .prepare(
          "SELECT ttft_ms, duration FROM call_logs WHERE provider = ? ORDER BY timestamp DESC LIMIT 1"
        )
        .get("openai") as typeof row;
      if (!row) await sleep(25);
    }
    assert.ok(row, "expected a persisted call_logs row");
    assert.equal(typeof row.ttft_ms, "number");
    // New TTFT includes the 250 ms pre-response wait + 250 ms content delay.
    // Old stream-local TTFT measured ~0 ms (role-only frame was forwarded immediately).
    assert.ok(
      (row.ttft_ms as number) >= 380,
      `call_logs.ttft_ms ${row.ttft_ms} should include pre-provider + first-output wait`
    );
    assert.ok(
      (row.duration as number) - (row.ttft_ms as number) >= 120,
      `generation window ${row.duration - (row.ttft_ms as number)} should still exclude tail`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
