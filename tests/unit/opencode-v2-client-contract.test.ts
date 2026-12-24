/**
 * OpenCode CLI 2.x client contract.
 *
 * The CLI line moved from the 1.x `opencode-ai` npm package to `@opencode/cli` (2.x).
 * Two behaviors the upstream still validates on gated free-tier requests:
 *   1. User-Agent may be the 2.x shape `opencode/latest/<x.y.z>/cli` (accepted since the
 *      version gate only needs an OpenCode client >= 1.17).
 *   2. The `ses_` id's 12-hex time part must decode to the client's descending counter
 *      window (`0xFC0–0xFFF`); a shape-valid but foreign id is re-minted.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_OPENCODE_USER_AGENT,
  OPENCODE_SESSION_PATTERN,
  OPENCODE_SESSION_TIME_PART_PATTERN,
  forwardOpencodeClientHeaders,
  isValidOpencodeSessionValue,
  satisfiesOpencodeUserAgentContract,
} from "../../open-sse/utils/opencodeHeaders.ts";
import { OPENCODE_CLI_VERSION_FALLBACK } from "../../open-sse/utils/opencodeCliVersion.ts";

test("the live CLI pin is the 2.x @opencode/cli line", () => {
  assert.match(OPENCODE_CLI_VERSION_FALLBACK, /^2\./);
  assert.equal(DEFAULT_OPENCODE_USER_AGENT, `opencode/${OPENCODE_CLI_VERSION_FALLBACK}`);
});

test("a v2 CLI user-agent satisfies the contract", () => {
  assert.equal(satisfiesOpencodeUserAgentContract("opencode/latest/2.6.7/cli"), true);
  assert.equal(satisfiesOpencodeUserAgentContract("opencode/2.6.7"), true);
  assert.equal(satisfiesOpencodeUserAgentContract("opencode/1.19.6"), true);
});

test("a synthesized session id carries the accepted descending counter window", () => {
  const headers: Record<string, string> = {};
  forwardOpencodeClientHeaders(
    headers,
    {},
    {
      cliDefaults: {
        userAgent: DEFAULT_OPENCODE_USER_AGENT,
        client: "cli",
        project: "global",
      },
      sessionBody: { model: "mimo-v2.6-flash-free", messages: [{ role: "user", content: "hi" }] },
      reencodeSession: true,
    }
  );
  const session = headers["x-opencode-session"] ?? "";
  assert.match(session, OPENCODE_SESSION_PATTERN);
  assert.match(session.slice(4, 16), OPENCODE_SESSION_TIME_PART_PATTERN);
  assert.equal(isValidOpencodeSessionValue(session), session);
});

test("a shape-valid foreign session is re-minted on a gated request", () => {
  const foreign = "ses_0123456789abABCDEFGHIJKLMN";
  assert.equal(isValidOpencodeSessionValue(foreign), undefined);

  const headers: Record<string, string> = { "x-opencode-session": foreign };
  forwardOpencodeClientHeaders(
    headers,
    {},
    {
      cliDefaults: {
        userAgent: DEFAULT_OPENCODE_USER_AGENT,
        client: "cli",
        project: "global",
      },
      sessionBody: { model: "mimo-v2.6-flash-free", messages: [{ role: "user", content: "hi" }] },
      reencodeSession: true,
    }
  );
  assert.notEqual(headers["x-opencode-session"], foreign);
  assert.match(headers["x-opencode-session"].slice(4, 16), OPENCODE_SESSION_TIME_PART_PATTERN);
});

test("an ungated request keeps a client session verbatim even with a foreign counter", () => {
  const foreign = "ses_0123456789abABCDEFGHIJKLMN";
  const headers: Record<string, string> = { "x-opencode-session": foreign };
  forwardOpencodeClientHeaders(
    headers,
    {},
    {
      cliDefaults: {
        userAgent: DEFAULT_OPENCODE_USER_AGENT,
        client: "cli",
        project: "global",
      },
      sessionBody: { model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }] },
      reencodeSession: false,
    }
  );
  assert.equal(headers["x-opencode-session"], foreign);
});
