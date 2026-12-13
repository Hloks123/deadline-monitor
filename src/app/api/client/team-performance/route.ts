import { NextResponse } from "next/server";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { getClientWorkspaceMemberships } from "@/lib/clientWorkspaceAuthorization";
import { isRecord, safeBackendFailure } from "@/lib/admin/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  type TeamPerformanceMember,
  type TeamPerformanceRecord,
  type TeamPerformanceWorkspace,
  canViewTeamPerformanceMember,
  getTeamPerformanceWorkspaceScope,
  mergeLinkedTeamPerformanceRecords,
  teamPerformanceDateKey,
} from "@/lib/teamPerformance";

export const dynamic = "force-dynamic";
const pageSize = 500;

function isMissingTable(error: unknown) {
  if (!isRecord(error)) return false;
  return error.code === "42P01" || error.code === "PGRST205";
}

function queryFailure(source: string, error: unknown) {
  const code = isRecord(error) && typeof error.code === "string" && /^[A-Z0-9]{5}$/.test(error.code)
    ? error.code
    : "unknown";
  console.error("Team Performance data source failed", { source, code });
  return NextResponse.json(
    {
      error: `Team Performance could not be loaded (${source}/${code}).`,
      diagnostic: { source, code },
    },
    { status: 503 },
  );
}

async function loadPages<T>(
  loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<{ data: T[] | null; error: unknown }> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await loadPage(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return { data: rows, error: null };
  }
}

