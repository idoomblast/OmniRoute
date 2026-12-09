import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CODEBUDDY_INTL_CONFIG,
  PROVIDERS as OAUTH_IDS,
} from "../../src/lib/oauth/constants/oauth.ts";
import { codebuddyIntl } from "../../src/lib/oauth/providers/codebuddy-intl.ts";
import OAUTH_PROVIDERS from "../../src/lib/oauth/providers/index.ts";
import { pollForToken } from "../../src/lib/oauth/providers.ts";
import { refreshCodebuddyIntlToken } from "../../open-sse/services/tokenRefresh/providers/codebuddyIntl.ts";
import { getAccessToken, supportsTokenRefresh } from "../../open-sse/services/tokenRefresh.ts";
import { REGISTRY, generateModels } from "../../open-sse/config/providerRegistry.ts";
import { PROVIDER_ID_TO_ALIAS } from "../../open-sse/config/providerModels.ts";
import { CodeBuddyIntlExecutor } from "../../open-sse/executors/codebuddy-intl.ts";
import {
  applyCodeBuddyIntlSystemTransforms,
  hasCodeBuddyIntlSystemTransforms,
  snapshotCodeBuddyIntlTransforms,
} from "../../open-sse/services/codebuddyIntlSystemTransforms.ts";
import {
  DEFAULT_SYSTEM_TRANSFORMS_CONFIG,
  applySystemTransformPipeline,
  getSystemTransformsConfig,
  resetSystemTransformsConfig,
  setSystemTransformsConfig,
} from "../../open-sse/services/systemTransforms.ts";
import { updateSettingsSchema } from "../../src/shared/validation/settingsSchemas.ts";
import { DefaultExecutor } from "../../open-sse/executors/default.ts";
import { getExecutor, hasSpecializedExecutor } from "../../open-sse/executors/index.ts";
import { parseUpstreamError } from "../../open-sse/utils/error.ts";
import { getCodeBuddyIntlUsage } from "../../open-sse/services/usage/codebuddy-intl.ts";
import { getUsageForProvider, USAGE_FETCHER_PROVIDERS } from "../../open-sse/services/usage.ts";
import { isSupportedUsageConnection } from "../../src/lib/usage/providerLimits.ts";
import {
  OAUTH_PROVIDERS as DASHBOARD_OAUTH_PROVIDERS,
  USAGE_SUPPORTED_PROVIDERS,
  resolveProviderId,
  supportsApiKeyOnFreeProvider,
} from "../../src/shared/constants/providers.ts";
import { connectionMatchesProviderCard } from "../../src/app/(dashboard)/dashboard/providers/providerPageUtils.ts";

const originalFetch = globalThis.fetch;
const config = CODEBUDDY_INTL_CONFIG;
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const modelIds = [
  "default-model",
  "fast-model",
  "balanced-model",
  "primary-model",
  "deep-model",
  "deepseek-v4.1-flash",
  "deepseek-v4.1-flash-sg",
  "gpt-6-astra",
  "hy4-preview",
  "hy3",
  "kimi-k2.8-preview",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-5.5",
  "gpt-5.4",
  "gemini-3.5-flash",
  "glm-5.3-flash",
  "glm-5.3",
  "glm-5.2",
  "kimi-k3",
  "kimi-k2.6",
];
// Verified 2026-10-07 against CodeBuddy CLI v2.161.4 (shipped product.json +
// authenticated GET /v3/config both report this exact 22-model International
// catalog; contextLength mirrors upstream maxInputTokens).
const expectedModels = [
  {
    id: "default-model",
    name: "Auto",
    contextLength: 176000,
    maxOutputTokens: 24000,
    supportsVision: true,
  },
  {
    id: "fast-model",
    name: "Fast",
    contextLength: 200000,
    maxOutputTokens: 32000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "balanced-model",
    name: "Balanced",
    contextLength: 256000,
    maxOutputTokens: 32000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "primary-model",
    name: "Primary",
    contextLength: 272000,
    maxOutputTokens: 72000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "deep-model",
    name: "Deep",
    contextLength: 176000,
    maxOutputTokens: 24000,
    supportsVision: true,
  },
  {
    id: "deepseek-v4.1-flash",
    name: "DeepSeek-V4.1-Flash",
    contextLength: 1000000,
    maxOutputTokens: 128000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "deepseek-v4.1-flash-sg",
    name: "DeepSeek-V4.1-Flash (SG)",
    contextLength: 1000000,
    maxOutputTokens: 128000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "gpt-6-astra",
    name: "GPT-6-Astra",
    contextLength: 1000000,
    maxOutputTokens: 128000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "hy4-preview",
    name: "Hy4 Preview",
    contextLength: 1000000,
    maxOutputTokens: 64000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "hy3",
    name: "Hy3",
    contextLength: 192000,
    maxOutputTokens: 64000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "kimi-k2.8-preview",
    name: "Kimi-K2.8-Preview",
    contextLength: 1000000,
    maxOutputTokens: 32000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "gpt-5.6-sol",
    name: "GPT-5.6-Sol",
    contextLength: 1000000,
    maxOutputTokens: 128000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "gpt-5.6-terra",
    name: "GPT-5.6-Terra",
    contextLength: 1000000,
    maxOutputTokens: 128000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "gpt-5.6-luna",
    name: "GPT-5.6-Luna",
    contextLength: 1000000,
    maxOutputTokens: 128000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "gpt-5.5",
    name: "GPT-5.5",
    contextLength: 1000000,
    maxOutputTokens: 128000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "gpt-5.4",
    name: "GPT-5.4",
    contextLength: 272000,
    maxOutputTokens: 72000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "gemini-3.5-flash",
    name: "Gemini-3.5-Flash",
    contextLength: 1000000,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "glm-5.3-flash",
    name: "GLM-5.3-Flash",
    contextLength: 1000000,
    maxOutputTokens: 32000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "glm-5.3",
    name: "GLM-5.3",
    contextLength: 1000000,
    maxOutputTokens: 48000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "glm-5.2",
    name: "GLM-5.2",
    contextLength: 1000000,
    maxOutputTokens: 48000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "kimi-k3",
    name: "Kimi-K3",
    contextLength: 1000000,
    maxOutputTokens: 32000,
    supportsReasoning: true,
    supportsVision: true,
  },
  {
    id: "kimi-k2.6",
    name: "Kimi-K2.6",
    contextLength: 256000,
    maxOutputTokens: 32000,
    supportsReasoning: true,
    supportsVision: true,
  },
];

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  setNeutralizeEnv(undefined);
  setSystemTransformsConfig(undefined);
});

test("International registry exposes the .ai gateway, cbai alias, and the verified 22-model live catalog", () => {
  const provider = REGISTRY["codebuddy-intl"];
  assert.equal(provider.id, "codebuddy-intl");
  assert.equal(provider.alias, "cbai");
  assert.equal(provider.executor, "codebuddy-intl");
  assert.equal(provider.format, "openai");
  assert.equal(provider.authType, "oauth");
  assert.equal(provider.authHeader, "bearer");
  assert.equal(provider.forceStream, true);
  assert.equal(provider.baseUrl, "https://www.codebuddy.ai/v2/chat/completions");
  assert.deepEqual(provider.headers, {
    "User-Agent": "CLI/2.161.4 CodeBuddy/2.161.4",
    "X-Product": "SaaS",
    "x-domain": "www.codebuddy.ai",
    "X-IDE-Type": "CLI",
    "X-IDE-Name": "CLI",
    "X-IDE-Version": "2.161.4",
    "x-agent-intent": "craft",
    "x-agent-purpose": "conversation",
    "x-agent-type": "main",
    "x-private-data": "false",
    "x-requested-with": "XMLHttpRequest",
    "x-codebuddy-request": "1",
  });
  assert.equal(PROVIDER_ID_TO_ALIAS["codebuddy-intl"], "cbai");
  assert.deepEqual(
    generateModels().cbai.map((model) => model.id),
    modelIds
  );
  // Pins the full verified catalog (ids, names, context/output limits, and
  // capability flags) so drift from the live International lineup fails loudly.
  assert.deepEqual(provider.models, expectedModels);
});

test("International OAuth config and device-flow registrations use the .ai IDE endpoints", () => {
  assert.deepEqual(config, {
    baseUrl: "https://www.codebuddy.ai",
    stateUrl: "https://www.codebuddy.ai/v2/plugin/auth/state",
    tokenUrl: "https://www.codebuddy.ai/v2/plugin/auth/token",
    refreshUrl: "https://www.codebuddy.ai/v2/plugin/auth/token/refresh",
    userAgent: "IDE/2.63.2 CodeBuddy/2.63.2",
    platform: "ide",
    pollInterval: 5000,
  });
  assert.equal(OAUTH_IDS.CODEBUDDY_INTL, "codebuddy-intl");
  assert.equal(OAUTH_PROVIDERS["codebuddy-intl"], codebuddyIntl);
  assert.equal(codebuddyIntl.flowType, "device_code");
  assert.equal(supportsTokenRefresh("codebuddy-intl"), true);
  assert.match(
    read("src/app/api/oauth/[provider]/[action]/route.ts"),
    /NO_PKCE_DEVICE_CODE_PROVIDERS = new Set\(\[[\s\S]*?"codebuddy-intl"[\s\S]*?\]\)/
  );
  assert.match(
    read("src/app/api/providers/[id]/test/oauthTestConfig.ts"),
    /"codebuddy-intl": \{[^}]*checkExpiry: true,[^}]*refreshable: true/
  );
});

