import { NextResponse } from "next/server";
import { authorizeClientWork, isUuid } from "@/lib/clientWorkApi";
import { isRecord, readJson, requireSameOrigin, safeBackendFailure } from "@/lib/admin/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
const employeePerformanceSchemaTables = [
  "employee_departments",
  "employee_department_memberships",
  "employee_individual_targets",
  "employee_team_targets",
  "employee_team_target_assignments",
  "employee_department_targets",
  "employee_target_progress",
  "employee_attendance_records",
  "employee_attendance_corrections",
  "employee_performance_evidence",
] as const;
type AdminClient = NonNullable<ReturnType<typeof createAdminClient>>;

async function requireEmployeePerformanceSchema(
  admin: AdminClient,
  organisationId: string,
) {
  for (const table of employeePerformanceSchemaTables) {
    const { error } = await admin
      .from(table)
      .select("organisation_id")
      .eq("organisation_id", organisationId)
      .limit(0);
    if (!error) continue;

    const code = isRecord(error) && typeof error.code === "string" &&
      (/^[A-Z0-9]{5}$/.test(error.code) || /^PGRST\d{3}$/.test(error.code))
      ? error.code
      : "unknown";
    console.error("[Team Performance] schema preflight failed", { source: table, code });
    if (["42P01", "42703", "PGRST204", "PGRST205"].includes(code)) {
      return NextResponse.json({
        error: "Team Performance is not ready. Review and approve migration 20261212140000_employee_performance.sql, then apply and verify it in Development before using targets or attendance.",
        code: "TEAM_PERFORMANCE_SCHEMA_UNAVAILABLE",
        schemaReady: false,
      }, { status: 503 });
    }
    return safeBackendFailure();
  }
  return null;
}

