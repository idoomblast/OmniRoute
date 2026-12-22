import test from "node:test";
import assert from "node:assert/strict";

import { selectAntigravityQuotaWindowNames } from "../../open-sse/services/antigravityQuotaFamily.ts";

test("public Gemini Flash scopes to the matching technical tiered quota window", () => {
  assert.deepEqual(
    selectAntigravityQuotaWindowNames(
      ["gemini-3.8-flash-tiered", "gemini-pro-agent"],
      "antigravity/gemini-3.8-flash"
    ),
    ["gemini-3.8-flash-tiered"]
  );
});

test("technical tiered Flash quota is retained alongside the Gemini family aggregate", () => {
  assert.deepEqual(
    selectAntigravityQuotaWindowNames(
      ["gemini-3.8-flash-tiered", "gemini-pro-agent", "gemini_weekly"],
      "gemini-3.8-flash"
    ),
    ["gemini-3.8-flash-tiered", "gemini_weekly"]
  );
});

test("an exact public Flash quota window still wins over the technical tiered alias", () => {
  assert.deepEqual(
    selectAntigravityQuotaWindowNames(
      ["gemini-3.8-flash", "gemini-3.8-flash-tiered", "gemini_weekly"],
      "antigravity/gemini-3.8-flash"
    ),
    ["gemini-3.8-flash", "gemini_weekly"]
  );
});

test("Gemini Helium rung scopes to its matching technical tiered quota window", () => {
  assert.deepEqual(
    selectAntigravityQuotaWindowNames(
      ["gemini-helium-tiered-xhigh", "gemini-4-hydrogen-tiered-xhigh", "gemini_weekly"],
      "antigravity/gemini-helium-xhigh"
    ),
    ["gemini-helium-tiered-xhigh", "gemini_weekly"]
  );
});

test("an exact Helium quota window still wins over its technical tiered alias", () => {
  assert.deepEqual(
    selectAntigravityQuotaWindowNames(
      ["gemini-helium-high", "gemini-helium-tiered-high", "gemini_weekly"],
      "gemini-helium-high"
    ),
    ["gemini-helium-high", "gemini_weekly"]
  );
});

test("Gemini 4 rung ids scope to their own tiered bucket without crossing families", () => {
  assert.deepEqual(
    selectAntigravityQuotaWindowNames(
      [
        "gemini-4-hydrogen-tiered-xhigh",
        "gemini-4-neon-tiered-xhigh",
        "gemini-helium-tiered-xhigh",
        "gemini_weekly",
      ],
      "antigravity/gemini-4-hydrogen-xhigh"
    ),
    ["gemini-4-hydrogen-tiered-xhigh", "gemini_weekly"]
  );
});
