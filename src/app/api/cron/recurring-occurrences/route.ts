import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED !== "true") {
    return NextResponse.json(
      { error: "Recurring occurrence generation is not enabled for this environment." },
      { status: 503 },
    );
  }
  const expectedSecret = process.env.RECURRING_TASKS_CRON_SECRET;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = expectedSecret ? `Bearer ${expectedSecret}` : "";
  if (!expected || !safeEqual(supplied, expected)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "The recurring task service is unavailable." },
      { status: 503 },
    );
  }
  const { data, error } = await admin.rpc(
    "generate_organisation_task_occurrences",
    { target_at: new Date().toISOString() },
  );
  if (error) {
    return NextResponse.json(
      { error: "Recurring task occurrences could not be generated." },
      { status: 500 },
    );
  }
  return NextResponse.json({
    generated: typeof data === "number" ? data : 0,
  });
}

function safeEqual(left: string, right: string) {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length &&
    timingSafeEqual(leftBytes, rightBytes);
}