test("International dashboard uses device login and counts OAuth and API-key connections on one card", () => {
  const provider = DASHBOARD_OAUTH_PROVIDERS["codebuddy-intl"];
  assert.deepEqual(provider, {
    id: "codebuddy-intl",
    alias: "cbai",
    name: "CodeBuddy International",
    icon: "smart_toy",
    color: "#006EFF",
    textIcon: "CB",
    website: "https://www.codebuddy.ai",
    subscriptionRisk: true,
    riskNoticeVariant: "oauth",
    authHint:
      "CodeBuddy International (www.codebuddy.ai). Sign in via the official IDE device-code flow, or paste a direct API key (sent as Authorization: Bearer). Catalog: GLM / Kimi / GPT / Gemini / DeepSeek / Hunyuan.",
  });
  assert.equal(resolveProviderId("cbai"), "codebuddy-intl");
  assert.equal(supportsApiKeyOnFreeProvider("codebuddy-intl"), true);
  for (const authType of ["oauth", "apikey", "api_key"]) {
    assert.equal(
      connectionMatchesProviderCard(
        { provider: "codebuddy-intl", authType },
        "codebuddy-intl",
        "oauth"
      ),
      true
    );
  }
  assert.equal(
    connectionMatchesProviderCard(
      { provider: "codebuddy-cn", authType: "oauth" },
      "codebuddy-intl",
      "oauth"
    ),
    false
  );
  assert.match(
    read("src/shared/components/OAuthModal.tsx"),
    /DEVICE_CODE_PROVIDERS = new Set\(\[[\s\S]*?"codebuddy-intl"/
  );
  assert.match(read("src/shared/components/lobeProviderIcons.ts"), /"codebuddy-intl": "Tencent"/);
});

test("International device state request returns the browser authUrl and CN-compatible shape", async () => {
  const state = "test-state";
  const authUrl = `https://www.codebuddy.ai/login?platform=ide&state=${state}`;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, `${config.stateUrl}?platform=ide`);
    assert.equal(init?.method, "POST");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("X-Domain"), "www.codebuddy.ai");
    assert.equal(headers.get("User-Agent"), config.userAgent);
    assert.equal(headers.get("X-No-Authorization"), "true");
    return jsonResponse({ code: 0, data: { state, authUrl } });
  };
  assert.deepEqual(await codebuddyIntl.requestDeviceCode(config), {
    device_code: state,
    user_code: state,
    verification_uri: authUrl,
    verification_uri_complete: authUrl,
    expires_in: 600,
    interval: 5,
  });
});

test("International poll preserves 11217 pending semantics and the helper marks it pending", async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, `${config.tokenUrl}?state=state%20%26%20value`);
    assert.equal(init?.method, "GET");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("X-Domain"), "www.codebuddy.ai");
    assert.equal(headers.get("X-No-Enterprise-Id"), "true");
    return jsonResponse({ code: 11217, msg: "11217:login ing..." });
  };
  assert.deepEqual(await codebuddyIntl.pollToken(config, "state & value"), {
    ok: false,
    data: { code: 11217, msg: "11217:login ing..." },
  });
  assert.deepEqual(await pollForToken("codebuddy-intl", "state & value", null, null), {
    success: false,
    error: "authorization_pending",
    pending: true,
  });
});

test("International poll success maps rotated tokens with the CN lifecycle defaults", async () => {
  globalThis.fetch = async () =>
    jsonResponse({
      code: 0,
      data: { accessToken: "test-access", refreshToken: "test-refresh", expiresIn: 7200 },
    });
  const result = await codebuddyIntl.pollToken(config, "state");
  assert.deepEqual(result, {
    ok: true,
    data: {
      access_token: "test-access",
      refresh_token: "test-refresh",
      token_type: "Bearer",
      expires_in: 7200,
    },
  });
  assert.deepEqual(await pollForToken("codebuddy-intl", "state", null, null), {
    success: true,
    tokens: {
      accessToken: "test-access",
      refreshToken: "test-refresh",
      expiresIn: 7200,
      providerSpecificData: {},
    },
  });
  assert.equal(
    codebuddyIntl.mapTokens({ access_token: "test", refresh_token: "", token_type: "Bearer" })
      .expiresIn,
    86400
  );
});

test("International device state failures are descriptive, sanitized, and reject missing authUrl", async () => {
  globalThis.fetch = async () => jsonResponse({}, 403);
  await assert.rejects(codebuddyIntl.requestDeviceCode(config), /state request failed \(403\)/);
  globalThis.fetch = async () => jsonResponse({ code: 0, data: { state: "state" } });
  await assert.rejects(codebuddyIntl.requestDeviceCode(config), /missing state\/authUrl/);
  globalThis.fetch = async () =>
    jsonResponse({ code: 1, msg: "denied /home/operator/private/file.ts" });
  await assert.rejects(codebuddyIntl.requestDeviceCode(config), (error: Error) => {
    assert.ok(!error.message.includes("/home/operator/private/file.ts"));
    return true;
  });
});

test("International refresh uses the .ai plugin headers and rotates or retains the refresh token", async () => {
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, config.refreshUrl);
    assert.equal(init?.method, "POST");
    assert.equal(init?.body, "{}");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("X-Domain"), "www.codebuddy.ai");
    assert.equal(headers.get("X-Refresh-Token"), "test-refresh");
    assert.equal(headers.get("X-Auth-Refresh-Source"), "plugin");
    return jsonResponse({
      code: 0,
      data: {
        accessToken: "test-access",
        refreshToken: calls++ === 0 ? "rotated" : "",
        expiresIn: 3600,
      },
    });
  };
  assert.deepEqual(await refreshCodebuddyIntlToken("test-refresh"), {
    accessToken: "test-access",
    refreshToken: "rotated",
    expiresIn: 3600,
  });
  assert.deepEqual(await getAccessToken("codebuddy-intl", { refreshToken: "test-refresh" }, null), {
    accessToken: "test-access",
    refreshToken: "test-refresh",
    expiresIn: 3600,
  });
});

test("International refresh returns null for missing, rejected, malformed, or failed tokens", async () => {
  globalThis.fetch = async () => {
    throw new Error("unexpected fetch");
  };
  assert.equal(await refreshCodebuddyIntlToken(""), null);
  globalThis.fetch = async () => jsonResponse({ code: 12153 }, 401);
  assert.equal(await refreshCodebuddyIntlToken("bogus"), null);
  globalThis.fetch = async () => jsonResponse({ code: 0, data: {} });
  assert.equal(await refreshCodebuddyIntlToken("bogus"), null);
  globalThis.fetch = async () => {
    throw new Error("network unavailable");
  };
  assert.equal(await refreshCodebuddyIntlToken("bogus"), null);
});

const executor = new CodeBuddyIntlExecutor();
const neutralPrompt = "You are a helpful AI assistant that helps with software engineering tasks.";
// Opt-in switch for the CN-ported agent-identity neutralization. Read at call
// time by the executor, so tests can toggle it per assertion.
const NEUTRALIZE_ENV = "CODEBUDDY_INTL_NEUTRALIZE_AGENT_PROMPTS";
const NEUTRALIZE_WARN = "[codebuddy-intl] system prompt replaced: agent identity marker";
// Real H-ermes system prompt sentence (char 7839 of the 28,805-char prompt)
// that used to collapse the WHOLE prompt into the 74-char NEUTRAL_PROMPT.
const HERMES_IDENTITY = "You are a coding agent pairing with the user inside their codebase.";
const CLAUDE_IDENTITY = "You are Claude Code, Anthropic's official CLI.";
const setNeutralizeEnv = (value: string | undefined) => {
  if (value === undefined) delete process.env[NEUTRALIZE_ENV];
  else process.env[NEUTRALIZE_ENV] = value;
};
const warnCalls = (mock: { mock: { calls: Array<{ arguments: unknown[] }> } }) =>
  mock.mock.calls.map((call) => String(call.arguments[0]));
const tool = (description: string) => ({
  type: "function",
  function: { name: "read_file", description, parameters: { type: "object", properties: {} } },
});
const transform = (body: Record<string, unknown>) =>
  executor.transformRequest("glm-5.2", body, false, {}) as Record<string, unknown>;

test("International executor is registered by id and cbai, forces SSE and uses IDE bearer headers", () => {
  for (const id of ["codebuddy-intl", "cbai"]) {
    assert.ok(getExecutor(id) instanceof CodeBuddyIntlExecutor);
    assert.equal(hasSpecializedExecutor(id), true);
  }
  assert.equal(executor.buildUrl("glm-5.2", false), REGISTRY["codebuddy-intl"].baseUrl);
  for (const credentials of [{ accessToken: "test-access" }, { apiKey: "test-api-key" }]) {
    const headers = new Headers(executor.buildHeaders(credentials, true));
    assert.equal(
      headers.get("Authorization"),
      `Bearer ${credentials.accessToken ?? credentials.apiKey}`
    );
    for (const [name, value] of Object.entries(REGISTRY["codebuddy-intl"].headers)) {
      assert.equal(headers.get(name), value);
    }
  }
  assert.equal(transform({ stream: false }).stream, true);
});

