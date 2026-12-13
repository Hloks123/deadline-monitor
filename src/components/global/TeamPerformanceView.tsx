"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import WorkspacesNavigationShell from "@/components/navigation/WorkspacesNavigationShell";
import {
  exportClientReport,
  type ClientReportFormat,
  type ClientReportRow,
} from "@/lib/clientReports";
import { normalizeClientStatus } from "@/lib/clientWorkspaceSelectors";
import {
  isTeamPerformanceCompleted,
  isTeamPerformanceOverdue,
  selectTeamPerformanceRecords,
  teamPerformanceMonthlyCompletions,
  teamPerformancePeriodRange,
  teamPerformanceStatusCounts,
  teamPerformanceSummary,
  teamPerformanceTargetSummary,
  type TeamPerformanceFilters,
  type TeamPerformanceMember,
  type TeamPerformancePeriod,
  type TeamPerformanceRecord,
  type TeamPerformanceWorkspace,
} from "@/lib/teamPerformance";

type TeamPerformanceTab =
  | "Dashboard"
  | "Team Members"
  | "Work Records"
  | "Targets"
  | "Attendance"
  | "Reports";

type TeamPerformanceData = {
  role: "manager" | "member";
  currentUserId: string;
  managedWorkspaceIds: string[];
  workspaces: TeamPerformanceWorkspace[];
  members: TeamPerformanceMember[];
  departments: Array<{ id: string; name: string; workspaceId: string }>;
  records: TeamPerformanceRecord[];
  schemaReady: boolean;
  workTrackerReady: boolean;
  readiness: {
    recurringTasks: boolean;
    checklistRuns: boolean;
    taskChecklistPackages: boolean;
    targets: boolean;
    attendance: boolean;
    workTracker: boolean;
    taskEvidence: boolean;
    taskHistory: boolean;
    targetProgress: boolean;
    attendanceCorrections: boolean;
  };
};

type TeamMemberRow = TeamPerformanceMember & {
  assigned: number;
  completed: number;
  overdue: number;
  targets: number;
};

type RecordColumn = {
  id: string;
  label: string;
  value: (record: TeamPerformanceRecord, data: TeamPerformanceData) => string;
};

type ReportCategory = "all" | "work" | "targets" | "attendance";
type StatusFilter = "all" | "completed" | "overdue";

const tabs: TeamPerformanceTab[] = [
  "Dashboard",
  "Team Members",
  "Work Records",
  "Targets",
  "Attendance",
  "Reports",
];
const formats: Array<{ format: ClientReportFormat; label: string }> = [
  { format: "pdf", label: "PDF" },
  { format: "xlsx", label: "Excel" },
  { format: "docx", label: "Word" },
];
const fieldClass = "min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700";
const buttonClass = "inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 disabled:cursor-not-allowed disabled:opacity-50";

const recordColumns: RecordColumn[] = [
  { id: "workspace", label: "Workspace", value: (record) => record.workspaceName },
  { id: "member", label: "Member", value: (record) => record.memberNames.join(", ") || "Not assigned" },
  { id: "role", label: "Workspace role", value: (record) => recordRoleLabels(record) },
  { id: "department", label: "Department", value: (record) => record.departmentNames.join(", ") || "—" },
  { id: "team", label: "Team", value: (record) => record.team || "—" },
  { id: "title", label: "Work item", value: (record) => record.title },
  { id: "type", label: "Record type", value: (record) => recordTypeLabel(record) },
  { id: "priority", label: "Priority", value: (record) => titleCase(record.priority || "Not set") },
  { id: "assigned", label: "Assigned", value: (record) => record.assignmentDate || "—" },
  { id: "started", label: "Started", value: (record) => record.startDate || "—" },
  { id: "target", label: "Target date", value: (record) => record.targetDate || "—" },
  { id: "completed", label: "Completion date", value: (record) => record.completionDate || "—" },
  { id: "progress", label: "Progress", value: (record) => record.progress === null ? "—" : `${record.progress}%` },
  { id: "quantity", label: "Target progress", value: (record) => quantityLabel(record) },
  { id: "review", label: "Review status", value: (record) => titleCase(record.reviewStatus || "Not reviewed") },
  { id: "evidence", label: "Evidence reference", value: (record) => record.evidenceReferences?.join(", ") || "—" },
  { id: "status", label: "Status", value: (record) => titleCase(record.status) },
];

