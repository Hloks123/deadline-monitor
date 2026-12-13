import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { isUuid, isValidTimeZone } from "@/lib/clientWorkApi";
import { authorizeTaskWorkspace } from "@/lib/taskWorkspaceServer";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ taskId: string; reminderId: string }> };
const unavailable = () => NextResponse.json({ error: "Personal reminders are not activated." }, { status: 503 });
const failure = () => NextResponse.json({ error: "Personal reminder operation failed." }, { status: 500 });
async function owner(request: Request, params: Params["params"]) {
  const { taskId, reminderId } = await params;
  if (!isUuid(reminderId)) return { response: NextResponse.json({ error: "Reminder not found." }, { status: 404 }) };
  const auth = await authorizeTaskWorkspace(request, taskId);
  if ("response" in auth) return auth;
  return { context: auth.context, taskId, reminderId };
}
export async function PATCH(request: Request, { params }: Params) {
  if (process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED !== "true") return unavailable();
  const originError = requireSameOrigin(request); if (originError) return originError;
  const result = await owner(request, params); if ("response" in result) return result.response;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid update." }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Invalid update." }, { status: 400 });
  const input = body as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  if (input.status !== undefined) {
    if (input.status !== "active" && input.status !== "stopped") return NextResponse.json({ error: "Invalid status." }, { status: 400 });
    patch.status = input.status;
  }
  if (input.title !== undefined) {
    if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 200) return NextResponse.json({ error: "Invalid title." }, { status: 400 });
    patch.title = input.title.trim();
  }
  if (input.description !== undefined) {
    if (typeof input.description !== "string" || input.description.length > 1000) return NextResponse.json({ error: "Invalid description." }, { status: 400 });
    patch.description = input.description;
  }
  if (input.repeatRule !== undefined) {
    if (!["once", "daily", "weekly", "monthly"].includes(String(input.repeatRule))) return NextResponse.json({ error: "Invalid repetition." }, { status: 400 });
    patch.repeat_rule = input.repeatRule;
  }
  if (input.timezone !== undefined) {
    if (typeof input.timezone !== "string" || !isValidTimeZone(input.timezone)) return NextResponse.json({ error: "Invalid time zone." }, { status: 400 });
    patch.timezone = input.timezone;
  }
  if (input.nextReminderAt !== undefined) {
    if (typeof input.nextReminderAt !== "string") return NextResponse.json({ error: "Invalid date." }, { status: 400 });
    const date = Date.parse(input.nextReminderAt);
    if (!Number.isFinite(date) || date < Date.now() - 60000 || date > Date.now() + 5 * 365 * 86400000) return NextResponse.json({ error: "Invalid reminder date." }, { status: 400 });
    patch.next_reminder_at = new Date(date).toISOString();
  }
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: "No changes provided." }, { status: 400 });
  patch.updated_at = new Date().toISOString();
  const { admin, membership, access } = result.context;
  const { data, error } = await admin.from("organisation_personal_task_reminders").update(patch)
    .eq("id", result.reminderId).eq("organisation_id", membership.organisationId)
    .eq("task_id", result.taskId).eq("user_id", access.userId).neq("status", "deleted")
    .select("id,title,description,next_reminder_at,timezone,repeat_rule,status,created_at").maybeSingle();
  if (error) return failure();
  if (!data) return NextResponse.json({ error: "Reminder not found." }, { status: 404 });
  return NextResponse.json({ reminder: data });
}
export async function DELETE(request: Request, { params }: Params) {
  if (process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED !== "true") return unavailable();
  const originError = requireSameOrigin(request); if (originError) return originError;
  const result = await owner(request, params); if ("response" in result) return result.response;
  const { admin, membership, access } = result.context;
  const { data, error } = await admin.from("organisation_personal_task_reminders").update({ status: "deleted", updated_at: new Date().toISOString() })
    .eq("id", result.reminderId).eq("organisation_id", membership.organisationId)
    .eq("task_id", result.taskId).eq("user_id", access.userId).neq("status", "deleted").select("id").maybeSingle();
  if (error) return failure();
  if (!data) return NextResponse.json({ error: "Reminder not found." }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