test("International executor sends the official conversation identity headers", () => {
  const identityHeaders = [
    "x-conversation-id",
    "x-request-id",
    "x-conversation-message-id",
    "x-conversation-request-id",
    "x-root-request-id",
  ];
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const headers = new Headers(executor.buildHeaders({ accessToken: "test-access" }, true));
  for (const name of identityHeaders) {
    const value = headers.get(name);
    assert.ok(value && uuid.test(value), `${name} must be a UUID, got ${value}`);
  }
  assert.equal(headers.get("x-request-id"), headers.get("x-conversation-message-id"));
  assert.equal(headers.get("user-agent"), "CLI/2.161.4 CodeBuddy/2.161.4");

  // A caller's UA (chatCore forwards it) must not replace the client identity.
  const forwarded = new Headers(
    executor.buildHeaders({ accessToken: "test-access" }, true, { "user-agent": "undici" })
  );
  assert.equal(forwarded.get("user-agent"), "CLI/2.161.4 CodeBuddy/2.161.4");

  // Ids are per outbound attempt, never shared across requests.
  const again = new Headers(executor.buildHeaders({ accessToken: "test-access" }, true));
  assert.notEqual(again.get("x-request-id"), headers.get("x-request-id"));
});

test("International reasoning is opt-in and none/off do not add a summary", () => {
  for (const effort of [undefined, "none", "off"]) {
    const out = transform({
      reasoning_effort: effort,
      messages: [{ role: "user", content: "hi" }],
    });
    assert.equal(out.reasoning_effort, undefined);
    assert.equal(out.reasoning_summary, undefined);
  }
  const out = transform({ reasoning_effort: "high" });
  assert.equal(out.reasoning_effort, "high");
  assert.equal(out.reasoning_summary, "auto");
});

test("International normalization supplies a leading system and typed user text without dropping messages", () => {
  const input = {
    messages: [
      { role: "user", content: "hello", name: "caller" },
      { role: "system", content: "Reply in Spanish." },
      { role: "developer", content: "Keep replies short." },
      { role: "system", content: [{ type: "text", text: "Use JSON." }] },
      {
        role: "user",
        content: [{ type: "image_url", image_url: { url: "https://example.com/image.png" } }],
      },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "call_1", type: "function", function: { name: "read_file", arguments: "{}" } },
        ],
      },
      { role: "tool", tool_call_id: "call_1", content: "file contents" },
    ],
  };
  const before = structuredClone(input);
  assert.deepEqual(transform(input).messages, [
    input.messages[1],
    { ...input.messages[0], content: [{ type: "text", text: "hello" }] },
    ...input.messages.slice(2),
  ]);
  assert.deepEqual(input, before, "caller-owned messages must not be mutated");
  assert.deepEqual(
    transform({
      messages: [
        { role: "developer", content: "Stay concise." },
        { role: "user", content: "" },
      ],
    }).messages,
    [
      { role: "system", content: "You are CodeBuddy Code." },
      { role: "developer", content: "Stay concise." },
      { role: "user", content: [{ type: "text", text: "" }] },
    ]
  );
  assert.deepEqual(transform({ messages: [] }).messages, [
    { role: "system", content: "You are CodeBuddy Code." },
  ]);
});

test("International neutralizes agent identities only when opted in, and never touches long prompts", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const prompts = [
    CLAUDE_IDENTITY,
    "You are Cursor.",
    "You are an AI coding agent.",
    HERMES_IDENTITY,
    "OhMyOpenCode orchestration capabilities",
    "<Role>software agent</Role>",
    // Identity marker buried in a long prompt must still trigger neutralization.
    `${"x".repeat(3000)}\n${CLAUDE_IDENTITY}\n${"y".repeat(3000)}`,
  ];

  // Default OFF: the intl gateway accepts identity text (verified live), so the
  // CN-ported replacement must not fire unless explicitly requested.
  for (const text of prompts) {
    for (const content of [text, [{ type: "text", text }]]) {
      const input = { system: content, messages: [{ role: "system", content }] };
      const before = structuredClone(input);
      const out = transform(input);
      assert.deepEqual(out.system, content);
      assert.deepEqual(out.messages, [{ role: "system", content }]);
      assert.deepEqual(input, before);
      const topOnly = transform({ system: content, messages: [{ role: "user", content: "hi" }] });
      assert.deepEqual((topOnly.messages as unknown[])[0], { role: "system", content });
    }
  }
  assert.deepEqual(warnCalls(warn), []);

  // Opt-in: exact legacy behavior, one warning per replaced prompt, shape preserved.
  for (const value of ["1", "true"]) {
    setNeutralizeEnv(value);
    for (const text of prompts) {
      for (const content of [text, [{ type: "text", text }]]) {
        const expected =
          typeof content === "string" ? neutralPrompt : [{ type: "text", text: neutralPrompt }];
        const input = { system: content, messages: [{ role: "system", content }] };
        const before = structuredClone(input);
        const out = transform(input);
        assert.deepEqual(out.system, expected);
        assert.deepEqual(out.messages, [{ role: "system", content: expected }]);
        assert.deepEqual(input, before, "caller-owned content must not be mutated");
        const topOnly = transform({ system: content, messages: [{ role: "user", content: "hi" }] });
        assert.deepEqual((topOnly.messages as unknown[])[0], { role: "system", content: expected });
      }
    }
  }
  // 2 env values × 7 prompts × 2 shapes × 3 replaced prompts per iteration
  // (system field, messages[system], and the top-level-system-only call).
  assert.equal(warnCalls(warn).length, 2 * prompts.length * 2 * 3);
  for (const message of warnCalls(warn)) assert.equal(message, NEUTRALIZE_WARN);
  setNeutralizeEnv(undefined);

  // Length alone never triggers neutralization, with the switch either way: the
  // intl gateway accepts long prompts (verified live with a 62k system prompt).
  for (const value of [undefined, "1"]) {
    setNeutralizeEnv(value);
    for (const content of [
      "Legitimate system instruction",
      "x".repeat(2000),
      "x".repeat(2001),
      "Project conventions. ".repeat(3000),
      [{ type: "text", text: "Use JSON." }],
      [{ type: "text", text: "z".repeat(62_000) }],
    ]) {
      const out = transform({ system: content, messages: [{ role: "system", content }] });
      assert.deepEqual(out.system, content);
      assert.deepEqual(out.messages, [{ role: "system", content }]);
    }
  }
});

test("International leaves the real H-ermes identity sentence byte-identical by default", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  // The production prompt is 28,805 chars with this sentence at char 7839; the
  // whole prompt used to be replaced by the 74-char NEUTRAL_PROMPT.
  const hermesPrompt = `${"H".repeat(7839)}${HERMES_IDENTITY}${"T".repeat(20_899)}`;
  assert.equal(hermesPrompt.length, 28_805);
  for (const content of [hermesPrompt, [{ type: "text", text: hermesPrompt }]]) {
    const input = { system: content, messages: [{ role: "system", content }] };
    const out = transform(input);
    assert.deepEqual(out.system, content);
    assert.deepEqual(out.messages, [{ role: "system", content }]);
  }
  assert.deepEqual(warnCalls(warn), []);
  setNeutralizeEnv("yes");
  const optedIn = transform({ messages: [{ role: "system", content: hermesPrompt }] });
  assert.deepEqual(optedIn.messages, [{ role: "system", content: neutralPrompt }]);
  assert.deepEqual(warnCalls(warn), [NEUTRALIZE_WARN]);
});

test("International neutralization opt-in ignores non-truthy values and is read per call", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  for (const value of ["", "0", "false", "no", "off", "2", "enabled", " TRUE!"]) {
    setNeutralizeEnv(value);
    const out = transform({ messages: [{ role: "system", content: CLAUDE_IDENTITY }] });
    assert.deepEqual(out.messages, [{ role: "system", content: CLAUDE_IDENTITY }], value);
  }
  for (const value of ["1", "true", "yes", "on", " TRUE ", "On"]) {
    setNeutralizeEnv(value);
    const out = transform({ messages: [{ role: "system", content: CLAUDE_IDENTITY }] });
    assert.deepEqual(out.messages, [{ role: "system", content: neutralPrompt }], value);
  }
  assert.equal(warnCalls(warn).length, 6);
  assert.ok(warnCalls(warn).every((message) => message === NEUTRALIZE_WARN));
});

test("International applies Settings systemTransforms to its OpenAI-shaped system messages", () => {
  const pipeline = [
    {
      kind: "replace_text" as const,
      match: HERMES_IDENTITY,
      replacement: "You pair with the user inside their codebase.",
      allOccurrences: true,
    },
  ];
  setSystemTransformsConfig({
    providers: { "codebuddy-intl": { enabled: true, pipeline } },
  });

  // OpenAI-shaped bodies keep the system prompt in messages[role=system] (and
  // optionally a top-level `system`); the Anthropic-shaped pipeline only walks
  // `body.system`, so the adapter must cover both.
  for (const content of [HERMES_IDENTITY, [{ type: "text", text: HERMES_IDENTITY }]]) {
    const input = { system: content, messages: [{ role: "system", content }] };
    const before = structuredClone(input);
    const out = transform(input);
    const expected =
      typeof content === "string"
        ? "You pair with the user inside their codebase."
        : [{ type: "text", text: "You pair with the user inside their codebase." }];
    assert.deepEqual(out.system, expected);
    assert.deepEqual(out.messages, [{ role: "system", content: expected }]);
    assert.deepEqual(input, before, "caller-owned body must not be mutated");
    assert.ok(!JSON.stringify(out).includes(HERMES_IDENTITY));
  }

  // A configured rewrite lands BEFORE neutralization, so enabling the opt-in
  // no longer finds an identity marker to replace (the whole point of the hook).
  setNeutralizeEnv("1");
  const rewritten = transform({ messages: [{ role: "system", content: HERMES_IDENTITY }] });
  assert.deepEqual(rewritten.messages, [
    { role: "system", content: "You pair with the user inside their codebase." },
  ]);
});