export default function TeamPerformanceView() {
  const [data, setData] = useState<TeamPerformanceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<TeamPerformanceTab>("Dashboard");
  const [draftFilters, setDraftFilters] = useState<TeamPerformanceFilters>({});
  const [activeFilters, setActiveFilters] = useState<TeamPerformanceFilters>({});
  const [draftPeriod, setDraftPeriod] = useState<TeamPerformancePeriod>("all");
  const [activePeriod, setActivePeriod] = useState<TeamPerformancePeriod>("all");
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  const [workspaceSearch, setWorkspaceSearch] = useState("");
  const [memberSearch, setMemberSearch] = useState("");
  const [recordSearch, setRecordSearch] = useState("");
  const [memberSort, setMemberSort] = useState("name");
  const [recordSort, setRecordSort] = useState("target");
  const [memberSortDescending, setMemberSortDescending] = useState(false);
  const [recordSortDescending, setRecordSortDescending] = useState(true);
  const [memberPage, setMemberPage] = useState(1);
  const [recordPage, setRecordPage] = useState(1);
  const [memberPageSize, setMemberPageSize] = useState(10);
  const [recordPageSize, setRecordPageSize] = useState(10);
  const [visibleColumns, setVisibleColumns] = useState<string[]>([
    "workspace", "member", "role", "title", "type", "target", "completed",
    "progress", "review", "status",
  ]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [reportCategory, setReportCategory] = useState<ReportCategory>("all");
  const [reportMemberId, setReportMemberId] = useState("");
  const [exportingFormat, setExportingFormat] = useState<ClientReportFormat | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        setLoading(true);
        setError("");
        try {
          const response = await fetch("/api/client/team-performance", {
            cache: "no-store",
            signal: controller.signal,
          });
          const result: unknown = await response.json();
          if (!response.ok || !isTeamPerformanceData(result)) {
            throw new Error(errorFrom(result, "Team Performance could not be loaded."));
          }
          setData(result);
        } catch (caught) {
          if (controller.signal.aborted) return;
          setError(caught instanceof Error ? caught.message : "Team Performance could not be loaded.");
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      })();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  const records = useMemo(() => {
    let filtered = selectTeamPerformanceRecords(data?.records ?? [], activeFilters);
    if (statusFilter === "completed") {
      filtered = filtered.filter((record) => isTeamPerformanceCompleted(record.status));
    } else if (statusFilter === "overdue") {
      filtered = filtered.filter((record) => isTeamPerformanceOverdue(record));
    }
    return filtered;
  }, [activeFilters, data, statusFilter]);
  const workspaceById = useMemo(
    () => new Map((data?.workspaces ?? []).map((workspace) => [workspace.id, workspace])),
    [data?.workspaces],
  );
  const departments = data?.departments ?? [];
  const teams = useMemo(() => [...new Set(
    (data?.records ?? []).map((record) => record.team).filter((value): value is string => Boolean(value)),
  )].sort(), [data?.records]);
  const memberOptions = useMemo(() => {
    const grouped = new Map<string, { id: string; name: string; workspaces: Set<string> }>();
    for (const member of data?.members ?? []) {
      const option = grouped.get(member.id) ?? {
        id: member.id,
        name: member.name,
        workspaces: new Set<string>(),
      };
      option.workspaces.add(workspaceById.get(member.workspaceId)?.name ?? "Workspace");
      grouped.set(member.id, option);
    }
    return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [data?.members, workspaceById]);
  const memberRows = useMemo(
    () => buildMemberRows(data, records, activeFilters),
    [activeFilters, data, records],
  );
  const targetRecords = records.filter((record) =>
    ["individual_target", "team_target", "department_target"].includes(record.type)
  );
  const attendanceRecords = records.filter((record) => record.type === "attendance");
  const workRecords = records.filter((record) =>
    ["task", "work_tracker", "recurring_task", "checklist"].includes(record.type)
  );
  const reportRecords = reportCategory === "work"
    ? workRecords
    : reportCategory === "targets"
      ? targetRecords
      : reportCategory === "attendance"
        ? attendanceRecords
        : records;
  const filteredMemberRows = useMemo(() => {
    const search = memberSearch.trim().toLocaleLowerCase();
    const matches = memberRows.filter((member) =>
      !search ||
      member.name.toLocaleLowerCase().includes(search) ||
      (workspaceById.get(member.workspaceId)?.name ?? "").toLocaleLowerCase().includes(search) ||
      member.departmentNames.some((name) => name.toLocaleLowerCase().includes(search))
    );
    return sortRows(matches, memberSort, memberSortDescending, (member, key) =>
      memberSortValue(member, key, workspaceById)
    );
  }, [memberRows, memberSearch, memberSort, memberSortDescending, workspaceById]);
  const filteredRecords = useMemo(() => {
    const search = recordSearch.trim().toLocaleLowerCase();
    const matches = workRecords.filter((record) =>
      !search ||
      record.title.toLocaleLowerCase().includes(search) ||
      record.workspaceName.toLocaleLowerCase().includes(search) ||
      record.memberNames.some((name) => name.toLocaleLowerCase().includes(search)) ||
      record.departmentNames.some((name) => name.toLocaleLowerCase().includes(search)) ||
      record.team?.toLocaleLowerCase().includes(search) ||
      record.status.toLocaleLowerCase().includes(search)
    );
    return sortRows(matches, recordSort, recordSortDescending, (record, key) =>
      recordSortValue(record, key)
    );
  }, [recordSearch, recordSort, recordSortDescending, workRecords]);
  const monthlyCompletions = teamPerformanceMonthlyCompletions(records).slice(-6);
  const statusCounts = teamPerformanceStatusCounts(workRecords);
  const workspaceWorkload = workspaceWorkloadCounts(workRecords);
  const pageMembers = pageSlice(filteredMemberRows, memberPage, memberPageSize);
  const pageRecords = pageSlice(filteredRecords, recordPage, recordPageSize);
  const individualReportMember = data?.role === "member"
    ? data.members.find((member) => member.id === data.currentUserId)
    : data?.members.find((member) => member.id === reportMemberId);
  const individualReportRows = individualReportMember
    ? reportRecords.filter((record) => record.memberIds.includes(individualReportMember.id))
    : [];
  const appliedPeriodLabel = periodLabel(activePeriod, activeFilters);

  function applyFilters() {
    if (draftPeriod === "custom" && (!draftStart || !draftEnd || draftStart > draftEnd)) {
      setError("Enter a valid custom date range with a start date no later than its end date.");
      return;
    }
    const range = draftPeriod === "custom"
      ? { startDate: draftStart, endDate: draftEnd }
      : teamPerformancePeriodRange(draftPeriod);
    setError("");
    setNotice("");
    setActivePeriod(draftPeriod);
    setActiveFilters({
      ...draftFilters,
      startDate: range?.startDate || undefined,
      endDate: range?.endDate || undefined,
    });
    setMemberPage(1);
    setRecordPage(1);
    setStatusFilter("all");
  }

  function clearFilters() {
    setDraftFilters({});
    setActiveFilters({});
    setDraftPeriod("all");
    setActivePeriod("all");
    setDraftStart("");
    setDraftEnd("");
    setWorkspaceSearch("");
    setMemberSearch("");
    setRecordSearch("");
    setStatusFilter("all");
    setMemberPage(1);
    setRecordPage(1);
    setError("");
    setNotice("");
  }

  function selectRecordMember(member: TeamPerformanceMember) {
    setActiveFilters({
      ...activeFilters,
      workspaceIds: [member.workspaceId],
      memberId: member.id,
    });
    setDraftFilters({
      ...draftFilters,
      workspaceIds: [member.workspaceId],
      memberId: member.id,
    });
    setActivePeriod("all");
    setDraftPeriod("all");
    setTab("Work Records");
    setRecordPage(1);
  }

  async function downloadReport(
    format: ClientReportFormat,
    scope: "team" | "individual",
    requestedMemberId = "",
    rows = reportRecords,
  ) {
    if (!data || !rows.length) return;
    const selectedMemberId = data.role === "member" ? data.currentUserId : requestedMemberId;
    const member = selectedMemberId
      ? data.members.find((candidate) => candidate.id === selectedMemberId)
      : undefined;
    if (scope === "individual" && (!selectedMemberId || !member)) {
      setError("Select an authorised Member before downloading an individual report.");
      return;
    }
    const scopedRows = scope === "individual"
      ? rows
          .filter((record) => record.memberIds.includes(selectedMemberId))
          .map((record) => ({
            ...record,
            memberIds: [selectedMemberId],
            memberNames: [member?.name ?? ""],
            memberRoles: record.memberRoles?.filter((item) => item.memberId === selectedMemberId),
          }))
      : rows;
    if (!scopedRows.length) {
      setError(scope === "individual"
        ? "No authorised work records match this Member and report period."
        : "No records match the selected report filters.");
      return;
    }
    const selectedWorkspaceIds = activeFilters.workspaceIds ?? [];
    const selectedWorkspace = selectedWorkspaceIds.length === 1
      ? workspaceById.get(selectedWorkspaceIds[0])
      : undefined;
    setExportingFormat(format);
    setError("");
    setNotice("");
    try {
      await exportClientReport({
        format,
        organisation: selectedWorkspace?.name ?? "All authorised Workspaces",
        reportTitle: scope === "individual"
          ? `${member?.name ?? "Member"} Team Performance`
          : "Team Performance",
        periodLabel: appliedPeriodLabel,
        columns: reportColumns,
        rows: scopedRows.map(toReportRow),
        ...(selectedWorkspace ? { workspaceId: selectedWorkspace.id } : {}),
      });
      setNotice(`${scope === "individual" ? "Individual Member" : "Full-team"} ${format.toUpperCase()} report downloaded.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The report could not be downloaded.");
    } finally {
      setExportingFormat(null);
    }
  }

  return (
    <WorkspacesNavigationShell>
      <main className="min-h-full bg-slate-50">
        <header className="border-b border-slate-200 bg-white px-4 py-5 sm:px-7">
          <div className="mx-auto max-w-[1600px]">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-teal-700">Global</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-950">Team Performance</h1>
            <p className="mt-2 max-w-4xl text-sm text-slate-600">
              Objective work records across the Workspaces you are authorised to access. Reports describe recorded activity; they do not rank Members or infer performance judgments.
            </p>
          </div>
        </header>

        <nav aria-label="Team Performance sections" className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50/95 px-4 py-2 backdrop-blur sm:px-7">
          <div role="tablist" aria-label="Team Performance tabs" className="mx-auto flex max-w-[1600px] min-w-max gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-2">
            {tabs.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                id={`team-performance-tab-${tabId(item)}`}
                aria-selected={tab === item}
                aria-controls="team-performance-panel"
                onClick={() => setTab(item)}
                className={`min-h-10 rounded-lg px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${tab === item ? "bg-teal-800 text-white" : "text-slate-700 hover:bg-slate-100"}`}
              >
                {item}
              </button>
            ))}
          </div>
        </nav>

        <div className="mx-auto max-w-[1600px] space-y-5 p-4 sm:p-6">
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
          {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
          {loading && <p role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Loading authorised work records…</p>}
          {!loading && !data && !error && <p role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Team Performance data is unavailable.</p>}

          {data && (
            <>
              <details className="group rounded-xl border border-slate-200 bg-white shadow-sm">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-700">
                  <span>Filters</span>
                  <span className="text-xs font-normal text-slate-500">
                    {activeFilters.workspaceIds?.length
                      ? `${activeFilters.workspaceIds.length} Workspace${activeFilters.workspaceIds.length === 1 ? "" : "s"}`
                      : data.role === "manager" ? "All managed Workspaces" : "My authorised records"}
                    {" · "}{appliedPeriodLabel}
                  </span>
                </summary>
                <div className="border-t border-slate-200 p-3 sm:p-4">
                  <FilterToolbar
                    data={data}
                    draftFilters={draftFilters}
                    setDraftFilters={setDraftFilters}
                    draftPeriod={draftPeriod}
                    setDraftPeriod={setDraftPeriod}
                    draftStart={draftStart}
                    setDraftStart={setDraftStart}
                    draftEnd={draftEnd}
                    setDraftEnd={setDraftEnd}
                    workspaceSearch={workspaceSearch}
                    setWorkspaceSearch={setWorkspaceSearch}
                    memberOptions={memberOptions}
                    teams={teams}
                    departments={departments}
                    onApply={applyFilters}
                    onClear={clearFilters}
                  />
                </div>
              </details>

              <section
                id="team-performance-panel"
                role="tabpanel"
                aria-labelledby={`team-performance-tab-${tabId(tab)}`}
                className="space-y-5"
              >
                {tab === "Dashboard" && (
                  <DashboardTab
                    records={records}
                    summary={teamPerformanceSummary(workRecords)}
                    workRecords={workRecords}
                    monthlyCompletions={monthlyCompletions}
                    statusCounts={statusCounts}
                    workspaceWorkload={workspaceWorkload}
                    onShowMembers={() => setTab("Team Members")}
                    onShowWork={(filter) => {
                      setStatusFilter(filter);
                      setTab("Work Records");
                    }}
                    onShowTargets={() => setTab("Targets")}
                    onShowAttendance={() => setTab("Attendance")}
                  />
                )}
                {tab === "Team Members" && (
                  <MembersTab
                    rows={pageMembers}
                    total={filteredMemberRows.length}
                    page={memberPage}
                    pageSize={memberPageSize}
                    setPage={setMemberPage}
                    setPageSize={setMemberPageSize}
                    search={memberSearch}
                    setSearch={(value) => {
                      setMemberSearch(value);
                      setMemberPage(1);
                    }}
                    sortKey={memberSort}
                    descending={memberSortDescending}
                    onSort={(key) => {
                      if (memberSort === key) setMemberSortDescending(!memberSortDescending);
                      else {
                        setMemberSort(key);
                        setMemberSortDescending(false);
                      }
                    }}
                    workspaceById={workspaceById}
                    role={data.role}
                    exporting={exportingFormat !== null}
                    onViewRecords={selectRecordMember}
                    onDownload={(memberId, format) => void downloadReport(format, "individual", memberId, records)}
                  />
                )}
                {tab === "Work Records" && (
                  <>
                    <ReadinessNotices readiness={data.readiness} />
                    <WorkRecordsTab
                      rows={pageRecords}
                      total={filteredRecords.length}
                      page={recordPage}
                      pageSize={recordPageSize}
                      setPage={setRecordPage}
                      setPageSize={setRecordPageSize}
                      search={recordSearch}
                      setSearch={(value) => {
                        setRecordSearch(value);
                        setRecordPage(1);
                      }}
                      sortKey={recordSort}
                      descending={recordSortDescending}
                      onSort={(key) => {
                        if (recordSort === key) setRecordSortDescending(!recordSortDescending);
                        else {
                          setRecordSort(key);
                          setRecordSortDescending(false);
                        }
                      }}
                      columns={recordColumns}
                      visibleColumns={visibleColumns}
                      setVisibleColumns={setVisibleColumns}
                      data={data}
                      role={data.role}
                      records={workRecords}
                      exporting={exportingFormat !== null}
                      onDownload={(format) => void downloadReport(format, "team", "", workRecords)}
                    />
                  </>
                )}
                {tab === "Targets" && (
                  <TargetsTab
                    records={targetRecords}
                    ready={data.readiness.targets}
                    manager={data.role === "manager"}
                    managedWorkspaceIds={data.managedWorkspaceIds}
                    workspaceById={workspaceById}
                    selectedWorkspaceIds={activeFilters.workspaceIds ?? []}
                  />
                )}
                {tab === "Attendance" && (
                  <AttendanceTab
                    records={attendanceRecords}
                    ready={data.readiness.attendance}
                    correctionsReady={data.readiness.attendanceCorrections}
                  />
                )}
                {tab === "Reports" && (
                  <ReportsTab
                    data={data}
                    records={records}
                    reportRecords={reportRecords}
                    reportCategory={reportCategory}
                    setReportCategory={setReportCategory}
                    reportMemberId={reportMemberId}
                    setReportMemberId={setReportMemberId}
                    memberOptions={memberOptions}
                    individualMember={individualReportMember}
                    individualRows={individualReportRows}
                    exportingFormat={exportingFormat}
                    periodLabel={appliedPeriodLabel}
                    onDownloadTeam={(format) => void downloadReport(format, "team", "", reportRecords)}
                    onDownloadIndividual={(format) => void downloadReport(format, "individual", reportMemberId, reportRecords)}
                  />
                )}
              </section>

              <footer className="space-y-1 border-t border-slate-200 pt-3 text-xs text-slate-500">
                <p>
                  {data.role === "member"
                    ? "Member access is restricted to your own authorised work records and reports."
                    : "Manager access is applied separately for each Workspace; Member-only Workspaces remain self-only."}
                </p>
                <p>Report dates use the stored Workspace record dates. No subjective ranking or automatic performance judgment is generated.</p>
                <Link href="/workspaces" className="inline-flex min-h-9 items-center font-semibold text-teal-800 underline">Manage Workspace selection</Link>
              </footer>
            </>
          )}
        </div>
      </main>
    </WorkspacesNavigationShell>
  );
}

function FilterToolbar(props: {
  data: TeamPerformanceData;
  draftFilters: TeamPerformanceFilters;
  setDraftFilters: Dispatch<SetStateAction<TeamPerformanceFilters>>;
  draftPeriod: TeamPerformancePeriod;
  setDraftPeriod: Dispatch<SetStateAction<TeamPerformancePeriod>>;
  draftStart: string;
  setDraftStart: Dispatch<SetStateAction<string>>;
  draftEnd: string;
  setDraftEnd: Dispatch<SetStateAction<string>>;
  workspaceSearch: string;
  setWorkspaceSearch: Dispatch<SetStateAction<string>>;
  memberOptions: Array<{ id: string; name: string; workspaces: Set<string> }>;
  teams: string[];
  departments: TeamPerformanceData["departments"];
  onApply: () => void;
  onClear: () => void;
}) {
  const {
    data, draftFilters, setDraftFilters, draftPeriod, setDraftPeriod,
    draftStart, setDraftStart, draftEnd, setDraftEnd, workspaceSearch,
    setWorkspaceSearch, memberOptions, teams, departments, onApply, onClear,
  } = props;
  const availableWorkspaces = data.workspaces.filter((workspace) =>
    workspace.name.toLocaleLowerCase().includes(workspaceSearch.trim().toLocaleLowerCase())
  );
  const selectedWorkspaceIds = draftFilters.workspaceIds?.length
    ? new Set(draftFilters.workspaceIds)
    : null;
  const availableDepartments = departments.filter((department) =>
    !selectedWorkspaceIds || selectedWorkspaceIds.has(department.workspaceId)
  );
  const periodOptions: Array<{ id: TeamPerformancePeriod; label: string }> = [
    { id: "all", label: "All history" },
    { id: "this_week", label: "This week" },
    { id: "this_month", label: "This month" },
    { id: "last_month", label: "Last month" },
    { id: "this_quarter", label: "This quarter" },
    { id: "last_quarter", label: "Last quarter" },
    { id: "this_year", label: "This year" },
    { id: "custom", label: "Custom range" },
  ];

  function toggleWorkspace(workspaceId: string) {
    const selected = draftFilters.workspaceIds ?? [];
    const next = selected.includes(workspaceId)
      ? selected.filter((id) => id !== workspaceId)
      : [...selected, workspaceId];
    setDraftFilters({ ...draftFilters, workspaceIds: next });
  }

  return (
    <section aria-label="Team Performance filters" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-950">Report filters</h2>
          <p className="mt-1 text-xs text-slate-600">Choose a scope and period, then apply the filters across all tabs.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={onClear}>Clear filters</button>
          <button type="button" className="inline-flex min-h-10 items-center justify-center rounded-lg bg-teal-800 px-4 text-sm font-semibold text-white hover:bg-teal-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700" onClick={onApply}>Apply filters</button>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <fieldset className="min-w-0 rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-xs font-semibold text-slate-700">Workspaces</legend>
          <details className="relative">
            <summary className="min-h-9 cursor-pointer list-none rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700">
              {draftFilters.workspaceIds?.length
                ? `${draftFilters.workspaceIds.length} selected`
                : `All ${data.role === "manager" ? "authorised" : "available"} Workspaces`}
            </summary>
            <div className="absolute left-0 right-0 z-20 mt-2 max-h-80 min-w-[260px] overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 shadow-xl sm:min-w-[320px]">
              <label className="block text-xs font-semibold text-slate-700">
                Search Workspaces
                <input className={`${fieldClass} mt-1`} value={workspaceSearch} onChange={(event) => setWorkspaceSearch(event.target.value)} />
              </label>
              <div className="mt-2 flex gap-2">
                <button type="button" className={buttonClass} onClick={() => setDraftFilters({
                  ...draftFilters,
                  workspaceIds: data.role === "manager" ? data.managedWorkspaceIds : [],
                })}>
                  {data.role === "manager" ? "All managed" : "All Workspaces"}
                </button>
                <button type="button" className={buttonClass} onClick={() => setDraftFilters({ ...draftFilters, workspaceIds: data.workspaces.map(({ id }) => id) })}>Select all</button>
              </div>
              <ul className="mt-2 space-y-1">
                {availableWorkspaces.map((workspace) => (
                  <li key={workspace.id}>
                    <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm text-slate-800 hover:bg-slate-50">
                      <input type="checkbox" checked={Boolean(draftFilters.workspaceIds?.includes(workspace.id))} onChange={() => toggleWorkspace(workspace.id)} />
                      <span className="truncate">{workspace.name}</span>
                      {data.managedWorkspaceIds.includes(workspace.id) && <span className="ml-auto shrink-0 text-[10px] font-semibold uppercase text-teal-800">Manager</span>}
                    </label>
                  </li>
                ))}
                {availableWorkspaces.length === 0 && <li className="p-2 text-xs text-slate-500">No Workspaces match.</li>}
              </ul>
            </div>
          </details>
          <p className="mt-1 text-[11px] text-slate-500">No selection includes every Workspace you can access.</p>
        </fieldset>

        <label className="text-xs font-semibold text-slate-700">
          Member
          <select className={`${fieldClass} mt-1`} value={draftFilters.memberId ?? ""} onChange={(event) => setDraftFilters({ ...draftFilters, memberId: event.target.value || undefined })}>
            <option value="">{data.role === "manager" ? "All Members" : "My work"}</option>
            {memberOptions.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name} — {[...member.workspaces].join(", ")}
              </option>
            ))}
          </select>
        </label>

        <label className="text-xs font-semibold text-slate-700">
          Workspace role
          <select className={`${fieldClass} mt-1`} value={draftFilters.workspaceRole ?? ""} onChange={(event) => setDraftFilters({ ...draftFilters, workspaceRole: (event.target.value || undefined) as TeamPerformanceFilters["workspaceRole"] })}>
            <option value="">All roles</option>
            <option value="client_administrator">Manager</option>
            <option value="client_user">Member</option>
          </select>
        </label>

        <label className="text-xs font-semibold text-slate-700">
          Department
          <select className={`${fieldClass} mt-1`} value={draftFilters.departmentId ?? ""} onChange={(event) => setDraftFilters({ ...draftFilters, departmentId: event.target.value || undefined })}>
            <option value="">All Departments</option>
            {availableDepartments.map((department) => (
              <option key={`${department.workspaceId}:${department.id}`} value={`${department.workspaceId}:${department.id}`}>
                {department.name} — {data.workspaces.find((workspace) => workspace.id === department.workspaceId)?.name}
              </option>
            ))}
          </select>
        </label>

        <label className="text-xs font-semibold text-slate-700">
          Team
          <select className={`${fieldClass} mt-1`} value={draftFilters.team ?? ""} onChange={(event) => setDraftFilters({ ...draftFilters, team: event.target.value || undefined })}>
            <option value="">All Teams</option>
            {teams.map((team) => <option key={team} value={team}>{team}</option>)}
          </select>
        </label>

        <label className="text-xs font-semibold text-slate-700 sm:col-span-2 xl:col-span-2">
          Reporting period
          <select
            className={`${fieldClass} mt-1`}
            value={draftPeriod}
            onChange={(event) => {
              const next = event.target.value as TeamPerformancePeriod;
              setDraftPeriod(next);
              const range = teamPerformancePeriodRange(next);
              if (range) {
                setDraftStart(range.startDate);
                setDraftEnd(range.endDate);
              } else if (next === "all") {
                setDraftStart("");
                setDraftEnd("");
              }
            }}
          >
            {periodOptions.map((period) => <option key={period.id} value={period.id}>{period.label}</option>)}
          </select>
        </label>
        {draftPeriod === "custom" && (
          <>
            <label className="text-xs font-semibold text-slate-700">
              From
              <input type="date" className={`${fieldClass} mt-1`} value={draftStart} onChange={(event) => setDraftStart(event.target.value)} />
            </label>
            <label className="text-xs font-semibold text-slate-700">
              To
              <input type="date" className={`${fieldClass} mt-1`} value={draftEnd} onChange={(event) => setDraftEnd(event.target.value)} />
            </label>
          </>
        )}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        {data.role === "manager"
          ? "Each Workspace uses your own Manager or Member membership separately; Member-only Workspaces show only your own records."
          : "Your server-authorised reports include only your own assigned records."}
      </p>
    </section>
  );
}

function DashboardTab(props: {
  records: TeamPerformanceRecord[];
  workRecords: TeamPerformanceRecord[];
  summary: ReturnType<typeof teamPerformanceSummary>;
  monthlyCompletions: Array<[string, number]>;
  statusCounts: Array<[string, number]>;
  workspaceWorkload: Array<{ name: string; count: number }>;
  onShowMembers: () => void;
  onShowWork: (filter: StatusFilter) => void;
  onShowTargets: () => void;
  onShowAttendance: () => void;
}) {
  const { records, workRecords, summary, monthlyCompletions, statusCounts, workspaceWorkload, onShowMembers, onShowWork, onShowTargets, onShowAttendance } = props;
  const maxMonth = Math.max(1, ...monthlyCompletions.map(([, count]) => count));
  const maxWorkspace = Math.max(1, ...workspaceWorkload.map(({ count }) => count));
  const completedThisView = workRecords.filter((record) => isTeamPerformanceCompleted(record.status)).length;
  const targetCount = records.filter((record) => record.type.endsWith("_target")).length;
  const targetSummary = teamPerformanceTargetSummary(records);
  const attendanceCount = records.filter((record) => record.type === "attendance").length;
  const upcoming = records
    .filter((record) => record.type !== "attendance" && record.targetDate && !isTeamPerformanceCompleted(record.status))
    .sort((a, b) => (a.targetDate ?? "").localeCompare(b.targetDate ?? ""))
    .slice(0, 6);

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard label="Unique Members" value={summary.members} helper="Across the selected Workspaces" onClick={onShowMembers} />
        <SummaryCard label="Objective work items" value={summary.workItems} helper="Tasks, recurring occurrences and checklist actions" onClick={() => onShowWork("all")} />
        <SummaryCard label="Completed work items" value={completedThisView} helper="Recorded task, tracker and checklist completion" onClick={() => onShowWork("completed")} />
        <SummaryCard label="Overdue open work" value={summary.overdue} helper="Work-item target date passed; still open" onClick={() => onShowWork("overdue")} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard title="Completion trend" subtitle="Recorded completion dates by month">
          {monthlyCompletions.length ? (
            <div className="grid min-h-48 grid-cols-6 items-end gap-3 border-b border-l border-slate-200 px-3 pb-0 pt-3">
              {monthlyCompletions.map(([month, count]) => (
                <div key={month} className="flex h-full flex-col items-center justify-end gap-2">
                  <span className="text-xs font-semibold text-slate-700">{count}</span>
                  <div className="w-full max-w-12 rounded-t bg-teal-700" style={{ height: `${Math.max(8, (count / maxMonth) * 112)}px` }} aria-label={`${count} completions`} />
                  <span className="pb-2 text-[10px] text-slate-600">{month}</span>
                </div>
              ))}
            </div>
          ) : <p className="py-12 text-center text-sm text-slate-500">No completed records with a recorded completion date in this view.</p>}
        </ChartCard>

        <ChartCard title="Work status" subtitle="Current recorded status across the selected period">
          {statusCounts.length ? (
            <div className="space-y-3">
              {statusCounts.map(([status, count]) => {
                const total = Math.max(1, records.length);
                return (
                  <div key={status} className="grid grid-cols-[110px_1fr_42px] items-center gap-3">
                    <span className="truncate text-xs font-medium text-slate-700">{titleCase(status)}</span>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-teal-700" style={{ width: `${Math.max(2, (count / total) * 100)}%` }} />
                    </div>
                    <span className="text-right text-xs font-semibold text-slate-700">{count}</span>
                  </div>
                );
              })}
            </div>
          ) : <p className="py-12 text-center text-sm text-slate-500">No status records match these filters.</p>}
        </ChartCard>

        <ChartCard title="Workload by Workspace" subtitle="Distinct objective records after de-duplication">
          {workspaceWorkload.length ? (
            <div className="space-y-3">
              {workspaceWorkload.slice(0, 8).map(({ name, count }) => (
                <div key={name} className="grid grid-cols-[minmax(0,1fr)_2fr_42px] items-center gap-3">
                  <span className="truncate text-xs font-medium text-slate-700" title={name}>{name}</span>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-indigo-600" style={{ width: `${Math.max(2, (count / maxWorkspace) * 100)}%` }} />
                  </div>
                  <span className="text-right text-xs font-semibold text-slate-700">{count}</span>
                </div>
              ))}
            </div>
          ) : <p className="py-12 text-center text-sm text-slate-500">No work records match these filters.</p>}
        </ChartCard>

        <ChartCard title="Targets and attendance" subtitle="Additional objective records available in this scope">
          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" onClick={onShowTargets} className="rounded-lg border border-slate-200 p-4 text-left hover:border-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700">
              <span className="block text-xs text-slate-600">Targets</span>
              <span className="mt-1 block text-2xl font-bold text-slate-950">{targetCount}</span>
              <span className="mt-1 block text-xs text-teal-800 underline">View target progress</span>
            </button>
            <button type="button" onClick={onShowAttendance} className="rounded-lg border border-slate-200 p-4 text-left hover:border-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700">
              <span className="block text-xs text-slate-600">Attendance records</span>
              <span className="mt-1 block text-2xl font-bold text-slate-950">{attendanceCount}</span>
              <span className="mt-1 block text-xs text-teal-800 underline">View authorised attendance</span>
            </button>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <button type="button" onClick={onShowTargets} className="rounded-lg border border-slate-200 p-3 text-left">
              <span className="block text-xs text-slate-600">Active targets</span>
              <span className="mt-1 block text-lg font-bold text-slate-950">{targetSummary.active}</span>
            </button>
            <button type="button" onClick={onShowTargets} className="rounded-lg border border-slate-200 p-3 text-left">
              <span className="block text-xs text-slate-600">Completed targets</span>
              <span className="mt-1 block text-lg font-bold text-slate-950">{targetSummary.completed}</span>
            </button>
            <button type="button" onClick={onShowTargets} className="rounded-lg border border-slate-200 p-3 text-left">
              <span className="block text-xs text-slate-600">Targets awaiting review</span>
              <span className="mt-1 block text-lg font-bold text-slate-950">{targetSummary.pendingReviews}</span>
            </button>
          </div>
        </ChartCard>

        <ChartCard title="Upcoming and overdue dates" subtitle="Open records with the nearest target dates">
          {upcoming.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead className="text-slate-500"><tr><th className="pb-2 pr-3">Work item</th><th className="pb-2 pr-3">Member</th><th className="pb-2 pr-3">Workspace</th><th className="pb-2">Target</th></tr></thead>
                <tbody>
                  {upcoming.map((record) => (
                    <tr key={record.identity} className="border-t border-slate-100">
                      <td className="py-2 pr-3 font-semibold text-slate-800">{record.title}</td>
                      <td className="py-2 pr-3">{record.memberNames.join(", ") || "Not assigned"}</td>
                      <td className="py-2 pr-3">{record.workspaceName}</td>
                      <td className="py-2"><StatusBadge status={record.targetDate && isTeamPerformanceOverdue(record) ? "Overdue" : record.targetDate ?? "—"} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="py-8 text-center text-sm text-slate-500">No open records have a target date in this view.</p>}
        </ChartCard>
      </div>
    </>
  );
}

function MembersTab(props: {
  rows: TeamMemberRow[];
  total: number;
  page: number;
  pageSize: number;
  setPage: Dispatch<SetStateAction<number>>;
  setPageSize: Dispatch<SetStateAction<number>>;
  search: string;
  setSearch: (value: string) => void;
  sortKey: string;
  descending: boolean;
  onSort: (key: string) => void;
  workspaceById: Map<string, TeamPerformanceWorkspace>;
  role: TeamPerformanceData["role"];
  exporting: boolean;
  onViewRecords: (member: TeamPerformanceMember) => void;
  onDownload: (memberId: string, format: ClientReportFormat) => void;
}) {
  const { rows, total, page, pageSize, setPage, setPageSize, search, setSearch, sortKey, descending, onSort, workspaceById, role, exporting, onViewRecords, onDownload } = props;
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4 sm:p-5">
        <div>
          <h2 className="text-lg font-bold text-slate-950">Team Members</h2>
          <p className="mt-1 text-sm text-slate-600">{total} Workspace membership rows; unique Member counts do not duplicate people across Workspaces.</p>
        </div>
        <label className="w-full max-w-sm text-xs font-semibold text-slate-700">
          Search Members
          <input className={`${fieldClass} mt-1`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, Workspace or department" />
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1050px] border-collapse text-left text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
            <tr>
              <SortHeader label="Member" field="name" sortKey={sortKey} descending={descending} onSort={onSort} />
              <SortHeader label="Workspace" field="workspace" sortKey={sortKey} descending={descending} onSort={onSort} />
              <SortHeader label="Workspace role" field="role" sortKey={sortKey} descending={descending} onSort={onSort} />
              <th className="p-3">Department</th>
              <SortHeader label="Assigned work" field="assigned" sortKey={sortKey} descending={descending} onSort={onSort} />
              <SortHeader label="Completed" field="completed" sortKey={sortKey} descending={descending} onSort={onSort} />
              <SortHeader label="Overdue" field="overdue" sortKey={sortKey} descending={descending} onSort={onSort} />
              <th className="p-3">Targets</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((member) => (
              <tr key={`${member.workspaceId}:${member.id}`} className="border-t border-slate-100 hover:bg-slate-50">
                <td className="p-3 font-semibold text-slate-900">{member.name}</td>
                <td className="p-3">{workspaceById.get(member.workspaceId)?.name ?? "Workspace"}</td>
                <td className="p-3"><StatusBadge status={member.role === "client_administrator" ? "Manager" : "Member"} /></td>
                <td className="p-3">{member.departmentNames.join(", ") || "—"}</td>
                <td className="p-3 tabular-nums">{member.assigned}</td>
                <td className="p-3 tabular-nums">{member.completed}</td>
                <td className="p-3 tabular-nums"><StatusBadge status={String(member.overdue)} tone={member.overdue ? "red" : "green"} /></td>
                <td className="p-3 tabular-nums">{member.targets}</td>
                <td className="p-3">
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={buttonClass} onClick={() => onViewRecords(member)}>View records</button>
                    {role === "manager" && formats.map(({ format, label }) => (
                      <button key={`${member.id}-${format}`} type="button" className={buttonClass} disabled={exporting} onClick={() => onDownload(member.id, format)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={9} className="p-8 text-center text-sm text-slate-500">No authorised Member rows match the search and filters.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pagination total={total} page={page} pageSize={pageSize} setPage={setPage} setPageSize={setPageSize} />
    </section>
  );
}

function WorkRecordsTab(props: {
  rows: TeamPerformanceRecord[];
  total: number;
  page: number;
  pageSize: number;
  setPage: Dispatch<SetStateAction<number>>;
  setPageSize: Dispatch<SetStateAction<number>>;
  search: string;
  setSearch: (value: string) => void;
  sortKey: string;
  descending: boolean;
  onSort: (key: string) => void;
  columns: RecordColumn[];
  visibleColumns: string[];
  setVisibleColumns: Dispatch<SetStateAction<string[]>>;
  data: TeamPerformanceData;
  role: TeamPerformanceData["role"];
  records: TeamPerformanceRecord[];
  exporting: boolean;
  onDownload: (format: ClientReportFormat) => void;
}) {
  const { rows, total, page, pageSize, setPage, setPageSize, search, setSearch, sortKey, descending, onSort, columns, visibleColumns, setVisibleColumns, data, role, records, exporting, onDownload } = props;
  const shownColumns = columns.filter((column) => visibleColumns.includes(column.id));
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4 sm:p-5">
        <div>
          <h2 className="text-lg font-bold text-slate-950">Work Records</h2>
          <p className="mt-1 text-sm text-slate-600">{total} records match the applied filters. Linked tasks and Work Tracker actions are shown once.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="w-full min-w-56 text-xs font-semibold text-slate-700 sm:w-auto">
            Search records
            <input className={`${fieldClass} mt-1`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Title, Member, Workspace…" />
          </label>
          <details className="relative">
            <summary className={`${buttonClass} list-none`}>Choose columns</summary>
            <fieldset className="absolute right-0 z-20 mt-2 max-h-80 min-w-52 overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 shadow-xl">
              <legend className="px-1 text-xs font-bold text-slate-700">Visible columns</legend>
              {columns.map((column) => (
                <label key={column.id} className="flex min-h-8 items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={visibleColumns.includes(column.id)}
                    onChange={() => setVisibleColumns((current) =>
                      current.includes(column.id)
                        ? current.filter((id) => id !== column.id)
                        : [...current, column.id]
                    )}
                  />
                  {column.label}
                </label>
              ))}
            </fieldset>
          </details>
          {formats.map(({ format, label }) => (
            <button key={format} type="button" className={buttonClass} disabled={exporting || records.length === 0} onClick={() => onDownload(format)}>
              {role === "manager" ? "Full-team" : "My"} {label}
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-auto">
        <table className="w-full min-w-[1150px] border-collapse text-left text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
            <tr>
              {shownColumns.map((column) => (
                <SortHeader
                  key={column.id}
                  label={column.label}
                  field={column.id}
                  sortKey={sortKey}
                  descending={descending}
                  onSort={onSort}
                />
              ))}
              <th className="sticky right-0 bg-slate-50 p-3">Open</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((record) => (
              <tr key={record.identity} className="border-t border-slate-100 align-top hover:bg-slate-50">
                {shownColumns.map((column) => {
                  const value = column.value(record, data);
                  if (column.id === "status" || column.id === "review") {
                    return <td key={column.id} className="p-3"><StatusBadge status={value} /></td>;
                  }
                  if (column.id === "progress") {
                    return (
                      <td key={column.id} className="min-w-28 p-3">
                        {record.progress === null ? "—" : <Progress value={record.progress} label={value} />}
                      </td>
                    );
                  }
                  return <td key={column.id} className={`${column.id === "title" ? "min-w-52 font-semibold text-slate-900" : "min-w-28"} p-3`} title={value}>{value}</td>;
                })}
                <td className="sticky right-0 bg-white p-3">
                  <Link href={recordHref(record)} className="font-semibold text-teal-800 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700">
                    View
                  </Link>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={shownColumns.length + 1} className="p-8 text-center text-sm text-slate-500">No authorised work records match this search and filter.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pagination total={total} page={page} pageSize={pageSize} setPage={setPage} setPageSize={setPageSize} />
    </section>
  );
}

function TargetsTab(props: {
  records: TeamPerformanceRecord[];
  ready: boolean;
  manager: boolean;
  managedWorkspaceIds: string[];
  workspaceById: Map<string, TeamPerformanceWorkspace>;
  selectedWorkspaceIds: string[];
}) {
  const { records, ready, manager, managedWorkspaceIds, workspaceById, selectedWorkspaceIds } = props;
  const openWorkspace = selectedWorkspaceIds.length === 1 && managedWorkspaceIds.includes(selectedWorkspaceIds[0])
    ? selectedWorkspaceIds[0]
    : "";
  if (!ready) {
    return <BlockedPanel title="Targets are not available" text="The additive Team Performance database schema is not active in this environment. No migration was run by this page." />;
  }
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 sm:p-5">
        <div>
          <h2 className="text-lg font-bold text-slate-950">Targets</h2>
          <p className="mt-1 text-sm text-slate-600">Individual, team and department target progress in the applied scope.</p>
        </div>
        {manager && openWorkspace && (
          <Link className={buttonClass} href={`/client/workspace-objectives?workspace=${encodeURIComponent(openWorkspace)}`}>
            Open Workspace Objectives
          </Link>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1050px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600"><tr>
            <th className="p-3">Workspace</th><th className="p-3">Target</th><th className="p-3">Type</th><th className="p-3">Member / team</th><th className="p-3">Start</th><th className="p-3">Due</th><th className="p-3">Progress</th><th className="p-3">Review</th><th className="p-3">Status</th>
          </tr></thead>
          <tbody>
            {records.map((record) => (
              <tr key={record.identity} className="border-t border-slate-100 align-top">
                <td className="p-3">{workspaceById.get(record.workspaceId)?.name}</td>
                <td className="p-3 font-semibold">{record.title}</td>
                <td className="p-3">{record.type.replaceAll("_", " ")}</td>
                <td className="p-3">{record.memberNames.join(", ") || record.team || "—"}</td>
                <td className="p-3">{record.startDate || "—"}</td>
                <td className="p-3">{record.targetDate || "—"}</td>
                <td className="min-w-44 p-3">
                  {record.progress === null ? "—" : <Progress value={record.progress} label={`${record.progress}%`} />}
                  {record.currentQuantity !== undefined && record.currentQuantity !== null &&
                    <span className="mt-1 block text-xs text-slate-600">{quantityLabel(record)}</span>}
                </td>
                <td className="p-3"><StatusBadge status={record.reviewStatus || "Not submitted"} /></td>
                <td className="p-3"><StatusBadge status={record.status} /></td>
              </tr>
            ))}
            {records.length === 0 && <tr><td colSpan={9} className="p-8 text-center text-sm text-slate-500">No target records match the applied filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function AttendanceTab({ records, ready, correctionsReady }: { records: TeamPerformanceRecord[]; ready: boolean; correctionsReady: boolean }) {
  if (!ready) {
    return <BlockedPanel title="Attendance reporting is not available" text="Attendance records require the prepared Team Performance database schema. No database changes were made." />;
  }
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-200 p-4 sm:p-5">
        <h2 className="text-lg font-bold text-slate-950">Attendance</h2>
        <p className="mt-1 text-sm text-slate-600">Authorised attendance dates and categories. Private notes are not included in this report.</p>
        {!correctionsReady && <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Attendance correction review status is unavailable in this database schema.</p>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[800px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600"><tr>
            <th className="p-3">Date</th><th className="p-3">Workspace</th><th className="p-3">Member</th><th className="p-3">Category</th><th className="p-3">Workspace role</th><th className="p-3">Correction review</th>
          </tr></thead>
          <tbody>
            {records.map((record) => (
              <tr key={record.identity} className="border-t border-slate-100">
                <td className="p-3">{record.targetDate || "—"}</td>
                <td className="p-3">{record.workspaceName}</td>
                <td className="p-3 font-semibold">{record.memberNames.join(", ")}</td>
                <td className="p-3"><StatusBadge status={titleCase(record.status)} /></td>
                <td className="p-3">{roleLabel(record.memberRoles?.map(({ role }) => role))}</td>
                <td className="p-3"><StatusBadge status={record.reviewStatus ? titleCase(record.reviewStatus) : "No request"} /></td>
              </tr>
            ))}
            {records.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-sm text-slate-500">No authorised attendance records match the filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ReportsTab(props: {
  data: TeamPerformanceData;
  records: TeamPerformanceRecord[];
  reportRecords: TeamPerformanceRecord[];
  reportCategory: ReportCategory;
  setReportCategory: Dispatch<SetStateAction<ReportCategory>>;
  reportMemberId: string;
  setReportMemberId: Dispatch<SetStateAction<string>>;
  memberOptions: Array<{ id: string; name: string; workspaces: Set<string> }>;
  individualMember?: TeamPerformanceMember;
  individualRows: TeamPerformanceRecord[];
  exportingFormat: ClientReportFormat | null;
  periodLabel: string;
  onDownloadTeam: (format: ClientReportFormat) => void;
  onDownloadIndividual: (format: ClientReportFormat) => void;
}) {
  const { data, records, reportRecords, reportCategory, setReportCategory, reportMemberId, setReportMemberId, memberOptions, individualMember, individualRows, exportingFormat, periodLabel, onDownloadTeam, onDownloadIndividual } = props;
  const categoryLabel = reportCategory === "all" ? "All objective records" : reportCategory === "work" ? "Work items" : titleCase(reportCategory);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="text-lg font-bold text-slate-950">Report builder</h2>
        <p className="mt-1 text-sm text-slate-600">Exports use the applied Workspace, Member, department, role and reporting-period filters.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-slate-700">
            Report records
            <select className={`${fieldClass} mt-1`} value={reportCategory} onChange={(event) => setReportCategory(event.target.value as ReportCategory)}>
              <option value="all">All objective records</option>
              <option value="work">Work items</option>
              <option value="targets">Targets</option>
              <option value="attendance">Attendance</option>
            </select>
          </label>
          {data.role === "manager" && (
            <label className="text-xs font-semibold text-slate-700">
              Individual Member
              <select className={`${fieldClass} mt-1`} value={reportMemberId} onChange={(event) => setReportMemberId(event.target.value)}>
                <option value="">Select a Member</option>
                {memberOptions.map((member) => <option key={member.id} value={member.id}>{member.name} — {[...member.workspaces].join(", ")}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm">
          <dl className="grid gap-2 sm:grid-cols-2">
            <div><dt className="text-xs text-slate-500">Scope</dt><dd className="font-semibold text-slate-800">{data.role === "manager" ? "Manager-authorised Workspaces" : "Your own authorised records"}</dd></div>
            <div><dt className="text-xs text-slate-500">Reporting period</dt><dd className="font-semibold text-slate-800">{periodLabel}</dd></div>
            <div><dt className="text-xs text-slate-500">Record type</dt><dd className="font-semibold text-slate-800">{categoryLabel}</dd></div>
            <div><dt className="text-xs text-slate-500">Matching rows</dt><dd className="font-semibold text-slate-800">{reportRecords.length}</dd></div>
          </dl>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {formats.map(({ format, label }) => (
            <button key={`team-${format}`} type="button" className="min-h-10 rounded-lg bg-teal-800 px-4 text-sm font-semibold text-white hover:bg-teal-900 disabled:opacity-50" disabled={exportingFormat !== null || !reportRecords.length} onClick={() => onDownloadTeam(format)}>
              {exportingFormat === format ? "Preparing…" : `${data.role === "manager" ? "Full-team" : "My"} ${label}`}
            </button>
          ))}
        </div>
        {data.role === "manager" && (
          <div className="mt-5 border-t border-slate-200 pt-4">
            <h3 className="font-semibold text-slate-900">Individual Member report</h3>
            <p className="mt-1 text-xs text-slate-600">{individualMember ? `${individualMember.name} · ${individualRows.length} matching records` : "Select a Member above. Reports may span multiple selected Workspaces where you have Manager access."}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {formats.map(({ format, label }) => (
                <button key={`individual-${format}`} type="button" className={buttonClass} disabled={exportingFormat !== null || !reportMemberId || !individualRows.length} onClick={() => onDownloadIndividual(format)}>
                  Member {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {data.role === "member" && (
          <div className="mt-5 border-t border-slate-200 pt-4">
            <h3 className="font-semibold text-slate-900">My report</h3>
            <p className="mt-1 text-xs text-slate-600">Member exports are restricted to your own server-authorised records.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {formats.map(({ format, label }) => (
                <button key={`my-${format}`} type="button" className={buttonClass} disabled={exportingFormat !== null || !reportRecords.length} onClick={() => onDownloadIndividual(format)}>
                  My {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="text-base font-bold text-slate-950">Report contents</h2>
        <p className="mt-1 text-sm text-slate-600">Generated by existing Deadline Monitor PDF, Excel and Word report infrastructure.</p>
        <ul className="mt-4 space-y-2 text-sm text-slate-700">
          <li>Workspace and Member identity with role in that Workspace</li>
          <li>Department, team, work item and record type</li>
          <li>Priority, assignment, target and actual completion dates</li>
          <li>Progress, target quantities and review status when available</li>
          <li>Non-sensitive evidence references, not private file URLs or content</li>
          <li>Status and source record classification</li>
        </ul>
        <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-600">
          {records.length} authorised records are available before the selected report-category filter. Export creation does not change underlying records.
        </p>
      </section>
    </div>
  );
}

function ReadinessNotices({ readiness }: { readiness: TeamPerformanceData["readiness"] }) {
  const missing: string[] = [];
  if (!readiness.workTracker) missing.push("Work Tracker schema is unavailable.");
  if (!readiness.recurringTasks) missing.push("Recurring-task occurrence schema is unavailable.");
  if (!readiness.checklistRuns || !readiness.taskChecklistPackages) missing.push("One or more checklist schemas are unavailable.");
  if (!readiness.taskEvidence) missing.push("Task proof and evidence review data is not available.");
  if (!readiness.taskHistory) missing.push("Task completion and status history is not available.");
  if (!missing.length) return null;
  return (
    <aside aria-label="Data source readiness" className="rounded-xl border border-amber-200 bg-amber-50 p-4">
      <h2 className="text-sm font-bold text-amber-950">Some report sources are not active</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-900">
        {missing.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <p className="mt-2 text-xs text-amber-900">Existing available records remain accessible. This page does not run or request a migration.</p>
    </aside>
  );
}

function SummaryCard({ label, value, helper, onClick }: { label: string; value: number; helper: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700">
      <span className="text-sm font-medium text-slate-600">{label}</span>
      <span className="mt-2 block text-2xl font-bold tabular-nums text-slate-950">{value}</span>
      <span className="mt-1 block text-xs text-slate-500">{helper}</span>
    </button>
  );
}

function ChartCard({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 className="font-bold text-slate-950">{title}</h2>
      <p className="mt-1 text-xs text-slate-500">{subtitle}</p>
      <div className="mt-4">{children}</div>
    </article>
  );
}

function SortHeader({ label, field, sortKey, descending, onSort }: { label: string; field: string; sortKey: string; descending: boolean; onSort: (field: string) => void }) {
  return (
    <th scope="col" className="whitespace-nowrap p-3">
      <button type="button" onClick={() => onSort(field)} className="inline-flex items-center gap-1 rounded text-left hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700">
        {label}<span aria-hidden="true">{sortKey === field ? (descending ? "↓" : "↑") : "↕"}</span>
      </button>
    </th>
  );
}

function Pagination(props: {
  total: number;
  page: number;
  pageSize: number;
  setPage: Dispatch<SetStateAction<number>>;
  setPageSize: Dispatch<SetStateAction<number>>;
}) {
  const { total, page, pageSize, setPage, setPageSize } = props;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(page * pageSize, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
      <p className="text-xs text-slate-600">Showing {from}–{to} of {total}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs text-slate-600">
          Rows
          <select className="min-h-9 rounded-md border border-slate-300 bg-white px-2" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>
            {[10, 25, 50].map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <button type="button" className={buttonClass} disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</button>
        <span className="min-w-16 text-center text-xs text-slate-600">Page {page} of {pageCount}</span>
        <button type="button" className={buttonClass} disabled={page >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))}>Next</button>
      </div>
    </div>
  );
}

function Progress({ value, label }: { value: number; label: string }) {
  const bounded = Math.max(0, Math.min(100, value));
  return (
    <div aria-label={`Progress ${label}`}>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-teal-700" style={{ width: `${bounded}%` }} />
      </div>
      <span className="mt-1 block text-xs text-slate-700">{label}</span>
    </div>
  );
}

function StatusBadge({ status, tone }: { status: string; tone?: "red" | "green" }) {
  const statusText = status.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const className = tone === "red" || ["overdue", "rejected", "absent", "blocked", "cancelled", "canceled"].includes(statusText)
    ? "border-red-200 bg-red-50 text-red-800"
    : tone === "green" || ["completed", "complete", "approved", "present"].includes(statusText)
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : ["in_progress", "pending", "submitted", "awaiting_confirmation", "late", "high", "critical"].includes(statusText)
        ? "border-amber-200 bg-amber-50 text-amber-900"
        : "border-slate-200 bg-slate-50 text-slate-700";
  return <span className={`inline-flex rounded-full border px-2 py-1 text-xs font-semibold ${className}`}>{status}</span>;
}

function BlockedPanel({ title, text }: { title: string; text: string }) {
  return <section role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-bold text-amber-950">{title}</h2><p className="mt-2 text-sm text-amber-900">{text}</p></section>;
}

const reportColumns = [
  "Workspace", "Member", "Workspace role", "Department", "Team", "Work item",
  "Type", "Priority", "Assignment date", "Start date", "Target date",
  "Completion date", "Progress", "Target quantity", "Current quantity",
  "Measurement", "Review status", "Evidence reference", "Status",
];

function toReportRow(record: TeamPerformanceRecord): ClientReportRow {
  const member = record.memberNames.join(", ") || "Not assigned";
  const cells: Record<string, string> = {
    Workspace: record.workspaceName,
    Member: member,
    "Workspace role": roleLabel(record.memberRoles?.map(({ role }) => role)),
    Department: record.departmentNames.join(", "),
    Team: record.team || "",
    "Work item": record.title,
    Type: recordTypeLabel(record),
    Priority: titleCase(record.priority || "Not set"),
    "Assignment date": record.assignmentDate || "",
    "Start date": record.startDate || "",
    "Target date": record.targetDate || "",
    "Completion date": record.completionDate || "",
    Progress: record.progress === null ? "" : `${record.progress}%`,
    "Target quantity": record.targetQuantity === null || record.targetQuantity === undefined ? "" : String(record.targetQuantity),
    "Current quantity": record.currentQuantity === null || record.currentQuantity === undefined ? "" : String(record.currentQuantity),
    Measurement: record.measurementType || "",
    "Review status": titleCase(record.reviewStatus || "Not reviewed"),
    "Evidence reference": record.evidenceReferences?.join("; ") || "",
    Status: titleCase(record.status),
  };
  return {
    id: `${record.workspaceId}:${record.type}:${record.id}`,
    organisationId: record.workspaceId,
    type: recordTypeLabel(record),
    status: record.status,
    normalizedStatus: normalizeClientStatus(record.status),
    ...(record.targetDate ? { dueDate: record.targetDate } : {}),
    category: recordTypeLabel(record),
    person: member,
    priority: record.priority || "",
    cells,
  };
}

function buildMemberRows(
  data: TeamPerformanceData | null,
  records: TeamPerformanceRecord[],
  filters: TeamPerformanceFilters,
): TeamMemberRow[] {
  if (!data) return [];
  const workspaceIds = filters.workspaceIds?.length ? new Set(filters.workspaceIds) : null;
  const departmentSeparator = filters.departmentId?.indexOf(":") ?? -1;
  const departmentWorkspaceId = departmentSeparator >= 0
    ? filters.departmentId?.slice(0, departmentSeparator)
    : undefined;
  const departmentId = departmentSeparator >= 0
    ? filters.departmentId?.slice(departmentSeparator + 1)
    : filters.departmentId;
  return data.members.filter((member) =>
    (!workspaceIds || workspaceIds.has(member.workspaceId)) &&
    (!filters.memberId || member.id === filters.memberId) &&
    (!filters.workspaceRole || member.role === filters.workspaceRole) &&
    (!departmentId ||
      (departmentWorkspaceId === undefined || departmentWorkspaceId === member.workspaceId) &&
      member.departmentIds.includes(departmentId)) &&
    (!filters.team || records.some((record) =>
      record.workspaceId === member.workspaceId &&
      record.memberIds.includes(member.id) &&
      record.team === filters.team
    ))
  ).map((member) => {
    const memberRecords = records.filter((record) =>
      record.workspaceId === member.workspaceId && record.memberIds.includes(member.id)
    );
    const assigned = memberRecords.filter((record) =>
      ["task", "work_tracker", "recurring_task", "checklist"].includes(record.type)
    );
    return {
      ...member,
      assigned: assigned.length,
      completed: assigned.filter((record) => isTeamPerformanceCompleted(record.status)).length,
      overdue: assigned.filter((record) => isTeamPerformanceOverdue(record)).length,
      targets: memberRecords.filter((record) => record.type.endsWith("_target")).length,
    };
  });
}

function workspaceWorkloadCounts(records: TeamPerformanceRecord[]) {
  const counts = new Map<string, number>();
  for (const record of records) counts.set(record.workspaceName, (counts.get(record.workspaceName) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

function pageSlice<T>(rows: T[], page: number, pageSize: number) {
  return rows.slice((page - 1) * pageSize, page * pageSize);
}

function sortRows<T>(
  rows: T[],
  sortKey: string,
  descending: boolean,
  valueFor: (row: T, key: string) => string | number | null | undefined,
) {
  const direction = descending ? -1 : 1;
  return [...rows].sort((left, right) => {
    const a = valueFor(left, sortKey);
    const b = valueFor(right, sortKey);
    if (typeof a === "number" && typeof b === "number") return (a - b) * direction;
    return String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true, sensitivity: "base" }) * direction;
  });
}

function memberSortValue(member: TeamMemberRow, key: string, workspaces: Map<string, TeamPerformanceWorkspace>) {
  if (key === "workspace") return workspaces.get(member.workspaceId)?.name;
  if (key === "role") return member.role;
  if (key === "assigned" || key === "completed" || key === "overdue") return member[key];
  return member.name;
}

function recordSortValue(record: TeamPerformanceRecord, key: string) {
  if (key === "workspace") return record.workspaceName;
  if (key === "member") return record.memberNames.join(", ");
  if (key === "role") return recordRoleLabels(record);
  if (key === "department") return record.departmentNames.join(", ");
  if (key === "team") return record.team;
  if (key === "title") return record.title;
  if (key === "type") return recordTypeLabel(record);
  if (key === "priority") return record.priority;
  if (key === "assigned") return record.assignmentDate;
  if (key === "started") return record.startDate;
  if (key === "target") return record.targetDate;
  if (key === "completed") return record.completionDate;
  if (key === "progress") return record.progress;
  if (key === "quantity") return record.currentQuantity;
  if (key === "review") return record.reviewStatus;
  if (key === "status") return record.status;
  return record.title;
}

function roleLabel(roles?: Array<TeamPerformanceMember["role"]>) {
  if (!roles?.length) return "—";
  const labels = [...new Set(roles)].map((role) => role === "client_administrator" ? "Manager" : "Member");
  return labels.join(", ");
}

function recordRoleLabels(record: TeamPerformanceRecord) {
  const namesByRole = new Map<string, string[]>();
  for (const membership of record.memberRoles ?? []) {
    const memberIndex = record.memberIds.indexOf(membership.memberId);
    const name = record.memberNames[memberIndex] ?? "Member";
    const role = membership.role === "client_administrator" ? "Manager" : "Member";
    namesByRole.set(role, [...(namesByRole.get(role) ?? []), name]);
  }
  if (!namesByRole.size) return "—";
  return [...namesByRole].map(([role, names]) => `${role}: ${names.join(", ")}`).join("; ");
}

function recordTypeLabel(record: TeamPerformanceRecord) {
  const sources = record.sourceTypes ?? [record.type];
  return [...new Set(sources)].map((source) => {
    if (source === "task") return "Task";
    if (source === "work_tracker") return "Work Tracker";
    if (source === "recurring_task") return "Recurring occurrence";
    if (source === "checklist") return "Checklist action";
    return source.replaceAll("_", " ");
  }).join(" + ");
}

function quantityLabel(record: TeamPerformanceRecord) {
  if (record.currentQuantity === null || record.currentQuantity === undefined) return "—";
  const target = record.targetQuantity === null || record.targetQuantity === undefined
    ? "—"
    : String(record.targetQuantity);
  return `${record.currentQuantity} / ${target}`;
}

function recordHref(record: TeamPerformanceRecord) {
  const workspace = encodeURIComponent(record.workspaceId);
  if (record.type === "work_tracker") return `/client/work-tracker?workspace=${workspace}`;
  if (record.type.endsWith("_target") || record.type === "attendance") {
    return `/client/workspace-objectives?workspace=${workspace}`;
  }
  return `/client/work?workspace=${workspace}`;
}

function periodLabel(period: TeamPerformancePeriod, filters: TeamPerformanceFilters) {
  if (filters.startDate || filters.endDate) {
    return `${filters.startDate || "All history"} to ${filters.endDate || "Present"}`;
  }
  const labels: Record<TeamPerformancePeriod, string> = {
    all: "All available history",
    this_week: "This week",
    this_month: "This month",
    last_month: "Last month",
    this_quarter: "This quarter",
    last_quarter: "Last quarter",
    this_year: "This year",
    custom: "Custom range",
  };
  return labels[period];
}

function titleCase(value: string) {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toLocaleUpperCase());
}

function tabId(value: TeamPerformanceTab) {
  return value.toLocaleLowerCase().replace(/\s+/g, "-");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

function isTeamPerformanceData(value: unknown): value is TeamPerformanceData {
  if (
    !isRecord(value) ||
    (value.role !== "manager" && value.role !== "member") ||
    typeof value.currentUserId !== "string" ||
    !Array.isArray(value.managedWorkspaceIds) ||
    !Array.isArray(value.workspaces) ||
    !Array.isArray(value.members) ||
    !Array.isArray(value.departments) ||
    !Array.isArray(value.records) ||
    typeof value.schemaReady !== "boolean" ||
    typeof value.workTrackerReady !== "boolean" ||
    !isRecord(value.readiness)
  ) return false;
  const readinessKeys = ["recurringTasks", "checklistRuns", "taskChecklistPackages", "targets", "attendance", "workTracker", "taskEvidence", "taskHistory", "targetProgress", "attendanceCorrections"];
  const readiness = value.readiness;
  return readinessKeys.every((key) => typeof readiness[key] === "boolean") &&
    value.managedWorkspaceIds.every((id) => typeof id === "string") &&
    value.workspaces.every((workspace) => isRecord(workspace) && typeof workspace.id === "string" && typeof workspace.name === "string") &&
    value.members.every((member) => isRecord(member) && typeof member.id === "string" && typeof member.name === "string" && typeof member.workspaceId === "string" && (member.role === "client_administrator" || member.role === "client_user")) &&
    value.departments.every((department) => isRecord(department) && typeof department.id === "string" && typeof department.name === "string" && typeof department.workspaceId === "string") &&
    value.records.every((record) =>
      isRecord(record) &&
      typeof record.identity === "string" &&
      typeof record.id === "string" &&
      typeof record.workspaceId === "string" &&
      typeof record.workspaceName === "string" &&
      typeof record.title === "string" &&
      typeof record.status === "string" &&
      Array.isArray(record.memberIds) &&
      record.memberIds.every((id) => typeof id === "string") &&
      Array.isArray(record.memberNames) &&
      record.memberNames.every((name) => typeof name === "string") &&
      Array.isArray(record.departmentIds) &&
      Array.isArray(record.departmentNames)
    );
}
