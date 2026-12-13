import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED !== "true") {
    return NextResponse.json({ error: "Personal reminders are not activated." }, { status: 503 });
  }
  const secret = process.env.TASK_REMINDERS_CRON_SECRET;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = secret ? `Bearer ${secret}` : "";
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "Reminder service unavailable." }, { status: 503 });
  const { data, error } = await admin.rpc("process_organisation_personal_reminders", {
    target_at: new Date().toISOString(),
  });
  if (error) return NextResponse.json({ error: "Personal reminders could not be processed." }, { status: 500 });
  return NextResponse.json({ processed: typeof data === "number" ? data : 0 }, { headers: { "Cache-Control": "no-store" } });
}