test("International systemTransforms leaves unconfigured and disabled providers byte-identical", () => {
  const body = {
    stream: false,
    reasoning_effort: "high",
    system: "Project conventions: use tabs.",
    messages: [
      { role: "user", content: "hello", name: "caller" },
      { role: "system", content: "Reply in Spanish." },
      { role: "developer", content: "Keep replies short." },
      {
        role: "user",
        content: [{ type: "image_url", image_url: { url: "https://example.com/x.png" } }],
      },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "call_1", type: "function", function: { name: "read_file", arguments: "{}" } },
        ],
      },
      { role: "tool", tool_call_id: "call_1", content: "file contents" },
    ],
    tools: [tool("Read a file.")],
  };
  // Default config has no `codebuddy-intl` entry: the hook must not clone,
  // rewrite, or invent a `system` field.
  assert.equal(getSystemTransformsConfig().providers["codebuddy-intl"], undefined);
  const baseline = transform(structuredClone(body));
  assert.deepEqual(transform(structuredClone(body)), baseline);
  assert.equal(Object.hasOwn(baseline, "system"), true, "top-level system is preserved");

  for (const providerConfig of [
    {
      enabled: false,
      pipeline: [{ kind: "replace_text" as const, match: "Reply", replacement: "X" }],
    },
    { enabled: true, pipeline: [] },
  ]) {
    setSystemTransformsConfig({
      providers: { "codebuddy-intl": providerConfig },
    });
    const input = structuredClone(body);
    const before = structuredClone(input);
    assert.deepEqual(transform(input), baseline);
    assert.deepEqual(input, before);
  }
  // No entry at all in a per-provider config either.
  setSystemTransformsConfig({ providers: {} });
  assert.deepEqual(transform(structuredClone(body)), baseline);
});

test("International systemTransforms honors each op kind that can address its body shape", () => {
  const systemOnly = () => ({
    messages: [
      { role: "system", content: `${HERMES_IDENTITY}\n\nSecond paragraph.` },
      { role: "user", content: "hi" },
    ],
  });
  const apply = (pipeline: unknown[]) => {
    setSystemTransformsConfig({
      providers: { "codebuddy-intl": { enabled: true, pipeline } },
    });
    return transform(systemOnly());
  };
  const systemText = (out: Record<string, unknown>) =>
    (out.messages as Array<{ content: unknown }>)[0].content;

  // Text-rewriting ops reach messages[role=system], including the blocks shape.
  assert.equal(
    systemText(
      apply([
        { kind: "replace_text", match: "coding agent", replacement: "X", allOccurrences: true },
      ])
    ),
    `You are a X pairing with the user inside their codebase.\n\nSecond paragraph.`
  );
  assert.equal(
    systemText(
      apply([{ kind: "replace_regex", pattern: "coding agent", flags: "g", replacement: "X" }])
    ),
    `You are a X pairing with the user inside their codebase.\n\nSecond paragraph.`
  );
  assert.match(
    String(
      systemText(
        apply([{ kind: "obfuscate_words", words: ["coding"], targets: ["system", "messages"] }])
      )
    ),
    /c\u200doding agent/
  );
  assert.equal(
    systemText(apply([{ kind: "drop_paragraph_if_contains", needles: ["coding agent"] }])),
    "Second paragraph."
  );
  assert.equal(
    systemText(
      apply([{ kind: "drop_paragraph_if_starts_with", prefixes: ["You are a coding agent"] }])
    ),
    "Second paragraph."
  );
  assert.equal(systemText(apply([{ kind: "drop_block_if_contains", needles: ["Second"] }])), "");

  // Block-insert ops are prepended/appended inside the system message.
  assert.equal(
    systemText(apply([{ kind: "prepend_system_block", text: "PRE" }])),
    `PRE\n\n${HERMES_IDENTITY}\n\nSecond paragraph.`
  );
  assert.equal(
    systemText(apply([{ kind: "append_system_block", text: "POST" }])),
    `${HERMES_IDENTITY}\n\nSecond paragraph.\n\nPOST`
  );
  // inject_billing_header is Anthropic-only: the adapter skips it rather than
  // injecting an `x-anthropic-billing-header` into an OpenAI body. The op is
  // real, schema-valid Settings config, so the ONLY thing keeping it out of this
  // body is the adapter's executor-side filter — proved below by running the same
  // validated op through the generic pipeline, where it does apply.
  const billingSettings = updateSettingsSchema.parse({
    systemTransforms: {
      providers: {
        "codebuddy-intl": {
          enabled: true,
          pipeline: [
            {
              kind: "inject_billing_header",
              entrypoint: "sdk-cli",
              versionFormat: "omniroute-daystamp",
              cchAlgo: "static-zero",
            },
          ],
        },
      },
    },
  });
  setSystemTransformsConfig(billingSettings.systemTransforms);
  const billingBody = {
    system: `${HERMES_IDENTITY}\n\nSecond paragraph.`,
    messages: [{ role: "user", content: "hi" }],
  };
  const billingOut = applyCodeBuddyIntlSystemTransforms(billingBody);
  assert.deepEqual(billingOut.appliedOpKinds, [], "inject_billing_header must never run here");
  assert.equal(billingOut.changed, false);
  assert.equal(billingOut.body, billingBody, "a fully filtered pipeline must not clone");
  assert.equal(billingOut.body.system, `${HERMES_IDENTITY}\n\nSecond paragraph.`);
  // Mutation proof: drop the executor-side filter and the very same op applies.
  const direct = applySystemTransformPipeline("codebuddy-intl", {
    system: `${HERMES_IDENTITY}\n\nSecond paragraph.`,
    messages: [{ role: "user", content: "hi" }],
  });
  assert.deepEqual(direct.appliedOpKinds, ["inject_billing_header"]);
  assert.match(
    String((direct.body.system as Array<{ text: string }>)[0].text),
    /^x-anthropic-billing-header:/
  );
  // An explicit targets list that names neither `system` nor `messages` selects
  // nothing (the settings UI exposes `targets`, so this is reachable config).
  assert.equal(
    systemText(
      apply([
        {
          kind: "replace_text",
          match: "coding agent",
          replacement: "X",
          allOccurrences: true,
          targets: ["tools"],
        },
      ])
    ),
    `${HERMES_IDENTITY}\n\nSecond paragraph.`
  );
  assert.equal(
    systemText(apply([{ kind: "obfuscate_words", words: ["coding"], targets: [] }])),
    `${HERMES_IDENTITY}\n\nSecond paragraph.`
  );
});

test("International systemTransforms hook is a no-op fast path and clones only when configured", () => {
  const body = { messages: [{ role: "system", content: HERMES_IDENTITY }] };
  // Unconfigured: the helper reports false and never touches the body.
  assert.equal(hasCodeBuddyIntlSystemTransforms(), false);
  const untouched = structuredClone(body);
  const noop = applyCodeBuddyIntlSystemTransforms(body);
  assert.deepEqual(noop.appliedOpKinds, []);
  assert.equal(noop.changed, false);
  assert.equal(noop.body, body, "unconfigured must not clone");
  assert.deepEqual(body, untouched);
  // The reference is preserved (no clone) when nothing is configured.
  assert.equal(applyCodeBuddyIntlSystemTransforms(body).body, body);

  setSystemTransformsConfig({
    providers: {
      "codebuddy-intl": {
        enabled: true,
        pipeline: [{ kind: "replace_text", match: "coding agent", replacement: "X" }],
      },
    },
  });
  assert.equal(hasCodeBuddyIntlSystemTransforms(), true);
  const input = structuredClone(body);
  const result = applyCodeBuddyIntlSystemTransforms(input);
  assert.deepEqual(result.appliedOpKinds, ["replace_text"]);
  assert.equal(result.changed, true);
  assert.deepEqual(input, untouched, "the caller's body must never be mutated");
  assert.equal(
    (result.body.messages as Array<{ content: string }>)[0].content,
    HERMES_IDENTITY.replace("coding agent", "X")
  );
});