export async function GET(request: Request) {
  const session = await createClient();
  const access = await getWorkspaceAccess(session);
  if (access.status !== "authorized") {
    return access.status === "unavailable"
      ? safeBackendFailure()
      : NextResponse.json(
          { error: "Sign in with an active Workspace account to continue." },
          { status: access.status === "unauthenticated" ? 401 : 403 },
        );
  }

  const memberships = getClientWorkspaceMemberships(access);
  const scope = getTeamPerformanceWorkspaceScope(memberships);
  const role = scope.role;
  const allowedIds = new Set(scope.workspaceIds);
  const managerWorkspaceIds = new Set(scope.managerWorkspaceIds);
  if (allowedIds.size === 0) {
    return NextResponse.json({ error: "You are not authorised to access Team Performance." }, { status: 403 });
  }

  const requestedIds = new URL(request.url).searchParams.getAll("workspace");
  if (requestedIds.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
    return NextResponse.json({ error: "Choose valid Workspaces." }, { status: 400 });
  }
  const distinctRequestedIds = [...new Set(requestedIds)];
  if (distinctRequestedIds.some((id) => !allowedIds.has(id))) {
    return NextResponse.json({ error: "You are not authorised to report on one or more selected Workspaces." }, { status: 403 });
  }
  const selectedIds = distinctRequestedIds.length
    ? distinctRequestedIds
    : [...allowedIds];

  const admin = createAdminClient();
  if (!admin) return safeBackendFailure();

  const { data: organisations, error: organisationsError } = await admin
    .from("organisations")
    .select("id,name")
    .in("id", selectedIds);
  if (organisationsError) return queryFailure("workspaces", organisationsError);
  const workspaceById = new Map<string, TeamPerformanceWorkspace>(
    (organisations ?? []).map((item) => [item.id, { id: item.id, name: item.name }]),
  );
  if (selectedIds.some((id) => !workspaceById.has(id))) {
    return NextResponse.json({ error: "Selected Workspace details could not be verified." }, { status: 503 });
  }
  const workspaces = selectedIds.map((id) => workspaceById.get(id)!);

  const membersResult = await loadPages((from, to) => admin
    .from("organisation_memberships")
    .select("organisation_id,user_id,role")
    .in("organisation_id", selectedIds)
    .eq("active", true)
    .in("role", ["client_administrator", "client_user"])
    .order("organisation_id")
    .order("user_id")
    .range(from, to));
  if (membersResult.error) return queryFailure("memberships", membersResult.error);
  const visibleMemberships = (membersResult.data ?? []).filter((item) =>
    canViewTeamPerformanceMember(
      managerWorkspaceIds,
      item.organisation_id,
      item.user_id,
      access.userId,
    )
  );
  const visibleUserIds = [...new Set(visibleMemberships.map((item) => item.user_id))];
  const profilesResult = visibleUserIds.length
    ? await loadPages((from, to) => admin
        .from("profiles")
        .select("id,display_name")
        .in("id", visibleUserIds)
        .order("id")
        .range(from, to))
    : { data: [], error: null };
  if (profilesResult.error) return queryFailure("member profiles", profilesResult.error);
  const profileNames = new Map((profilesResult.data ?? []).map((profile) => [profile.id, profile.display_name]));
  const members: TeamPerformanceMember[] = visibleMemberships.map((item) => ({
    id: item.user_id,
    name: profileNames.get(item.user_id) || "Workspace Member",
    workspaceId: item.organisation_id,
    role: item.role,
    departmentIds: [],
    departmentNames: [],
  }));
  const memberByWorkspaceAndId = new Map(
    members.map((member) => [`${member.workspaceId}:${member.id}`, member]),
  );

  const taskResults = await Promise.all(selectedIds.map((workspaceId) =>
    loadPages((from, to) => {
      let query = admin.from("organisation_tasks")
        .select("id,organisation_id,created_by,assigned_to,title,status,due_date,priority,progress_percent,response_note,created_at")
        .eq("organisation_id", workspaceId)
        .order("created_at", { ascending: false })
        .range(from, to);
      if (!managerWorkspaceIds.has(workspaceId)) query = query.eq("assigned_to", access.userId);
      return query;
    }),
  ));
  const taskFailure = taskResults.find((result) => result.error)?.error;
  if (taskFailure) return queryFailure("assigned tasks", taskFailure);

  const taskRows = taskResults.flatMap((result) => result.data ?? []);
  const taskIds = [...new Set(taskRows.map((task) => task.id))];
  let taskEvidenceReady = true;
  let taskHistoryReady = true;
  const activityResult = taskIds.length
    ? await loadPages((from, to) => admin.from("organisation_task_workspace_activity")
        .select("task_id,event_type,details,created_at")
        .in("task_id", taskIds)
        .in("event_type", ["completed", "status_changed"])
        .order("created_at", { ascending: false })
        .range(from, to))
    : { data: [], error: null };
  if (activityResult.error) {
    if (!isMissingTable(activityResult.error)) return queryFailure("task history", activityResult.error);
    taskHistoryReady = false;
  }

  const completionByTaskId = new Map<string, string>();
  const startByTaskId = new Map<string, string>();
  for (const activity of activityResult.data ?? []) {
    if (activity.event_type === "completed" && !completionByTaskId.has(activity.task_id)) {
      const completionDate = teamPerformanceDateKey(activity.created_at);
      if (completionDate) completionByTaskId.set(activity.task_id, completionDate);
    }
    const details = isRecord(activity.details) ? activity.details : {};
    if (
      activity.event_type === "status_changed" &&
      details.status === "in_progress"
    ) {
      const startDate = teamPerformanceDateKey(activity.created_at);
      if (startDate) startByTaskId.set(activity.task_id, startDate);
    }
  }

  const proofSubmissionsResult = taskIds.length
    ? await loadPages((from, to) => admin.from("organisation_task_proof_submissions")
        .select("id,organisation_id,task_id,status,created_at")
        .in("organisation_id", selectedIds)
        .in("task_id", taskIds)
        .order("created_at", { ascending: false })
        .range(from, to))
    : { data: [], error: null };
  if (proofSubmissionsResult.error) {
    if (!isMissingTable(proofSubmissionsResult.error)) return queryFailure("task proof submissions", proofSubmissionsResult.error);
    taskEvidenceReady = false;
  }
  const proofSubmissions = proofSubmissionsResult.data ?? [];
  const proofSubmissionIds = [...new Set(proofSubmissions.map(({ id }) => id))];
  const proofFilesResult = proofSubmissionIds.length
    ? await loadPages((from, to) => admin.from("organisation_task_proof_files")
        .select("submission_id")
        .in("submission_id", proofSubmissionIds)
        .order("submission_id")
        .range(from, to))
    : { data: [], error: null };
  if (proofFilesResult.error) {
    if (!isMissingTable(proofFilesResult.error)) return queryFailure("task proof files", proofFilesResult.error);
    taskEvidenceReady = false;
  }
  const proofFileCountBySubmission = new Map<string, number>();
  for (const file of proofFilesResult.data ?? []) {
    proofFileCountBySubmission.set(
      file.submission_id,
      (proofFileCountBySubmission.get(file.submission_id) ?? 0) + 1,
    );
  }
  const latestProofByTask = new Map<string, (typeof proofSubmissions)[number]>();
  for (const submission of proofSubmissions) {
    if (!latestProofByTask.has(`${submission.organisation_id}:${submission.task_id}`)) {
      latestProofByTask.set(`${submission.organisation_id}:${submission.task_id}`, submission);
    }
  }

  const records: TeamPerformanceRecord[] = taskRows.flatMap((task) => {
    const workspace = workspaceById.get(task.organisation_id);
    if (!workspace) return [];
    const member = memberByWorkspaceAndId.get(`${task.organisation_id}:${task.assigned_to}`);
    const responseNoteRecorded = typeof task.response_note === "string" && task.response_note.trim().length > 0;
    const proof = latestProofByTask.get(`${task.organisation_id}:${task.id}`);
    const proofFileCount = proof ? proofFileCountBySubmission.get(proof.id) ?? 0 : 0;
    return [{
      identity: `${task.organisation_id}:task:${task.id}`,
      id: task.id,
      workspaceId: task.organisation_id,
      workspaceName: workspace.name,
      type: "task" as const,
      title: task.title,
      status: task.status,
      memberIds: member ? [member.id] : [],
      memberNames: member ? [member.name] : [],
      memberRoles: member ? [{ memberId: member.id, role: member.role }] : [],
      departmentIds: member?.departmentIds ?? [],
      departmentNames: member?.departmentNames ?? [],
      team: null,
      targetDate: task.due_date,
      completionDate: completionByTaskId.get(task.id) ?? null,
      progress: typeof task.progress_percent === "number" ? task.progress_percent : null,
      priority: task.priority,
      assignmentDate: teamPerformanceDateKey(task.created_at),
      startDate: startByTaskId.get(task.id) ?? null,
      reviewStatus: proof?.status ?? null,
      evidenceReferences: [
        ...(responseNoteRecorded ? ["Task response note recorded"] : []),
        ...(proof ? [`Proof ${proof.status}`] : []),
        ...(proofFileCount ? [`${proofFileCount} proof file${proofFileCount === 1 ? "" : "s"} attached`] : []),
      ],
    }];
  });

  let recurringTasksReady = true;
  const [occurrencesResult, responsiblePeopleResult] = await Promise.all([
    loadPages((from, to) => admin.from("organisation_task_occurrences")
      .select("id,organisation_id,recurring_task_id,scheduled_for,timezone,owner_responsible_person_id,status,started_at,completed_at,completion_evidence")
      .in("organisation_id", selectedIds)
      .order("scheduled_for", { ascending: false })
      .range(from, to)),
    loadPages((from, to) => admin.from("responsible_people")
      .select("id,organisation_id,profile_id")
      .in("organisation_id", selectedIds)
      .order("created_at", { ascending: false })
      .range(from, to)),
  ]);
  if (responsiblePeopleResult.error) return queryFailure("responsible people", responsiblePeopleResult.error);
  const responsibleProfileByKey = new Map(
    (responsiblePeopleResult.data ?? []).map((person) => [
      `${person.organisation_id}:${person.id}`,
      person.profile_id,
    ]),
  );
  if (occurrencesResult.error) {
    if (!isMissingTable(occurrencesResult.error)) return queryFailure("recurring task occurrences", occurrencesResult.error);
    recurringTasksReady = false;
  } else {
    const occurrenceRows = occurrencesResult.data ?? [];
    const recurringTaskIds = [...new Set(occurrenceRows.map((item) => item.recurring_task_id))];
    const recurringDefinitionsResult = recurringTaskIds.length
      ? await loadPages((from, to) => admin.from("organisation_recurring_tasks")
          .select("id,organisation_id,name,priority")
          .in("organisation_id", selectedIds)
          .in("id", recurringTaskIds)
          .range(from, to))
      : { data: [], error: null };
    if (recurringDefinitionsResult.error) {
      if (!isMissingTable(recurringDefinitionsResult.error)) return queryFailure("recurring task definitions", recurringDefinitionsResult.error);
      recurringTasksReady = false;
    } else {
      const definitions = new Map(
        (recurringDefinitionsResult.data ?? []).map((item) => [
          `${item.organisation_id}:${item.id}`,
          item,
        ]),
      );
      for (const occurrence of occurrenceRows) {
        const workspace = workspaceById.get(occurrence.organisation_id);
        const definition = definitions.get(`${occurrence.organisation_id}:${occurrence.recurring_task_id}`);
        const profileId = occurrence.owner_responsible_person_id
          ? responsibleProfileByKey.get(`${occurrence.organisation_id}:${occurrence.owner_responsible_person_id}`)
          : null;
        const member = profileId
          ? memberByWorkspaceAndId.get(`${occurrence.organisation_id}:${profileId}`)
          : null;
        if (!workspace || !definition || !member) continue;
        if (!canViewTeamPerformanceMember(managerWorkspaceIds, occurrence.organisation_id, member.id, access.userId)) continue;
        records.push({
          identity: `${occurrence.organisation_id}:recurring_task:${occurrence.id}`,
          id: occurrence.id,
          workspaceId: occurrence.organisation_id,
          workspaceName: workspace.name,
          type: "recurring_task",
          title: definition.name,
          status: occurrence.status,
          memberIds: [member.id],
          memberNames: [member.name],
          memberRoles: [{ memberId: member.id, role: member.role }],
          departmentIds: member.departmentIds,
          departmentNames: member.departmentNames,
          team: null,
          targetDate: occurrence.scheduled_for,
          completionDate: teamPerformanceDateKey(occurrence.completed_at, occurrence.timezone),
          progress: occurrence.status === "completed" ? 100 : null,
          priority: definition.priority,
          assignmentDate: null,
          startDate: teamPerformanceDateKey(occurrence.started_at, occurrence.timezone),
          evidenceReferences: occurrence.completion_evidence
            ? ["Occurrence completion evidence recorded"]
            : [],
        });
      }
    }
  }

  let checklistsReady = true;
  const runsResult = await loadPages((from, to) => admin.from("organisation_checklist_runs")
    .select("id,organisation_id,template_name,scheduled_for,assigned_to_responsible_person_id")
    .in("organisation_id", selectedIds)
    .order("scheduled_for", { ascending: false })
    .range(from, to));
  if (runsResult.error) {
    if (!isMissingTable(runsResult.error)) return queryFailure("checklist runs", runsResult.error);
    checklistsReady = false;
  } else {
    const runRows = runsResult.data ?? [];
    const runIds = runRows.map(({ id }) => id);
    const checklistItemsResult = runIds.length
      ? await loadPages((from, to) => admin.from("organisation_checklist_run_items")
          .select("id,organisation_id,run_id,title,responsible_person_id,target_date,status,priority,completed_at,created_at,completion_evidence")
          .in("organisation_id", selectedIds)
          .in("run_id", runIds)
          .order("created_at", { ascending: false })
          .range(from, to))
      : { data: [], error: null };
    if (checklistItemsResult.error) {
      if (!isMissingTable(checklistItemsResult.error)) return queryFailure("checklist items", checklistItemsResult.error);
      checklistsReady = false;
    } else {
      const runByKey = new Map(
        runRows.map((run) => [`${run.organisation_id}:${run.id}`, run]),
      );
      for (const item of checklistItemsResult.data ?? []) {
        const run = runByKey.get(`${item.organisation_id}:${item.run_id}`);
        const workspace = workspaceById.get(item.organisation_id);
        const personId = item.responsible_person_id ?? run?.assigned_to_responsible_person_id;
        const profileId = personId
          ? responsibleProfileByKey.get(`${item.organisation_id}:${personId}`)
          : null;
        const member = profileId
          ? memberByWorkspaceAndId.get(`${item.organisation_id}:${profileId}`)
          : null;
        if (!run || !workspace || !member) continue;
        if (!canViewTeamPerformanceMember(managerWorkspaceIds, item.organisation_id, member.id, access.userId)) continue;
        records.push({
          identity: `${item.organisation_id}:checklist:${item.id}`,
          id: item.id,
          workspaceId: item.organisation_id,
          workspaceName: workspace.name,
          type: "checklist",
          title: `${run.template_name}: ${item.title}`,
          status: item.status,
          memberIds: [member.id],
          memberNames: [member.name],
          memberRoles: [{ memberId: member.id, role: member.role }],
          departmentIds: member.departmentIds,
          departmentNames: member.departmentNames,
          team: null,
          targetDate: item.target_date ?? run.scheduled_for,
          completionDate: teamPerformanceDateKey(item.completed_at),
          progress: item.status === "Completed" ? 100 : null,
          priority: item.priority,
          assignmentDate: teamPerformanceDateKey(item.created_at),
          startDate: null,
          evidenceReferences: item.completion_evidence
            ? ["Checklist completion evidence recorded"]
            : [],
        });
      }
    }
  }

  let taskChecklistPackagesReady = true;
  const taskChecklistPackagesResult = await loadPages((from, to) => admin.from("organisation_task_workspace_checklists")
    .select("id,organisation_id,task_id,title,target_date,responsible_person_ids")
    .in("organisation_id", selectedIds)
    .order("created_at", { ascending: false })
    .range(from, to));
  if (taskChecklistPackagesResult.error) {
    if (!isMissingTable(taskChecklistPackagesResult.error)) return queryFailure("task checklist packages", taskChecklistPackagesResult.error);
    taskChecklistPackagesReady = false;
  } else {
    const packages = taskChecklistPackagesResult.data ?? [];
    const checklistIds = packages.map(({ id }) => id);
    const packageStepsResult = checklistIds.length
      ? await loadPages((from, to) => admin.from("organisation_task_workspace_checklist_package_steps")
          .select("id,organisation_id,task_id,checklist_id,title,deadline,status,completed_at,created_at")
          .in("organisation_id", selectedIds)
          .in("checklist_id", checklistIds)
          .order("created_at", { ascending: false })
          .range(from, to))
      : { data: [], error: null };
    if (packageStepsResult.error) {
      if (!isMissingTable(packageStepsResult.error)) return queryFailure("task checklist steps", packageStepsResult.error);
      taskChecklistPackagesReady = false;
    } else {
      const packageByKey = new Map(
        packages.map((item) => [`${item.organisation_id}:${item.id}`, item]),
      );
      const taskMemberByKey = new Map(
        taskRows.map((task) => [
          `${task.organisation_id}:${task.id}`,
          memberByWorkspaceAndId.get(`${task.organisation_id}:${task.assigned_to}`),
        ]),
      );
      for (const step of packageStepsResult.data ?? []) {
        const checklist = packageByKey.get(`${step.organisation_id}:${step.checklist_id}`);
        const workspace = workspaceById.get(step.organisation_id);
        if (!checklist || !workspace) continue;
        const responsiblePersonIds = Array.isArray(checklist.responsible_person_ids)
          ? checklist.responsible_person_ids.filter((id): id is string => typeof id === "string")
          : [];
        const assignedIds = responsiblePersonIds.length
          ? responsiblePersonIds
          : [taskMemberByKey.get(`${step.organisation_id}:${step.task_id}`)?.id ?? ""];
        const assignedMembers = [...new Set(assignedIds)]
          .filter((id) =>
            id && canViewTeamPerformanceMember(managerWorkspaceIds, step.organisation_id, id, access.userId)
          )
          .flatMap((id) => {
            const member = memberByWorkspaceAndId.get(`${step.organisation_id}:${id}`);
            return member ? [member] : [];
          });
        if (!managerWorkspaceIds.has(step.organisation_id) && assignedMembers.length === 0) continue;
        records.push({
          identity: `${step.organisation_id}:checklist:${step.id}`,
          id: step.id,
          workspaceId: step.organisation_id,
          workspaceName: workspace.name,
          type: "checklist",
          title: `${checklist.title}: ${step.title}`,
          status: step.status,
          memberIds: assignedMembers.map((member) => member.id),
          memberNames: assignedMembers.map((member) => member.name),
          memberRoles: assignedMembers.map((member) => ({ memberId: member.id, role: member.role })),
          departmentIds: [...new Set(assignedMembers.flatMap((member) => member.departmentIds))],
          departmentNames: [...new Set(assignedMembers.flatMap((member) => member.departmentNames))],
          team: null,
          targetDate: step.deadline,
          completionDate: teamPerformanceDateKey(step.completed_at),
          progress: step.status === "Completed" ? 100 : null,
          assignmentDate: teamPerformanceDateKey(step.created_at),
          startDate: null,
          evidenceReferences: [],
        });
      }
    }
  }

  let workTrackerReady = true;
  const [actionsResult, assignmentsResult] = await Promise.all([
    loadPages((from, to) => admin.from("organisation_work_tracker_actions")
      .select("id,organisation_id,workstream,title,target_date,actual_completion,status,progress_percent,priority,date_assigned,linked_task_id,document_link,review_required")
      .in("organisation_id", selectedIds)
      .order("created_at", { ascending: false })
      .range(from, to)),
    loadPages((from, to) => admin.from("organisation_work_tracker_assignments")
      .select("organisation_id,action_id,assigned_user_id,assigned_date,completed_date")
      .in("organisation_id", selectedIds)
      .order("assigned_date", { ascending: false })
      .range(from, to)),
  ]);
  if (actionsResult.error || assignmentsResult.error) {
    const errors = [actionsResult.error, assignmentsResult.error].filter(Boolean);
    const failure = errors.find((error) => !isMissingTable(error));
    if (failure) return queryFailure("Work Tracker records", failure);
    workTrackerReady = false;
  } else {
    const assignmentsByAction = new Map<string, string[]>();
    for (const assignment of assignmentsResult.data ?? []) {
      const key = `${assignment.organisation_id}:${assignment.action_id}`;
      const assigned = assignmentsByAction.get(key) ?? [];
      assigned.push(assignment.assigned_user_id);
      assignmentsByAction.set(key, assigned);
    }
    for (const action of actionsResult.data ?? []) {
      const workspace = workspaceById.get(action.organisation_id);
      if (!workspace) continue;
      const key = `${action.organisation_id}:${action.id}`;
      const workspaceAssignments = (assignmentsResult.data ?? []).filter((assignment) =>
        assignment.organisation_id === action.organisation_id &&
        assignment.action_id === action.id
      );
      const memberIds = [...new Set(assignmentsByAction.get(key) ?? [])]
        .filter((id) =>
          canViewTeamPerformanceMember(managerWorkspaceIds, action.organisation_id, id, access.userId)
        );
      if (!managerWorkspaceIds.has(action.organisation_id) && memberIds.length === 0) continue;
      const assignedMembers = memberIds.flatMap((id) => {
        const member = memberByWorkspaceAndId.get(`${action.organisation_id}:${id}`);
        return member ? [member] : [];
      });
      records.push({
        identity: `${action.organisation_id}:work_tracker:${action.id}`,
        id: action.id,
        workspaceId: action.organisation_id,
        workspaceName: workspace.name,
        type: "work_tracker",
        title: action.title,
        status: action.status,
        memberIds: assignedMembers.map((member) => member.id),
        memberNames: assignedMembers.map((member) => member.name),
        memberRoles: assignedMembers.map((member) => ({ memberId: member.id, role: member.role })),
        departmentIds: [...new Set(assignedMembers.flatMap((member) => member.departmentIds))],
        departmentNames: [...new Set(assignedMembers.flatMap((member) => member.departmentNames))],
        team: action.workstream,
        targetDate: action.target_date,
        completionDate: action.actual_completion,
        progress: action.progress_percent,
        priority: action.priority,
        assignmentDate: workspaceAssignments
          .map(({ assigned_date }) => assigned_date)
          .filter((value): value is string => Boolean(value))
          .sort()[0] ?? action.date_assigned,
        startDate: null,
        linkedTaskId: action.linked_task_id,
        sourceTypes: action.linked_task_id ? ["task", "work_tracker"] : ["work_tracker"],
        reviewStatus: action.review_required ? "review_required" : null,
        evidenceReferences: action.document_link ? ["Work Tracker document linked"] : [],
      });
    }
  }

  let schemaReady = true;
  let targetProgressReady = true;
  let attendanceCorrectionsReady = true;
  let memberDepartmentIds = new Set<string>();
  const departmentsResult = await loadPages((from, to) => admin
    .from("employee_departments")
    .select("id,organisation_id,name,active")
    .in("organisation_id", selectedIds)
    .order("name")
    .range(from, to));
  const departments = departmentsResult.data;
  const departmentsError = departmentsResult.error;
  if (departmentsError) {
    if (isMissingTable(departmentsError)) {
      schemaReady = false;
    } else {
      return queryFailure("departments", departmentsError);
    }
  } else {
    const departmentMembersResult = await loadPages((from, to) => admin
      .from("employee_department_memberships")
      .select("organisation_id,user_id,department_id")
      .in("organisation_id", selectedIds)
      .order("department_id")
      .range(from, to));
    const departmentMembers = departmentMembersResult.data;
    const departmentMembersError = departmentMembersResult.error;
    if (departmentMembersError) return queryFailure("department memberships", departmentMembersError);
    memberDepartmentIds = new Set(
      (departmentMembers ?? [])
        .filter((assignment) =>
          !managerWorkspaceIds.has(assignment.organisation_id) &&
          assignment.user_id === access.userId
        )
        .map((assignment) => `${assignment.organisation_id}:${assignment.department_id}`),
    );
    const departmentNameByKey = new Map(
      (departments ?? []).map((department) => [`${department.organisation_id}:${department.id}`, department.name]),
    );
    for (const assignment of departmentMembers ?? []) {
      if (
        !managerWorkspaceIds.has(assignment.organisation_id) &&
        assignment.user_id !== access.userId
      ) continue;
      const member = memberByWorkspaceAndId.get(`${assignment.organisation_id}:${assignment.user_id}`);
      const name = departmentNameByKey.get(`${assignment.organisation_id}:${assignment.department_id}`);
      if (member && name && !member.departmentIds.includes(assignment.department_id)) {
        member.departmentIds.push(assignment.department_id);
        member.departmentNames.push(name);
      }
    }
    for (const record of records) {
      if (record.type === "task" && record.memberIds.length === 1) {
        const member = memberByWorkspaceAndId.get(`${record.workspaceId}:${record.memberIds[0]}`);
        record.departmentIds = member?.departmentIds ?? [];
        record.departmentNames = member?.departmentNames ?? [];
      }
    }

    const targetsResults = await Promise.all([
      loadPages((from, to) => admin.from("employee_individual_targets")
        .select("id,organisation_id,title,assigned_user_id,department_id,due_date,start_date,completion_date,status,review_status,current_quantity,target_quantity,measurement_type")
        .in("organisation_id", selectedIds)
        .order("created_at", { ascending: false })
        .range(from, to)),
      loadPages((from, to) => admin.from("employee_team_targets")
        .select("id,organisation_id,team_name,title,start_date,due_date,status,progress,responsible_user_id")
        .in("organisation_id", selectedIds)
        .order("created_at", { ascending: false })
        .range(from, to)),
      loadPages((from, to) => admin.from("employee_team_target_assignments")
        .select("organisation_id,target_id,assigned_user_id")
        .in("organisation_id", selectedIds)
        .order("created_at", { ascending: false })
        .range(from, to)),
      loadPages((from, to) => admin.from("employee_department_targets")
        .select("id,organisation_id,department_id,title,start_date,due_date,status,progress")
        .in("organisation_id", selectedIds)
        .order("created_at", { ascending: false })
        .range(from, to)),
      loadPages((from, to) => admin.from("employee_attendance_records")
        .select("id,organisation_id,user_id,attendance_date,attendance_category")
        .in("organisation_id", selectedIds)
        .order("attendance_date", { ascending: false })
        .range(from, to)),
    ]);
    const targetFailure = targetsResults.find((result) => result.error)?.error;
    if (targetFailure) return queryFailure("targets and attendance", targetFailure);
    const targetIds = [...new Set([
      ...(targetsResults[0].data ?? []).map(({ id }) => id),
      ...(targetsResults[1].data ?? []).map(({ id }) => id),
      ...(targetsResults[3].data ?? []).map(({ id }) => id),
    ])];
    const targetProgressResult = targetIds.length
      ? await loadPages((from, to) => admin.from("employee_target_progress")
          .select("id,organisation_id,target_id,review_status,evidence_description,evidence_document_id,created_at")
          .in("organisation_id", selectedIds)
          .in("target_id", targetIds)
          .order("created_at", { ascending: false })
          .range(from, to))
      : { data: [], error: null };
    if (targetProgressResult.error) {
      if (!isMissingTable(targetProgressResult.error)) return queryFailure("target progress history", targetProgressResult.error);
      targetProgressReady = false;
    }
    const progressByTarget = new Map<string, {
      review_status: string;
      evidence_description: string;
      evidence_document_id: string | null;
    }>();
    for (const progress of targetProgressResult.data ?? []) {
      const key = `${progress.organisation_id}:${progress.target_id}`;
      if (!progressByTarget.has(key)) progressByTarget.set(key, progress);
    }
    const attendanceRows = targetsResults[4].data ?? [];
    const attendanceIds = attendanceRows.map(({ id }) => id);
    const attendanceCorrectionsResult = attendanceIds.length
      ? await loadPages((from, to) => admin.from("employee_attendance_corrections")
          .select("id,organisation_id,attendance_record_id,status,created_at")
          .in("organisation_id", selectedIds)
          .in("attendance_record_id", attendanceIds)
          .order("created_at", { ascending: false })
          .range(from, to))
      : { data: [], error: null };
    if (attendanceCorrectionsResult.error) {
      if (!isMissingTable(attendanceCorrectionsResult.error)) return queryFailure("attendance corrections", attendanceCorrectionsResult.error);
      attendanceCorrectionsReady = false;
    }
    const latestCorrectionByAttendance = new Map<string, string>();
    for (const correction of attendanceCorrectionsResult.data ?? []) {
      const key = `${correction.organisation_id}:${correction.attendance_record_id}`;
      if (!latestCorrectionByAttendance.has(key)) {
        latestCorrectionByAttendance.set(key, correction.status);
      }
    }

    for (const target of targetsResults[0].data ?? []) {
      if (!canViewTeamPerformanceMember(
        managerWorkspaceIds,
        target.organisation_id,
        target.assigned_user_id,
        access.userId,
      )) continue;
      const workspace = workspaceById.get(target.organisation_id);
      const member = memberByWorkspaceAndId.get(`${target.organisation_id}:${target.assigned_user_id}`);
      if (!workspace || !member) continue;
      const departmentName = target.department_id
        ? departmentNameByKey.get(`${target.organisation_id}:${target.department_id}`) ?? null
        : null;
      const latestProgress = progressByTarget.get(`${target.organisation_id}:${target.id}`);
      records.push({
        identity: `${target.organisation_id}:individual_target:${target.id}`,
        id: target.id,
        workspaceId: target.organisation_id,
        workspaceName: workspace.name,
        type: "individual_target",
        title: target.title,
        status: target.status,
        memberIds: [member.id],
        memberNames: [member.name],
        memberRoles: [{ memberId: member.id, role: member.role }],
        departmentIds: target.department_id ? [target.department_id] : [],
        departmentNames: departmentName ? [departmentName] : [],
        team: null,
        targetDate: target.due_date,
        completionDate: target.completion_date,
        progress: target.target_quantity && target.target_quantity > 0
          ? Math.min(100, Math.round((Number(target.current_quantity ?? 0) / Number(target.target_quantity)) * 100))
          : null,
        startDate: target.start_date,
        reviewStatus: latestProgress?.review_status ?? target.review_status,
        evidenceReferences: latestProgress &&
          (latestProgress.evidence_description.trim() || latestProgress.evidence_document_id)
          ? ["Target progress evidence recorded"]
          : [],
        currentQuantity: target.current_quantity === null ? null : Number(target.current_quantity),
        targetQuantity: target.target_quantity === null ? null : Number(target.target_quantity),
        measurementType: target.measurement_type,
      });
    }

    const assignmentsByTarget = new Map<string, string[]>();
    for (const assignment of targetsResults[2].data ?? []) {
      const key = `${assignment.organisation_id}:${assignment.target_id}`;
      assignmentsByTarget.set(key, [...(assignmentsByTarget.get(key) ?? []), assignment.assigned_user_id]);
    }
    for (const target of targetsResults[1].data ?? []) {
      const workspace = workspaceById.get(target.organisation_id);
      if (!workspace) continue;
      const memberIds = [...new Set([
        target.responsible_user_id,
        ...(assignmentsByTarget.get(`${target.organisation_id}:${target.id}`) ?? []),
      ])]
        .filter((id) =>
          canViewTeamPerformanceMember(managerWorkspaceIds, target.organisation_id, id, access.userId)
        );
      if (!managerWorkspaceIds.has(target.organisation_id) && memberIds.length === 0) continue;
      const assignedMembers = memberIds.flatMap((id) => {
        const member = memberByWorkspaceAndId.get(`${target.organisation_id}:${id}`);
        return member ? [member] : [];
      });
      const latestProgress = progressByTarget.get(`${target.organisation_id}:${target.id}`);
      records.push({
        identity: `${target.organisation_id}:team_target:${target.id}`,
        id: target.id,
        workspaceId: target.organisation_id,
        workspaceName: workspace.name,
        type: "team_target",
        title: target.title,
        status: target.status,
        memberIds: assignedMembers.map((member) => member.id),
        memberNames: assignedMembers.map((member) => member.name),
        memberRoles: assignedMembers.map((member) => ({ memberId: member.id, role: member.role })),
        departmentIds: [...new Set(assignedMembers.flatMap((member) => member.departmentIds))],
        departmentNames: [...new Set(assignedMembers.flatMap((member) => member.departmentNames))],
        team: target.team_name,
        targetDate: target.due_date,
        completionDate: null,
        progress: target.progress,
        startDate: target.start_date,
        reviewStatus: latestProgress?.review_status ?? null,
        evidenceReferences: latestProgress &&
          (latestProgress.evidence_description.trim() || latestProgress.evidence_document_id)
          ? ["Target progress evidence recorded"]
          : [],
      });
    }
    for (const target of targetsResults[3].data ?? []) {
      const workspace = workspaceById.get(target.organisation_id);
      if (!workspace) continue;
      const departmentName = departmentNameByKey.get(`${target.organisation_id}:${target.department_id}`) ?? null;
      if (!managerWorkspaceIds.has(target.organisation_id) && !memberDepartmentIds.has(`${target.organisation_id}:${target.department_id}`)) continue;
      const assignedMembers = visibleMemberships.filter((member) =>
        member.organisation_id === target.organisation_id &&
        canViewTeamPerformanceMember(
          managerWorkspaceIds,
          target.organisation_id,
          member.user_id,
          access.userId,
        ) &&
        (departmentMembers ?? []).some((assignment) =>
          assignment.organisation_id === target.organisation_id &&
          assignment.department_id === target.department_id &&
          assignment.user_id === member.user_id,
        ),
      );
      const latestProgress = progressByTarget.get(`${target.organisation_id}:${target.id}`);
      records.push({
        identity: `${target.organisation_id}:department_target:${target.id}`,
        id: target.id,
        workspaceId: target.organisation_id,
        workspaceName: workspace.name,
        type: "department_target",
        title: target.title,
        status: target.status,
        memberIds: assignedMembers.map((member) => member.user_id),
        memberNames: assignedMembers.map((member) => profileNames.get(member.user_id) || "Workspace Member"),
        memberRoles: assignedMembers.map((member) => ({ memberId: member.user_id, role: member.role })),
        departmentIds: [target.department_id],
        departmentNames: departmentName ? [departmentName] : [],
        team: null,
        targetDate: target.due_date,
        completionDate: null,
        progress: target.progress,
        startDate: target.start_date,
        reviewStatus: latestProgress?.review_status ?? null,
        evidenceReferences: latestProgress &&
          (latestProgress.evidence_description.trim() || latestProgress.evidence_document_id)
          ? ["Target progress evidence recorded"]
          : [],
      });
    }
    for (const attendance of targetsResults[4].data ?? []) {
      if (!canViewTeamPerformanceMember(
        managerWorkspaceIds,
        attendance.organisation_id,
        attendance.user_id,
        access.userId,
      )) continue;
      const workspace = workspaceById.get(attendance.organisation_id);
      const member = memberByWorkspaceAndId.get(`${attendance.organisation_id}:${attendance.user_id}`);
      if (!workspace || !member) continue;
      records.push({
        identity: `${attendance.organisation_id}:attendance:${attendance.id}`,
        id: attendance.id,
        workspaceId: attendance.organisation_id,
        workspaceName: workspace.name,
        type: "attendance",
        title: "Attendance",
        status: attendance.attendance_category,
        memberIds: [member.id],
        memberNames: [member.name],
        memberRoles: [{ memberId: member.id, role: member.role }],
        departmentIds: member.departmentIds,
        departmentNames: member.departmentNames,
        team: null,
        targetDate: attendance.attendance_date,
        completionDate: attendance.attendance_date,
        progress: null,
        reviewStatus: latestCorrectionByAttendance.get(`${attendance.organisation_id}:${attendance.id}`) ?? null,
      });
    }
  }

  return NextResponse.json({
    role,
    currentUserId: access.userId,
    managedWorkspaceIds: [...managerWorkspaceIds],
    workspaces,
    members,
    departments: schemaReady
      ? (departments ?? []).filter((department) =>
          department.active &&
          (managerWorkspaceIds.has(department.organisation_id) ||
            memberDepartmentIds.has(`${department.organisation_id}:${department.id}`)),
        )
        .map((department) => ({
          id: department.id,
          name: department.name,
          workspaceId: department.organisation_id,
        }))
      : [],
    records: mergeLinkedTeamPerformanceRecords(records),
    schemaReady,
    workTrackerReady,
    readiness: {
      recurringTasks: recurringTasksReady,
      checklistRuns: checklistsReady,
      taskChecklistPackages: taskChecklistPackagesReady,
      targets: schemaReady,
      attendance: schemaReady,
      attendanceCorrections: schemaReady && attendanceCorrectionsReady,
      workTracker: workTrackerReady,
      taskEvidence: taskEvidenceReady,
      taskHistory: taskHistoryReady,
      targetProgress: schemaReady && targetProgressReady,
    },
  }, { headers: { "Cache-Control": "no-store" } });
}
