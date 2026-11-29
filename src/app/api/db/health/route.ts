import { NextResponse } from "next/server";
import { runManagedDbHealthCheck } from "@/lib/db/core";
import { isAuthenticated } from "@/shared/utils/apiAuth";
import { sanitizeErrorMessage } from "@omniroute/open-sse/utils/error";

export async function GET(request: Request) {
  if (!(await isAuthenticated(request))) {
    return NextResponse.json({ error: { message: "Authentication required" } }, { status: 401 });
  }

  try {
    // The dashboard health page polls this endpoint. `PRAGMA quick_check` scans the
    // whole database file synchronously (seconds on a large storage.sqlite) and used
    // to queue up faster than the event loop could drain, pegging the process at
    // 100% CPU. Keep the full scan opt-in via `?integrity=1` (explicit "check now")
    // and run only the cheap consistency checks on the polled path.
    const url = new URL(request.url);
    const runIntegrityCheck = url.searchParams.get("integrity") === "1";
    return NextResponse.json(
      runManagedDbHealthCheck({ autoRepair: false, skipIntegrityCheck: !runIntegrityCheck })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[API] DB health diagnosis failed:", message);
    return NextResponse.json(
      { error: { message: sanitizeErrorMessage(message) } },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  if (!(await isAuthenticated(request))) {
    return NextResponse.json({ error: { message: "Authentication required" } }, { status: 401 });
  }

  try {
    return NextResponse.json(runManagedDbHealthCheck({ autoRepair: true }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[API] DB health repair failed:", message);
    return NextResponse.json(
      { error: { message: sanitizeErrorMessage(message) } },
      { status: 500 }
    );
  }
}