test("Settings accepts and persists systemTransforms.providers[codebuddy-intl] end to end", () => {
  const pipeline = [
    {
      kind: "replace_text",
      match: HERMES_IDENTITY,
      replacement: "You pair with the user inside their codebase.",
      allOccurrences: true,
    },
  ];
  const parsed = updateSettingsSchema.parse({
    systemTransforms: { providers: { "codebuddy-intl": { enabled: true, pipeline } } },
  });
  assert.deepEqual(parsed.systemTransforms?.providers["codebuddy-intl"]?.pipeline, pipeline);

  // applySystemTransformsSection stores the validated snapshot on globalThis,
  // which is what the executor reads per request.
  setSystemTransformsConfig(parsed.systemTransforms);
  const stored = getSystemTransformsConfig().providers["codebuddy-intl"];
  assert.equal(stored.enabled, true);
  assert.deepEqual(stored.pipeline, pipeline);
  assert.ok(getSystemTransformsConfig().providers.claude, "defaults still merged");

  const out = transform({ messages: [{ role: "system", content: HERMES_IDENTITY }] });
  assert.deepEqual(out.messages, [
    { role: "system", content: "You pair with the user inside their codebase." },
  ]);

  // Reset really restores the compiled default (no codebuddy-intl entry).
  resetSystemTransformsConfig();
  assert.equal(getSystemTransformsConfig().providers["codebuddy-intl"], undefined);
  assert.deepEqual(
    Object.keys(getSystemTransformsConfig().providers).sort(),
    Object.keys(DEFAULT_SYSTEM_TRANSFORMS_CONFIG.providers).sort()
  );
});

test("International strips only function descriptions at the >=64KB UTF-8 boundary", () => {
  const emptySize = new TextEncoder().encode(JSON.stringify([tool("")])).byteLength;
  for (const bytes of [64 * 1024 - 1, 64 * 1024, 64 * 1024 + 1]) {
    const input = { tools: [tool("x".repeat(bytes - emptySize))] };
    const before = structuredClone(input);
    const out = transform(input);
    const result = (out.tools as ReturnType<typeof tool>[])[0].function;
    assert.equal(Object.hasOwn(result, "description"), bytes < 64 * 1024);
    assert.equal(result.name, "read_file");
    assert.deepEqual(result.parameters, input.tools[0].function.parameters);
    assert.deepEqual(input, before);
  }
  const mixed = {
    tools: [tool("界".repeat(22000)), { type: "web_search", description: "built-in" }, null],
  };
  const out = transform(mixed);
  assert.equal(
    Object.hasOwn((out.tools as ReturnType<typeof tool>[])[0].function, "description"),
    false
  );
  assert.deepEqual((out.tools as unknown[]).slice(1), mixed.tools.slice(1));
});

test("International maps 6004 and frequency limits to 429 with parsed reset timestamps", () => {
  for (const [message, reset] of [
    ["超出频率限制，请在2026-01-02 12:00:00 UTC+8重试", "2026-01-02T12:00:00+08:00"],
    ["Frequency limit until 2026-01-02 12:00:00 UTC+00:00", "2026-01-02T12:00:00Z"],
    ["frequency limit until 2026-01-02 12:00:00", "2026-01-02T12:00:00+08:00"],
    ["Rate limit until 2026-01-02T12:00:00Z", "2026-01-02T12:00:00Z"],
    ["frequency limit until 2026-01-02 12:00:00 UTC-5:30", "2026-01-02T12:00:00-05:30"],
  ]) {
    const parsed = executor.parseError(
      jsonResponse({}, 400),
      JSON.stringify({ code: 6004, msg: message })
    );
    assert.equal(parsed.status, 429);
    assert.equal(parsed.message, message);
    assert.equal(parsed.resetsAtMs, Date.parse(reset));
  }
  assert.deepEqual(executor.parseError(jsonResponse({}), '{"code":6004}'), {
    status: 429,
    message: "CodeBuddy frequency limit (6004)",
    resetsAtMs: null,
  });
  assert.equal(
    executor.parseError(jsonResponse({}, 400), '{"message":"frequency limit"}').status,
    429
  );
  assert.equal(
    executor.parseError(jsonResponse({}, 400), '{"error":{"code":"6004","message":"limited"}}')
      .status,
    429
  );
  assert.equal(executor.parseError(jsonResponse({}, 400), "invalid request").status, 400);
});

test("International sends normalized IDE wire requests and does not buffer successful SSE", async () => {
  const upstream = new Response('data: {"choices":[]}\n\ndata: [DONE]\n\n', {
    headers: { "Content-Type": "text/event-stream" },
  });
  globalThis.fetch = async (url, init) => {
    assert.equal(url, REGISTRY["codebuddy-intl"].baseUrl);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("User-Agent"), "CLI/2.161.4 CodeBuddy/2.161.4");
    assert.equal(headers.get("x-ide-type"), "CLI");
    for (const name of [
      "x-conversation-id",
      "x-request-id",
      "x-conversation-message-id",
      "x-conversation-request-id",
      "x-root-request-id",
    ]) {
      assert.ok(headers.get(name), `missing ${name}`);
    }
    assert.equal(headers.get("Authorization"), "Bearer test-access");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.stream, true);
    assert.deepEqual(body.messages, [
      { role: "system", content: "You are CodeBuddy Code." },
      { role: "user", content: [{ type: "text", text: "hi" }] },
    ]);
    return upstream;
  };
  const result = await executor.execute({
    model: "glm-5.2",
    body: { messages: [{ role: "user", content: "hi" }] },
    stream: false,
    credentials: { accessToken: "test-access" },
    skipUpstreamRetry: true,
  });
  assert.ok(!(result instanceof Response));
  assert.equal(result.response, upstream);
  assert.equal(upstream.bodyUsed, false);
});

test("International retries sensitive-content once with compacted tools, including generic phrasing", async () => {
  for (const message of ["抱歉，系统检测到敏感内容", "Request rejected due to sensitive content"]) {
    const requests: Record<string, unknown>[] = [];
    const input = {
      tools: [tool("Read a local file.")],
      messages: [{ role: "user", content: "read file" }],
    };
    const before = structuredClone(input);
    globalThis.fetch = async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return jsonResponse({ msg: message }, 400);
    };
    const result = await executor.execute({
      model: "glm-5.2",
      body: input,
      stream: true,
      credentials: { accessToken: "test-access" },
      skipUpstreamRetry: true,
    });
    assert.equal(requests.length, 2, "sensitive rejection must be retried at most once");
    assert.equal(
      Object.hasOwn((requests[0].tools as ReturnType<typeof tool>[])[0].function, "description"),
      true
    );
    assert.equal(
      Object.hasOwn((requests[1].tools as ReturnType<typeof tool>[])[0].function, "description"),
      false
    );
    assert.deepEqual(input, before);
    assert.equal(result instanceof Response ? result.status : result.response.status, 400);
  }
});

test("International does not retry unrelated or already-compacted sensitive rejections", async () => {
  for (const [description, message] of [
    ["x".repeat(70000), "sensitive content"],
    ["short", "invalid model"],
  ]) {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return jsonResponse({ msg: message }, 400);
    };
    await executor.execute({
      model: "glm-5.2",
      body: { tools: [tool(description)] },
      stream: true,
      credentials: { accessToken: "test-access" },
      skipUpstreamRetry: true,
    });
    assert.equal(calls, 1);
  }
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return jsonResponse({ msg: "sensitive content" }, 400);
  };
  await executor.execute({
    model: "glm-5.2",
    body: { messages: [{ role: "user", content: "hi" }] },
    stream: true,
    credentials: { accessToken: "test-access" },
    skipUpstreamRetry: true,
  });
  assert.equal(calls, 1);
});