async function requireActiveWorkspaceUsers(
  admin: AdminClient,
  organisationId: string,
  userIds: string[],
  allowedRoles: string[] = ["client_administrator", "client_user"],
) {
  const distinctUserIds = [...new Set(userIds)];
  if (!distinctUserIds.length) return null;
  const { data, error } = await admin
    .from("organisation_memberships")
    .select("user_id")
    .eq("organisation_id", organisationId)
    .eq("active", true)
    .in("role", allowedRoles)
    .in("user_id", distinctUserIds);
  if (error) return safeBackendFailure();
  const activeUserIds = new Set((data ?? []).map(({ user_id }) => user_id));
  if (distinctUserIds.some((userId) => !activeUserIds.has(userId))) {
    return NextResponse.json(
      { error: "Select active members of this Workspace only." },
      { status: 403 },
    );
  }
  return null;
}

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin, access } = authorization.context;
  const schemaResponse = await requireEmployeePerformanceSchema(admin, membership.organisationId);
  if (schemaResponse) return schemaResponse;

  const [
    departmentsResult,
    membershipsResult,
    individualsResult,
    teamsResult,
    departmentTargetsResult,
    attendanceResult,
    progressResult,
    teamAssignmentsResult,
    departmentMembershipsResult,
  ] = await Promise.all([
    admin.from("employee_departments").select("id,name,description,active").eq("organisation_id", membership.organisationId).order("name"),
    admin.from("organisation_memberships").select("user_id,role,active").eq("organisation_id", membership.organisationId).eq("active", true).in("role", ["client_administrator", "client_user"]),
    admin.from("employee_individual_targets").select("id,title,description,assigned_user_id,department_id,start_date,due_date,measurement_type,target_quantity,current_quantity,status,review_status,created_at").eq("organisation_id", membership.organisationId).order("due_date"),
    admin.from("employee_team_targets").select("id,team_name,title,description,responsible_user_id,start_date,due_date,target_deliverable,progress,status").eq("organisation_id", membership.organisationId).order("due_date"),
    admin.from("employee_department_targets").select("id,department_id,title,description,responsible_user_id,start_date,due_date,target_measurement,progress,status").eq("organisation_id", membership.organisationId).order("due_date"),
    admin.from("employee_attendance_records").select("id,user_id,attendance_date,attendance_category,leave_category,recorded_hours,notes,recorded_by,updated_at").eq("organisation_id", membership.organisationId).order("attendance_date", { ascending: false }).limit(200),
    admin.from("employee_target_progress").select("id,target_type,target_id,submitted_by,progress_note,completed_quantity,completed_milestones,evidence_description,review_status,reviewer_id,reviewed_at,review_note,created_at").eq("organisation_id", membership.organisationId).order("created_at", { ascending: false }).limit(500),
    admin.from("employee_team_target_assignments").select("target_id,assigned_user_id").eq("organisation_id", membership.organisationId),
    admin.from("employee_department_memberships").select("user_id,department_id,is_primary").eq("organisation_id", membership.organisationId),
  ]);
  if (
    departmentsResult.error ||
    membershipsResult.error ||
    individualsResult.error ||
    teamsResult.error ||
    departmentTargetsResult.error ||
    attendanceResult.error ||
    progressResult.error ||
    teamAssignmentsResult.error ||
    departmentMembershipsResult.error
  ) {
    return NextResponse.json(
      { error: "Team Performance data could not be loaded.", schemaReady: true },
      { status: 500 },
    );
  }

  const userIds = [
    ...new Set([
      ...(membershipsResult.data ?? []).map((row) => row.user_id),
      ...(attendanceResult.data ?? []).map((row) => row.user_id),
    ]),
  ];
  const { data: profiles } = userIds.length
    ? await admin.from("profiles").select("id,display_name").in("id", userIds)
    : { data: [] };
  const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile.display_name]));

  const allIndividuals = individualsResult.data ?? [];
  const individualVisible = membership.role === "client_administrator"
    ? allIndividuals
    : allIndividuals.filter((target) => target.assigned_user_id === access.userId);
  const attendanceVisible = membership.role === "client_administrator"
    ? (attendanceResult.data ?? [])
    : (attendanceResult.data ?? []).filter((row) => row.user_id === access.userId);

  const memberVisible = membership.role === "client_administrator";
  const visibleDepartmentIds = new Set(
    (departmentMembershipsResult.data ?? [])
      .filter((row) => memberVisible || row.user_id === access.userId)
      .map((row) => row.department_id),
  );
  return NextResponse.json({
    schemaReady: true,
    role: membership.role,
    employees: (membershipsResult.data ?? [])
      .filter((row) => memberVisible || row.user_id === access.userId)
      .map((row) => ({
      id: row.user_id,
      name: profileById.get(row.user_id) || "Workspace Member",
      role: row.role,
      active: row.active,
    })),
    departments: (departmentsResult.data ?? [])
      .filter((row) => memberVisible || visibleDepartmentIds.has(row.id)),
    individualTargets: individualVisible,
    teamTargets: membership.role === "client_administrator" ? (teamsResult.data ?? []) : [],
    departmentTargets: membership.role === "client_administrator" ? (departmentTargetsResult.data ?? []) : [],
    attendance: attendanceVisible,
    progress: membership.role === "client_administrator"
      ? (progressResult.data ?? [])
      : (progressResult.data ?? []).filter((row) => row.submitted_by === access.userId),
    teamAssignments: (teamAssignmentsResult.data ?? [])
      .filter((row) => memberVisible || row.assigned_user_id === access.userId),
    departmentMemberships: (departmentMembershipsResult.data ?? [])
      .filter((row) => memberVisible || row.user_id === access.userId),
  });
}

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readJson(request);
  if (!isRecord(body) || typeof body.action !== "string") {
    return NextResponse.json({ error: "Choose a valid Team Performance action." }, { status: 400 });
  }
  const authorization = await authorizeClientWork(request, body);
  if ("response" in authorization) return authorization.response;
  const { membership, admin, access } = authorization.context;
  const schemaResponse = await requireEmployeePerformanceSchema(admin, membership.organisationId);
  if (schemaResponse) return schemaResponse;

  if (body.action === "create_department") {
    if (membership.role !== "client_administrator") {
      return NextResponse.json({ error: "Only the Workspace Manager can create departments." }, { status: 403 });
    }
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 100) {
      return NextResponse.json({ error: "Enter a department name between 1 and 100 characters." }, { status: 400 });
    }
    const { data, error } = await admin
      .from("employee_departments")
      .insert({
        organisation_id: membership.organisationId,
        name: body.name.trim(),
        description: typeof body.description === "string" ? body.description.trim().slice(0, 1000) : "",
        created_by: access.userId,
      })
      .select("id,name,description,active")
      .single();
    if (error) return NextResponse.json({ error: "The department could not be created." }, { status: 500 });
    return NextResponse.json({ department: data }, { status: 201 });
  }

  if (body.action === "assign_department") {
    if (membership.role !== "client_administrator") {
      return NextResponse.json({ error: "Only the Workspace Manager can assign departments." }, { status: 403 });
    }
    if (typeof body.userId !== "string" || !isUuid(body.userId) ||
        typeof body.departmentId !== "string" || !isUuid(body.departmentId)) {
      return NextResponse.json({ error: "Choose an employee and department." }, { status: 400 });
    }
    const memberError = await requireActiveWorkspaceUsers(admin, membership.organisationId, [body.userId]);
    if (memberError) return memberError;
    if (body.primary === true) {
      await admin
        .from("employee_department_memberships")
        .update({ is_primary: false })
        .eq("organisation_id", membership.organisationId)
        .eq("user_id", body.userId)
        .eq("is_primary", true);
    }
    const { error } = await admin
      .from("employee_department_memberships")
      .upsert({
        organisation_id: membership.organisationId,
        user_id: body.userId,
        department_id: body.departmentId,
        is_primary: body.primary === true,
      }, { onConflict: "organisation_id,user_id,department_id" });
    if (error) return NextResponse.json({ error: "Department membership could not be saved." }, { status: 500 });
    return NextResponse.json({ status: "assigned" });
  }

  if (body.action === "create_individual_target") {
    if (membership.role !== "client_administrator") {
      return NextResponse.json({ error: "Only the Workspace Manager can create targets." }, { status: 403 });
    }
    if (
      typeof body.title !== "string" ||
      !body.title.trim() ||
      typeof body.assignedUserId !== "string" ||
      !isUuid(body.assignedUserId) ||
      typeof body.measurementType !== "string" ||
      !["quantity","percentage","milestone","deliverable"].includes(body.measurementType)
    ) {
      return NextResponse.json({ error: "Provide a target title, assigned employee and measurement type." }, { status: 400 });
    }
    const memberError = await requireActiveWorkspaceUsers(admin, membership.organisationId, [body.assignedUserId]);
    if (memberError) return memberError;
    const departmentId = typeof body.departmentId === "string" && isUuid(body.departmentId) ? body.departmentId : null;
    const { data, error } = await admin
      .from("employee_individual_targets")
      .insert({
        organisation_id: membership.organisationId,
        title: body.title.trim(),
        description: typeof body.description === "string" ? body.description.trim().slice(0, 2000) : "",
        assigned_user_id: body.assignedUserId,
        department_id: departmentId,
        start_date: typeof body.startDate === "string" ? body.startDate : null,
        due_date: typeof body.dueDate === "string" ? body.dueDate : null,
        measurement_type: body.measurementType,
        target_quantity: typeof body.targetQuantity === "number" ? body.targetQuantity : null,
        target_description: typeof body.targetDescription === "string" ? body.targetDescription.trim().slice(0, 1000) : "",
        created_by: access.userId,
      })
      .select("id,title,assigned_user_id,due_date,status,review_status")
      .single();
    if (error) return NextResponse.json({ error: "The individual target could not be created." }, { status: 500 });
    return NextResponse.json({ target: data }, { status: 201 });
  }

  if (body.action === "create_team_target") {
    if (membership.role !== "client_administrator") {
      return NextResponse.json({ error: "Only the Workspace Manager can create team targets." }, { status: 403 });
    }
    if (typeof body.teamName !== "string" || !body.teamName.trim() ||
        typeof body.title !== "string" || !body.title.trim() ||
        typeof body.responsibleUserId !== "string" || !isUuid(body.responsibleUserId)) {
      return NextResponse.json({ error: "Provide a team name, target title and responsible Manager." }, { status: 400 });
    }
    if (body.assignedUserIds !== undefined &&
        (!Array.isArray(body.assignedUserIds) || body.assignedUserIds.length > 100 ||
          body.assignedUserIds.some((id) => typeof id !== "string" || !isUuid(id)))) {
      return NextResponse.json({ error: "Choose valid Workspace members for this team target." }, { status: 400 });
    }
    const responsibleError = await requireActiveWorkspaceUsers(
      admin,
      membership.organisationId,
      [body.responsibleUserId],
      ["client_administrator"],
    );
    if (responsibleError) return responsibleError;
    const assignedUserIds = Array.isArray(body.assignedUserIds)
      ? [...new Set(body.assignedUserIds.filter((id): id is string => typeof id === "string"))]
      : [];
    const assignedMemberError = await requireActiveWorkspaceUsers(
      admin,
      membership.organisationId,
      assignedUserIds,
    );
    if (assignedMemberError) return assignedMemberError;
    const { data, error } = await admin
      .from("employee_team_targets")
      .insert({
        organisation_id: membership.organisationId,
        team_name: body.teamName.trim(),
        title: body.title.trim(),
        description: typeof body.description === "string" ? body.description.trim().slice(0, 2000) : "",
        responsible_user_id: body.responsibleUserId,
        start_date: typeof body.startDate === "string" ? body.startDate : null,
        due_date: typeof body.dueDate === "string" ? body.dueDate : null,
        target_deliverable: typeof body.targetDeliverable === "string" ? body.targetDeliverable.trim().slice(0, 1000) : "",
        created_by: access.userId,
      })
      .select("id,team_name,title,responsible_user_id,due_date,status")
      .single();
    if (error) return NextResponse.json({ error: "The team target could not be created." }, { status: 500 });
    if (assignedUserIds.length) {
      const { error: assignmentsError } = await admin
        .from("employee_team_target_assignments")
        .insert(assignedUserIds.map((assignedUserId) => ({
          organisation_id: membership.organisationId,
          target_id: data.id,
          assigned_user_id: assignedUserId,
        })));
      if (assignmentsError) return NextResponse.json({ error: "The team target was created but assignments could not be saved." }, { status: 500 });
    }
    return NextResponse.json({ target: data }, { status: 201 });
  }

  if (body.action === "create_department_target") {
    if (membership.role !== "client_administrator") {
      return NextResponse.json({ error: "Only the Workspace Manager can create departmental targets." }, { status: 403 });
    }
    if (typeof body.departmentId !== "string" || !isUuid(body.departmentId) ||
        typeof body.title !== "string" || !body.title.trim() ||
        typeof body.responsibleUserId !== "string" || !isUuid(body.responsibleUserId)) {
      return NextResponse.json({ error: "Provide a department, target title and responsible Manager." }, { status: 400 });
    }
    const responsibleError = await requireActiveWorkspaceUsers(
      admin,
      membership.organisationId,
      [body.responsibleUserId],
      ["client_administrator"],
    );
    if (responsibleError) return responsibleError;
    const { data, error } = await admin
      .from("employee_department_targets")
      .insert({
        organisation_id: membership.organisationId,
        department_id: body.departmentId,
        title: body.title.trim(),
        description: typeof body.description === "string" ? body.description.trim().slice(0, 2000) : "",
        responsible_user_id: body.responsibleUserId,
        start_date: typeof body.startDate === "string" ? body.startDate : null,
        due_date: typeof body.dueDate === "string" ? body.dueDate : null,
        target_measurement: typeof body.targetMeasurement === "string" ? body.targetMeasurement.trim().slice(0, 1000) : "",
        created_by: access.userId,
      })
      .select("id,department_id,title,responsible_user_id,due_date,status")
      .single();
    if (error) return NextResponse.json({ error: "The departmental target could not be created." }, { status: 500 });
    return NextResponse.json({ target: data }, { status: 201 });
  }

  if (body.action === "record_attendance") {
    if (membership.role !== "client_administrator") {
      return NextResponse.json({ error: "Only the Workspace Manager can record attendance." }, { status: 403 });
    }
    if (typeof body.assignedUserId !== "string" || !isUuid(body.assignedUserId) ||
        typeof body.attendanceDate !== "string" ||
        typeof body.attendanceCategory !== "string" ||
        !["present","absent","leave","remote","late","half_day"].includes(body.attendanceCategory)) {
      return NextResponse.json({ error: "Provide an employee, date and attendance category." }, { status: 400 });
    }
    const memberError = await requireActiveWorkspaceUsers(admin, membership.organisationId, [body.assignedUserId]);
    if (memberError) return memberError;
    const { data, error } = await admin
      .from("employee_attendance_records")
      .insert({
        organisation_id: membership.organisationId,
        user_id: body.assignedUserId,
        attendance_date: body.attendanceDate,
        attendance_category: body.attendanceCategory,
        leave_category: typeof body.leaveCategory === "string" ? body.leaveCategory : null,
        recorded_hours: typeof body.recordedHours === "number" ? body.recordedHours : null,
        notes: typeof body.notes === "string" ? body.notes.trim().slice(0, 1000) : "",
        recorded_by: access.userId,
      })
      .select("id,user_id,attendance_date,attendance_category,recorded_hours")
      .single();
    if (error) return NextResponse.json({ error: "The attendance record could not be saved." }, { status: 500 });
    return NextResponse.json({ attendance: data }, { status: 201 });
  }

  if (body.action === "submit_progress") {
    if (typeof body.targetType !== "string" ||
        !["individual","team","department"].includes(body.targetType) ||
        typeof body.targetId !== "string" || !isUuid(body.targetId)) {
      return NextResponse.json({ error: "Choose a valid target." }, { status: 400 });
    }
    if (membership.role !== "client_administrator") {
      if (body.targetType === "individual") {
        const { data: owned, error: ownedError } = await admin
          .from("employee_individual_targets")
          .select("id")
          .eq("organisation_id", membership.organisationId)
          .eq("id", body.targetId)
          .eq("assigned_user_id", access.userId)
          .maybeSingle();
        if (ownedError) return NextResponse.json({ error: "Target ownership could not be verified." }, { status: 500 });
        if (!owned) return NextResponse.json({ error: "You can submit progress only for your own targets." }, { status: 403 });
      } else {
        return NextResponse.json({ error: "Members cannot submit progress for team or departmental targets." }, { status: 403 });
      }
    }
    const { data, error } = await admin
      .from("employee_target_progress")
      .insert({
        organisation_id: membership.organisationId,
        target_type: body.targetType,
        target_id: body.targetId,
        submitted_by: access.userId,
        progress_note: typeof body.progressNote === "string" ? body.progressNote.trim().slice(0, 2000) : "",
        completed_quantity: typeof body.completedQuantity === "number" ? body.completedQuantity : null,
        completed_milestones: typeof body.completedMilestones === "number" ? body.completedMilestones : null,
        evidence_description: typeof body.evidenceDescription === "string" ? body.evidenceDescription.trim().slice(0, 1000) : "",
      })
      .select("id,target_type,target_id,review_status,created_at")
      .single();
    if (error) return NextResponse.json({ error: "Progress could not be submitted." }, { status: 500 });
    return NextResponse.json({ progress: data }, { status: 201 });
  }

  if (body.action === "review_progress") {
    if (membership.role !== "client_administrator") {
      return NextResponse.json({ error: "Only the Workspace Manager can review progress." }, { status: 403 });
    }
    if (typeof body.progressId !== "string" || !isUuid(body.progressId) ||
        typeof body.reviewStatus !== "string" ||
        !["approved","clarification_requested","rejected"].includes(body.reviewStatus)) {
      return NextResponse.json({ error: "Choose progress and a valid review status." }, { status: 400 });
    }
    const { error } = await admin
      .from("employee_target_progress")
      .update({
        review_status: body.reviewStatus,
        reviewer_id: access.userId,
        reviewed_at: new Date().toISOString(),
        review_note: typeof body.reviewNote === "string" ? body.reviewNote.trim().slice(0, 2000) : "",
      })
      .eq("organisation_id", membership.organisationId)
      .eq("id", body.progressId);
    if (error) return NextResponse.json({ error: "The progress review could not be saved." }, { status: 500 });
    return NextResponse.json({ status: "reviewed" });
  }

  return NextResponse.json({ error: "Unsupported Team Performance action." }, { status: 400 });
}
