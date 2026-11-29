// `GET /api/usage/utilization` must not plot historical `*-disabled` windows.
//
// The first attempt at this filter was a runtime no-op: `getAggregatedSnapshots()`
// selected bare `window_key` while mapping `r.windowKey` (so the field was always
// undefined), and `aggregateBy=connection` returns `<provider>:<connectionId>` as the
// provider label. Both are pinned here against the real route handler and real SQLite.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-utilization-"));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.API_KEY_SECRET = process.env.API_KEY_SECRET || "utilization-test-secret";

const core = await import("../../src/lib/db/core.ts");
const quotaSnapshotsDb = await import("../../src/lib/db/quotaSnapshots.ts");
const route = await import("../../src/app/api/usage/utilization/route.ts");

test.beforeEach(() => {
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(TEST_DATA_DIR, { recursive: true });
});

test.after(() => {
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

const ENABLED = "gemini-4-neon-high";
const WEEKLY = "gemini_weekly";
const DISABLED = ["gemini-4-carbon-disabled", "gemini-4-neon-disabled"];

function seedSnapshots() {
  for (const provider of ["antigravity", "agy"] as const) {
    const windows: Array<[string, number, number]> = [
      [ENABLED, 80, 0],
      [WEEKLY, 60, 0],
      ...DISABLED.map((key) => [key, 0, 1] as [string, number, number]),
    ];
    for (const [windowKey, remaining, exhausted] of windows) {
      quotaSnapshotsDb.saveQuotaSnapshot({
        provider,
        connection_id: `${provider}-conn`,
        window_key: windowKey,
        remaining_percentage: remaining,
        is_exhausted: exhausted,
        next_reset_at: null,
        window_duration_ms: 3600000,
        raw_data: JSON.stringify({ seed: true }),
      });
    }
  }
}

async function fetchUtilization(aggregateBy: "provider" | "connection") {
  const response = await route.GET(
    new Request(`http://localhost/api/usage/utilization?range=1h&aggregateBy=${aggregateBy}`)
  );
  assert.equal(response.status, 200);
  return (await response.json()) as {
    data: Array<{ provider: string; windowKey: string; remainingPct: number }>;
  };
}

for (const aggregateBy of ["provider", "connection"] as const) {
  test(`aggregateBy=${aggregateBy}: disabled windows are hidden, legitimate windows stay`, async () => {
    seedSnapshots();

    const { data } = await fetchUtilization(aggregateBy);

    assert.ok(data.length > 0, "expected aggregated points");
    for (const point of data) {
      assert.ok(
        typeof point.windowKey === "string" && point.windowKey.length > 0,
        `windowKey must be populated (got ${String(point.windowKey)})`
      );
      assert.equal(
        DISABLED.includes(point.windowKey),
        false,
        `${point.windowKey} must not appear in utilization`
      );
    }

    const windowKeys = new Set(data.map((point) => point.windowKey));
    assert.ok(windowKeys.has(ENABLED), "enabled tier must stay");
    assert.ok(windowKeys.has(WEEKLY), "weekly window must stay");
  });
}