test("International one-shot retry preserves refreshed bearer and accepts bare Response results", async (t) => {
  let calls = 0;
  t.mock.method(DefaultExecutor.prototype, "execute", async (input) => {
    calls++;
    if (calls === 1)
      return {
        response: jsonResponse({ msg: "sensitive content" }, 400),
        headers: { authorization: "Bearer rotated-access" },
        transformedBody: JSON.stringify(input.body),
      };
    assert.equal(input.credentials.accessToken, "rotated-access");
    assert.equal(input.credentials.expiresAt, undefined);
    assert.equal(Object.hasOwn(input.body.tools[0].function, "description"), false);
    return new Response("data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  });
  const result = await executor.execute({
    model: "glm-5.2",
    body: { tools: [tool("short")] },
    stream: true,
    credentials: { accessToken: "old-access", expiresAt: "2000-01-01" },
  });
  assert.ok(result instanceof Response);
  assert.equal(calls, 2);
});

test("International exposes 6004 reset to chatCore via HTTP 429 and Retry-After", async () => {
  const reset = new Date(Date.now() + 120000).toISOString().replace(/\.\d{3}Z$/, "Z");
  for (const status of [200, 400, 429]) {
    globalThis.fetch = async () =>
      jsonResponse({ code: 6004, msg: `Frequency limit until ${reset}` }, status);
    const result = await executor.execute({
      model: "glm-5.2",
      body: {},
      stream: false,
      credentials: { accessToken: "test-access" },
      skipUpstreamRetry: true,
    });
    const response = result instanceof Response ? result : result.response;
    assert.equal(response.status, 429);
    const retry = Number(response.headers.get("Retry-After"));
    assert.ok(retry >= 118 && retry <= 120);
    const details = await parseUpstreamError(response, "codebuddy-intl");
    assert.equal(details.statusCode, 429);
    assert.equal(details.retryAfterMs, retry * 1000);
    assert.match(details.message, /Frequency limit/);
  }
});

test("International leaves successful JSON answers mentioning frequency limits unchanged", async () => {
  const upstream = jsonResponse({
    choices: [{ message: { content: "A frequency limit prevents overload." } }],
  });
  globalThis.fetch = async () => upstream;
  const result = await executor.execute({
    model: "glm-5.2",
    body: {},
    stream: false,
    credentials: { accessToken: "test-access" },
    skipUpstreamRetry: true,
  });
  assert.equal(result instanceof Response ? result : result.response, upstream);
});

test("International usage is admitted for OAuth and both API-key auth spellings", () => {
  assert.ok(USAGE_SUPPORTED_PROVIDERS.includes("codebuddy-intl"));
  assert.ok(USAGE_FETCHER_PROVIDERS.includes("codebuddy-intl"));
  for (const authType of ["oauth", "apikey", "api_key"]) {
    assert.equal(
      isSupportedUsageConnection({ id: "intl-usage", provider: "codebuddy-intl", authType }),
      true
    );
  }
  assert.equal(
    isSupportedUsageConnection({
      id: "intl-usage",
      provider: "codebuddy-intl",
      authType: "unknown",
    }),
    false
  );
});

test("International usage dispatches the IDE billing wire request and keeps refill and bonus balances separate", async () => {
  const monthlyEnd = "2026-11-01T00:00:00Z";
  const validityEnd = Date.parse("2027-01-01T00:00:00Z") / 1000;
  const bonusSoon = "2026-10-20T00:00:00Z";
  const bonusLater = "2026-10-25T00:00:00Z";
  const accounts = [
    {
      PackageName: "Monthly allowance",
      CycleStartTime: "2026-10-01T00:00:00Z",
      CycleEndTime: monthlyEnd,
      DeductionEndTime: validityEnd,
      CycleCapacitySize: 400,
      CycleCapacitySizePrecise: "500",
      CycleCapacityUsed: 10,
      CycleCapacityUsedPrecise: "12.34",
      CapacitySize: 9999,
      CapacityUsed: 999,
    },
    {
      PackageName: "Bonus later",
      CycleEndTime: bonusLater,
      DeductionEndTime: String(Date.parse(bonusLater) / 1000),
      CapacitySize: 50,
      CapacityUsed: 1,
    },
    {
      PackageName: "Bonus sooner",
      CycleEndTime: bonusSoon,
      DeductionEndTime: Date.parse(bonusSoon),
      CapacitySize: 20,
      CapacitySizePrecise: "25",
      CapacityUsed: 2,
      CapacityUsedPrecise: "5",
      CycleCapacitySize: 9999,
    },
  ];
  for (const credentials of [
    { accessToken: "test-access", apiKey: "unused-api-key" },
    { apiKey: "test-api-key" },
  ]) {
    let calls = 0;
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(url, "https://www.codebuddy.ai/v2/billing/meter/get-user-resource");
      assert.equal(init?.method, "POST");
      assert.equal(init?.body, "{}");
      const headers = new Headers(init?.headers);
      assert.equal(
        headers.get("Authorization"),
        `Bearer ${credentials.accessToken ?? credentials.apiKey}`
      );
      assert.equal(headers.get("Content-Type"), "application/json");
      assert.equal(headers.get("Accept"), "application/json");
      for (const [name, value] of Object.entries({
        // The billing endpoint still accepts (and the handler still sends) the
        // IDE identity; channel verification only gates chat completions.
        "User-Agent": "IDE/2.108.1 CodeBuddy/2.108.1",
        "X-Product": "SaaS",
        "X-IDE-Type": "IDE",
        "X-IDE-Name": "IDE",
        "x-requested-with": "XMLHttpRequest",
        "x-codebuddy-request": "1",
      })) {
        assert.equal(headers.get(name), value);
      }
      return jsonResponse({ code: 0, data: { Response: { Data: { Accounts: accounts } } } });
    };
    const result = await getUsageForProvider({ provider: "codebuddy-intl", ...credentials });
    assert.equal(calls, 1);
    assert.deepEqual(result, {
      plan: "Monthly allowance",
      quotas: {
        Monthly: {
          used: 12.34,
          total: 500,
          resetAt: new Date(monthlyEnd).toISOString(),
          unlimited: false,
        },
        "Bonus Pack 1": {
          used: 5,
          total: 25,
          resetAt: new Date(bonusSoon).toISOString(),
          unlimited: false,
        },
        "Bonus Pack 2": {
          used: 1,
          total: 50,
          resetAt: new Date(bonusLater).toISOString(),
          unlimited: false,
        },
      },
    });
  }
});

test("International usage distinguishes cadence, duplicate refills, reset encodings and default plan", async () => {
  const accounts = [
    {
      CycleStartTime: "2026-10-01T00:00:00Z",
      CycleEndTime: Date.parse("2026-10-02T00:00:00Z") / 1000,
      DeductionEndTime: "2027-01-01T00:00:00Z",
      CycleCapacitySize: 10,
    },
    {
      CycleStartTime: "2026-10-02T00:00:00Z",
      CycleEndTime: String(Date.parse("2026-10-03T00:00:00Z")),
      DeductionEndTime: "2027-01-01T00:00:00Z",
      CycleCapacitySize: 20,
    },
    {
      CycleStartTime: "2026-10-01T00:00:00Z",
      CycleEndTime: "2026-10-08T00:00:00Z",
      DeductionEndTime: "2027-01-01T00:00:00Z",
      CycleCapacitySize: 30,
    },
    {
      CapacitySizePrecise: "not-a-number",
      CapacityUsedPrecise: "not-a-number",
      CycleEndTime: "invalid",
    },
  ];
  globalThis.fetch = async () =>
    jsonResponse({ code: 0, data: { Response: { Data: { Accounts: accounts } } } });
  const result = await getCodeBuddyIntlUsage("test-access");
  assert.equal(result.plan, "CodeBuddy International");
  assert.deepEqual(result.quotas, {
    Daily: { used: 0, total: 10, resetAt: "2026-10-02T00:00:00.000Z", unlimited: false },
    "Daily 2": { used: 0, total: 20, resetAt: "2026-10-03T00:00:00.000Z", unlimited: false },
    Weekly: { used: 0, total: 30, resetAt: "2026-10-08T00:00:00.000Z", unlimited: false },
    "Bonus Pack 1": { used: 0, total: 0, resetAt: null, unlimited: false },
  });
});

test("International usage preserves CN's strict two-day refill boundary", async () => {
  const cycleEnd = Date.parse("2026-11-01T00:00:00Z");
  const twoDays = 2 * 24 * 60 * 60 * 1000;
  for (const [gap, name, used, total] of [
    [twoDays, "Bonus Pack 1", 1, 100],
    [twoDays + 1, "Monthly", 2, 200],
  ] as const) {
    globalThis.fetch = async () =>
      jsonResponse({
        code: 0,
        data: {
          Response: {
            Data: {
              Accounts: [
                {
                  CycleEndTime: cycleEnd,
                  DeductionEndTime: cycleEnd + gap,
                  CycleCapacitySize: 200,
                  CycleCapacityUsed: 2,
                  CapacitySize: 100,
                  CapacityUsed: 1,
                },
              ],
            },
          },
        },
      });
    assert.deepEqual((await getCodeBuddyIntlUsage("test-access")).quotas, {
      [name]: { used, total, resetAt: new Date(cycleEnd).toISOString(), unlimited: false },
    });
  }
});

test("International usage handles missing credentials, API errors, empty quotas, and sanitized failures", async () => {
  globalThis.fetch = async () => {
    throw new Error("fetch should not run without credentials");
  };
  assert.deepEqual(await getCodeBuddyIntlUsage(), {
    message: "CodeBuddy International credential not available.",
  });
  for (const status of [401, 403, 500]) {
    globalThis.fetch = async () => jsonResponse({}, status);
    assert.deepEqual(await getCodeBuddyIntlUsage("test-access"), {
      message:
        status === 500
          ? "CodeBuddy International quota API error (500)."
          : "CodeBuddy International credential invalid or expired.",
    });
  }
  for (const data of [
    {},
    { Response: { Data: { Accounts: [] } } },
    { Response: { Data: { Accounts: {} } } },
  ]) {
    globalThis.fetch = async () => jsonResponse({ code: 0, data });
    assert.deepEqual(await getCodeBuddyIntlUsage("test-access"), {
      message: "CodeBuddy International connected. No credit package found.",
    });
  }
  globalThis.fetch = async () => jsonResponse({ code: 123, msg: "quota unavailable" });
  assert.deepEqual(await getCodeBuddyIntlUsage("test-access"), {
    message: "CodeBuddy International quota error: quota unavailable",
  });
  globalThis.fetch = async () =>
    jsonResponse({ code: 123, msg: "Error: failure at /home/private/provider.ts:23:1" });
  assert.doesNotMatch(
    (await getCodeBuddyIntlUsage("test-access")).message ?? "",
    /\/home\/private/
  );
  globalThis.fetch = async () =>
    jsonResponse({ code: 123, msg: "failure\n/home/private/provider.ts:23:1" });
  assert.doesNotMatch(
    (await getCodeBuddyIntlUsage("test-access")).message ?? "",
    /\n|\/home\/private/
  );
  globalThis.fetch = async () =>
    jsonResponse({ code: 123, msg: "invalid Bearer test-access-value" });
  assert.doesNotMatch(
    (await getCodeBuddyIntlUsage("test-access")).message ?? "",
    /test-access-value/
  );
  globalThis.fetch = async () =>
    jsonResponse({ code: 0, data: { Response: { Data: { Accounts: [null] } } } });
  assert.deepEqual(await getCodeBuddyIntlUsage("test-access"), {
    message: "CodeBuddy International error: failed to fetch quota.",
  });
  globalThis.fetch = async () => {
    throw new Error("Error at /home/private/provider.ts:23:1");
  };
  assert.deepEqual(await getCodeBuddyIntlUsage("test-access"), {
    message: "CodeBuddy International error: failed to fetch quota.",
  });
  globalThis.fetch = async () =>
    new Response("not JSON", { headers: { "Content-Type": "application/json" } });
  assert.deepEqual(await getCodeBuddyIntlUsage("test-access"), {
    message: "CodeBuddy International error: failed to fetch quota.",
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Regression tests for reviewer round 2 (F1-F4).
// ────────────────────────────────────────────────────────────────────────────

/** Both system-prompt holders of an outbound OpenAI-shaped body. */
const systemHolders = (body: Record<string, unknown>) => ({
  top: body.system,
  message: (body.messages as Array<{ role?: unknown; content?: unknown }>).find(
    (message) => message.role === "system"
  )?.content,
});

test("International retry re-applies systemTransforms to the original body, never to a transformed one", async (t) => {
  // Keep the neutralizer's one-line warning out of the test output.
  t.mock.method(console, "warn", () => {});
  // Capture exactly what transformRequest returns so we can prove that
  // bodyFromResult() hands back a JSON-parsed CLONE, not the same object.
  const originalTransformRequest = CodeBuddyIntlExecutor.prototype.transformRequest;
  const returnedBodies: Record<string, unknown>[] = [];
  const submittedBodies: unknown[] = [];
  t.mock.method(
    CodeBuddyIntlExecutor.prototype,
    "transformRequest",
    function (this: CodeBuddyIntlExecutor, ...args: Parameters<typeof originalTransformRequest>) {
      submittedBodies.push(args[1]);
      const out = originalTransformRequest.apply(this, args) as Record<string, unknown>;
      returnedBodies.push(out);
      return out;
    }
  );

  for (const neutralize of [false, true]) {
    setNeutralizeEnv(neutralize ? "1" : undefined);
    returnedBodies.length = 0;
    setSystemTransformsConfig({
      providers: {
        "codebuddy-intl": {
          enabled: true,
          pipeline: [
            { kind: "replace_text", match: "AAA", replacement: "ZZZ", allOccurrences: true },
            { kind: "append_system_block", text: "FOOTER", idempotencyKey: "FOOTER" },
          ],
        },
      },
    });

    const requests: Record<string, unknown>[] = [];
    globalThis.fetch = async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return requests.length === 1
        ? jsonResponse({ msg: "sensitive content" }, 400)
        : jsonResponse({ choices: [] });
    };

    const prompt = "You are a coding agent. AAA";
    const input = {
      system: prompt,
      tools: [tool("Read a local file.")],
      messages: [
        { role: "system", content: prompt },
        { role: "user", content: "hi" },
      ],
    };
    const result = await executor.execute({
      model: "glm-5.2",
      body: input,
      stream: false,
      credentials: { accessToken: "test-access" },
      skipUpstreamRetry: true,
    });

    assert.equal(requests.length, 2, "a sensitive-content 400 must still retry once");
    const first = systemHolders(requests[0]);
    const second = systemHolders(requests[1]);
    // Byte-identical system prompts on both outbound attempts.
    assert.equal(
      JSON.stringify(second),
      JSON.stringify(first),
      `retry must replay the pipeline once, not twice (neutralize=${neutralize})`
    );
    if (neutralize) {
      assert.equal(first.top, neutralPrompt);
      assert.deepEqual(first.message, neutralPrompt);
      assert.ok(!JSON.stringify(first).includes("coding agent"));
    } else {
      assert.equal(first.top, "You are a coding agent. ZZZ\n\nFOOTER");
      assert.deepEqual(first.message, "You are a coding agent. ZZZ\n\nFOOTER");
      assert.equal(JSON.stringify(first).split("FOOTER").length - 1, 2);
    }

    // The retry body the executor submitted is the ORIGINAL body with tool
    // descriptions compacted, so the pipeline saw the original prompt again.
    const retried = returnedBodies[1];
    assert.equal(
      Object.hasOwn(
        (retried.tools as Array<{ function: Record<string, unknown> }>)[0].function,
        "description"
      ),
      false
    );
    // Request #2's transformRequest input still carries the UNTRANSFORMED prompt:
    // exactly one pipeline application happens per original prompt.
    assert.equal(
      (submittedBodies[1] as { messages: Array<{ content: unknown }> }).messages[0].content,
      prompt,
      `retry must be rebuilt from the original body (neutralize=${neutralize})`
    );
    assert.deepEqual(input.messages, [
      { role: "system", content: prompt },
      { role: "user", content: "hi" },
    ]);
    // bodyFromResult() re-parses the serialized wire body: a marker/WeakSet on
    // the object transformRequest returned cannot survive the retry hop.
    const executed = result instanceof Response ? null : result;
    assert.ok(executed);
    assert.notEqual(executed.transformedBody, returnedBodies[1], "wire body is a JSON clone");
    assert.equal(
      (executed.transformedBody as Record<string, unknown>).system,
      first.top,
      "the wire body carries exactly one pipeline application"
    );
  }
});

test("International retry keeps the first attempt's system prompts even if Settings change between attempts", async (t) => {
  t.mock.method(console, "warn", () => {});
  setNeutralizeEnv(undefined);
  const pipelineWith = (footer: string) => ({
    providers: {
      "codebuddy-intl": {
        enabled: true,
        pipeline: [{ kind: "append_system_block", text: footer, idempotencyKey: footer }],
      },
    },
  });
  setSystemTransformsConfig(pipelineWith("FIRST"));

  const requests: Record<string, unknown>[] = [];
  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    if (requests.length === 1) {
      // An operator edits Settings while the first request is in flight.
      setSystemTransformsConfig(pipelineWith("SECOND"));
      return jsonResponse({ msg: "sensitive content" }, 400);
    }
    return jsonResponse({ choices: [] });
  };

  const input = {
    system: "top",
    tools: [tool("Read a local file.")],
    messages: [
      { role: "system", content: "msg" },
      { role: "user", content: "hi" },
    ],
  };
  await executor.execute({
    model: "glm-5.2",
    body: input,
    stream: false,
    credentials: { accessToken: "test-access" },
    skipUpstreamRetry: true,
  });

  assert.equal(requests.length, 2, "a sensitive-content 400 must still retry once");
  const first = systemHolders(requests[0]);
  const second = systemHolders(requests[1]);
  assert.equal(first.top, "top\n\nFIRST");
  assert.equal(first.message, "msg\n\nFIRST");
  assert.equal(
    JSON.stringify(second),
    JSON.stringify(first),
    "a Settings change between attempts must not alter the retried system prompts"
  );
  resetSystemTransformsConfig();
});

test("International retry still compacts tools when the executor body arrives as a JSON string", async () => {
  setNeutralizeEnv(undefined);
  resetSystemTransformsConfig();
  const requests: Record<string, unknown>[] = [];
  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return requests.length === 1
      ? jsonResponse({ msg: "sensitive content" }, 400)
      : jsonResponse({ choices: [] });
  };
  const body = JSON.stringify({
    tools: [tool("Read a local file.")],
    messages: [
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
    ],
  });
  await executor.execute({
    model: "glm-5.2",
    body: body as unknown as Record<string, unknown>,
    stream: false,
    credentials: { accessToken: "test-access" },
    skipUpstreamRetry: true,
  });

  assert.equal(requests.length, 2, "a serialized body must still get the compacted retry");
  const retriedTool = (requests[1].tools as Array<{ function: Record<string, unknown> }>)[0];
  assert.equal(Object.hasOwn(retriedTool.function, "description"), false);
  assert.equal(systemHolders(requests[1]).message, "sys");
});

test("International serialized body gets the same object payload and system rewrite on first send and retry", async (t) => {
  t.mock.method(console, "warn", () => {});
  for (const env of [undefined, "1"]) {
    setNeutralizeEnv(env);
    setSystemTransformsConfig({
      providers: {
        "codebuddy-intl": {
          enabled: true,
          pipeline: [{ kind: "append_system_block", text: "FIRST", idempotencyKey: "FIRST" }],
        },
      },
    });
    const requests: unknown[] = [];
    globalThis.fetch = async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      if (requests.length === 1) {
        setSystemTransformsConfig({
          providers: {
            "codebuddy-intl": {
              enabled: true,
              pipeline: [{ kind: "append_system_block", text: "SECOND", idempotencyKey: "SECOND" }],
            },
          },
        });
        return jsonResponse({ msg: "sensitive content" }, 400);
      }
      return jsonResponse({ choices: [] });
    };
    const body = JSON.stringify({
      system: "top",
      tools: [tool("Read a local file.")],
      messages: [
        { role: "system", content: "msg" },
        { role: "user", content: "hi" },
      ],
    });
    await executor.execute({
      model: "glm-5.2",
      body: body as unknown as Record<string, unknown>,
      stream: false,
      credentials: { accessToken: "test-access" },
      skipUpstreamRetry: true,
    });
    assert.equal(requests.length, 2, `retry expected (env=${env})`);
    assert.equal(typeof requests[0], "object", `first send must be an object (env=${env})`);
    assert.equal(typeof requests[1], "object", `retry must be an object (env=${env})`);
    const first = systemHolders(requests[0] as Record<string, unknown>);
    const second = systemHolders(requests[1] as Record<string, unknown>);
    assert.equal(first.message, "msg\n\nFIRST", `first send rewritten (env=${env})`);
    assert.equal(JSON.stringify(second), JSON.stringify(first), `retry identical (env=${env})`);
    resetSystemTransformsConfig();
  }
  setNeutralizeEnv(undefined);
});

test("International interleaved executions on one executor keep independent snapshots", async (t) => {
  t.mock.method(console, "warn", () => {});
  const cfg = (text: string) => ({
    providers: {
      "codebuddy-intl": {
        enabled: true,
        pipeline: [{ kind: "append_system_block", text, idempotencyKey: text }],
      },
    },
  });
  for (const env of [undefined, "1"]) {
    setNeutralizeEnv(env);
    const seen: Record<string, string[]> = { A: [], B: [] };
    const gates: Record<string, () => void> = {};
    const hold = (id: string) => new Promise<void>((resolve) => (gates[id] = resolve));
    const holdA = hold("A");
    globalThis.fetch = async (_url, init) => {
      const payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const userMessage = (payload.messages as Array<{ role: string; content: unknown }>).find(
        (m) => m.role === "user"
      );
      const id = JSON.stringify(userMessage?.content ?? "").includes("A-hi") ? "A" : "B";
      seen[id].push(String(systemHolders(payload).message));
      if (id === "A" && seen.A.length === 1) {
        await holdA;
        return jsonResponse({ msg: "sensitive content" }, 400);
      }
      return jsonResponse({ choices: [] });
    };
    const mk = (id: string) => ({
      model: "glm-5.2",
      body: {
        tools: [tool("Read a local file.")],
        messages: [
          { role: "system", content: "msg" },
          { role: "user", content: `${id}-hi` },
        ],
      } as Record<string, unknown>,
      stream: false,
      credentials: { accessToken: "test-access" },
      skipUpstreamRetry: true,
    });
    setSystemTransformsConfig(cfg("AAA"));
    const runA = executor.execute(mk("A"));
    await new Promise((r) => setTimeout(r, 20));
    setSystemTransformsConfig(cfg("BBB"));
    await executor.execute(mk("B"));
    gates.A();
    await runA;
    assert.deepEqual(seen.A, ["msg\n\nAAA", "msg\n\nAAA"], `A pinned (env=${env})`);
    assert.deepEqual(seen.B, ["msg\n\nBBB"], `B uses its own (env=${env})`);
    resetSystemTransformsConfig();
  }
  setNeutralizeEnv(undefined);
});

test("International unconfigured executions allocate no per-call snapshot or callback", () => {
  resetSystemTransformsConfig();
  assert.strictEqual(
    snapshotCodeBuddyIntlTransforms(),
    snapshotCodeBuddyIntlTransforms(),
    "absent config must reuse one shared snapshot"
  );
});

test("International systemTransforms selects ops per holder from explicit targets", () => {
  const obfuscated = (text: string) => text.replace("secret", "s\u200decret");
  const cases = [
    {
      kind: "replace_text",
      op: (targets?: string[]) => ({
        kind: "replace_text",
        match: "AAA",
        replacement: "ZZZ",
        allOccurrences: true,
        ...(targets === undefined ? {} : { targets }),
      }),
      top: "AAA top",
      message: "AAA msg",
      topOut: "ZZZ top",
      messageOut: "ZZZ msg",
    },
    {
      kind: "replace_regex",
      op: (targets?: string[]) => ({
        kind: "replace_regex",
        pattern: "BBB",
        flags: "g",
        replacement: "YYY",
        ...(targets === undefined ? {} : { targets }),
      }),
      top: "BBB top",
      message: "BBB msg",
      topOut: "YYY top",
      messageOut: "YYY msg",
    },
    {
      kind: "obfuscate_words",
      op: (targets?: string[]) => ({
        kind: "obfuscate_words",
        words: ["secret"],
        ...(targets === undefined ? {} : { targets }),
      }),
      top: "secret top",
      message: "secret msg",
      topOut: obfuscated("secret top"),
      messageOut: obfuscated("secret msg"),
    },
  ];

  for (const testCase of cases) {
    const run = (targets?: string[]) => {
      setSystemTransformsConfig({
        providers: {
          "codebuddy-intl": { enabled: true, pipeline: [testCase.op(targets)] },
        },
      });
      const out = transform({
        system: testCase.top,
        messages: [
          { role: "system", content: testCase.message },
          { role: "user", content: "hi" },
        ],
      });
      return { top: out.system, message: systemHolders(out).message };
    };

    // No `targets` => both holders.
    assert.deepEqual(
      run(undefined),
      { top: testCase.topOut, message: testCase.messageOut },
      `${testCase.kind}: no targets must rewrite both holders`
    );
    // targets:["system"] => top-level holder only.
    assert.deepEqual(
      run(["system"]),
      { top: testCase.topOut, message: testCase.message },
      `${testCase.kind}: targets:["system"] must leave the message untouched`
    );
    // targets:["messages"] => messages[role=system] only.
    assert.deepEqual(
      run(["messages"]),
      { top: testCase.top, message: testCase.messageOut },
      `${testCase.kind}: targets:["messages"] must leave the top-level system untouched`
    );
    // Explicit targets that name neither holder select nothing.
    assert.deepEqual(run(["tools"]), { top: testCase.top, message: testCase.message });
    assert.deepEqual(run([]), { top: testCase.top, message: testCase.message });
    // A mixed list still selects only the named holder.
    assert.deepEqual(run(["tools", "messages"]), {
      top: testCase.top,
      message: testCase.messageOut,
    });
  }
});

test("International systemTransforms never mutates non-text content parts", () => {
  const image = { type: "image_url", image_url: { url: "x" }, text: "Token image" };
  const toolPart = { type: "tool_use", id: "tool-1", input: { q: "Token" } };
  const content = [
    { type: "text", text: "Token first" },
    image,
    { type: "text", text: "Token second" },
    toolPart,
  ];
  const before = structuredClone(content);
  const run = (pipeline: unknown[]) => {
    setSystemTransformsConfig({
      providers: { "codebuddy-intl": { enabled: true, pipeline } },
    });
    const out = transform({ messages: [{ role: "system", content }] });
    return (out.messages as Array<{ content: unknown[] }>)[0].content;
  };

  // obfuscate_words is the shared op that walks any block carrying `text`;
  // the adapter must keep it away from non-text parts.
  const obfuscated = run([{ kind: "obfuscate_words", words: ["Token"] }]);
  assert.equal(obfuscated.length, content.length, "part count and order must be preserved");
  assert.deepEqual(obfuscated[0], { type: "text", text: "T\u200doken first" });
  assert.deepEqual(obfuscated[2], { type: "text", text: "T\u200doken second" });
  assert.equal(JSON.stringify(obfuscated[1]), JSON.stringify(before[1]));
  assert.equal(JSON.stringify(obfuscated[3]), JSON.stringify(before[3]));
  assert.equal((obfuscated[1] as { type: string }).type, "image_url");
  assert.equal((obfuscated[3] as { type: string }).type, "tool_use");

  // Base text ops must not reach them either.
  const replaced = run([
    { kind: "replace_text", match: "Token", replacement: "T0KEN", allOccurrences: true },
  ]);
  assert.equal(replaced.length, content.length);
  assert.deepEqual(replaced[0], { type: "text", text: "T0KEN first" });
  assert.deepEqual(replaced[2], { type: "text", text: "T0KEN second" });
  assert.equal(JSON.stringify(replaced[1]), JSON.stringify(before[1]));
  assert.equal(JSON.stringify(replaced[3]), JSON.stringify(before[3]));

  // The caller's parts are never mutated, including the nested image_url object.
  assert.deepEqual(content, before);
});

test("International systemTransforms treats an empty string like an empty text block", () => {
  const body = () => ({
    system: "",
    messages: [
      { role: "system", content: [{ type: "text", text: "" }] },
      { role: "user", content: "hi" },
    ],
  });

  setSystemTransformsConfig({
    providers: {
      "codebuddy-intl": {
        enabled: true,
        pipeline: [{ kind: "replace_regex", pattern: "^$", replacement: "FILLED" }],
      },
    },
  });
  const filled = transform(body());
  assert.equal(filled.system, "FILLED");
  assert.deepEqual(systemHolders(filled).message, [{ type: "text", text: "FILLED" }]);

  for (const [kind, text] of [
    ["prepend_system_block", "PRE"],
    ["append_system_block", "POST"],
  ] as const) {
    setSystemTransformsConfig({
      providers: { "codebuddy-intl": { enabled: true, pipeline: [{ kind, text }] } },
    });
    const out = transform(body());
    // No leading/trailing "\n\n" separator from the empty original text.
    assert.equal(out.system, text, `${kind} on "" must not leave a separator`);
    assert.deepEqual(systemHolders(out).message, [{ type: "text", text }]);
  }

  // content === undefined stays untouched: the adapter must not invent a field.
  setSystemTransformsConfig({
    providers: {
      "codebuddy-intl": {
        enabled: true,
        pipeline: [{ kind: "append_system_block", text: "POST" }],
      },
    },
  });
  const withoutContent = applyCodeBuddyIntlSystemTransforms({
    system: "SYS",
    messages: [{ role: "system" }, { role: "user", content: "hi" }],
  });
  const message = (withoutContent.body.messages as Array<Record<string, unknown>>)[0];
  assert.equal(Object.hasOwn(message, "content"), false);
});
