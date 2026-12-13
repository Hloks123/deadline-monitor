import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { isValidTimeZone } from "@/lib/clientWorkApi";
import { authorizeTaskWorkspace } from "@/lib/taskWorkspaceServer";

export const dynamic = "force-dynamic";
const enabled = () => process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED === "true";
const unavailable = () => NextResponse.json({ error: "Personal reminders are not activated." }, { status: 503 });
const failure = () => NextResponse.json({ error: "Personal reminder operation failed." }, { status: 500 });
type Params = { params: Promise<{ taskId: string }> };
type Input = Record<string, unknown>;
const isRecord = (value: unknown): value is Input => typeof value === "object" && value !== null && !Array.isArray(value);
const validTitle = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value.trim().length <= 200;
const validDate = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value)) && Number.isFinite(Date.parse(value));
const validRule = (value: unknown) => value === "once" || value === "daily" || value === "weekly" || value === "monthly";

async function access(request: Request, params: Params["params"]) {
  const { taskId } = await params;
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result;
  return { context: result.context, taskId };
}

export async function GET(request: Request, { params }: Params) {
  if (!enabled()) return unavailable();
  const result = await access(request, params);
  if ("response" in result) return result.response;
  const { admin, membership, access: user } = result.context;
  const { data, error } = await admin.from("organisation_personal_task_reminders")
    .select("id,title,description,next_reminder_at,timezone,repeat_rule,status,created_at")
    .eq("organisation_id", membership.organisationId).eq("task_id", result.taskId)
    .eq("user_id", user.userId).neq("status", "deleted").order("next_reminder_at", { ascending: true }).limit(100);
  if (error) return failure();
  return NextResponse.json({ reminders: data ?? [] }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: Params) {
  if (!enabled()) return unavailable();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const result = await access(request, params);
  if ("response" in result) return result.response;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid reminder." }, { status: 400 }); }
  if (!isRecord(body) || !validTitle(body.title) || !validDate(body.nextReminderAt) ||
      !validRule(body.repeatRule) || typeof body.timezone !== "string" || !isValidTimeZone(body.timezone) ||
      (body.description !== undefined && (typeof body.description !== "string" || body.description.length > 1000))) {
    return NextResponse.json({ error: "Enter a title, valid date, time zone and repetition." }, { status: 400 });
  }
  const timestamp = Date.parse(body.nextReminderAt);
  if (timestamp < Date.now() - 60000 || timestamp > Date.now() + 5 * 365 * 86400000) {
    return NextResponse.json({ error: "Choose a future reminder within five years." }, { status: 400 });
  }
  const { admin, membership, access: user } = result.context;
  const { data, error } = await admin.from("organisation_personal_task_reminders").insert({
    organisation_id: membership.organisationId, task_id: result.taskId, user_id: user.userId,
    title: body.title.trim(), description: body.description ?? "", next_reminder_at: new Date(timestamp).toISOString(),
    timezone: body.timezone, repeat_rule: body.repeatRule,
  }).select("id,title,description,next_reminder_at,timezone,repeat_rule,status,created_at").single();
  if (error || !data) return failure();
  return NextResponse.json({ reminder: data }, { status: 201 });
}
