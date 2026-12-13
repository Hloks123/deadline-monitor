"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import useSelectedWorkspace from "@/components/client/useSelectedWorkspace";

type EmployeePerformanceData = {
  schemaReady: boolean;
  role: "client_administrator" | "client_user";
  employees: Array<{ id: string; name: string; role: string; active: boolean }>;
  departments: Array<{ id: string; name: string; description: string; active: boolean }>;
  individualTargets: Array<{
    id: string;
    title: string;
    assigned_user_id: string;
    department_id: string | null;
    due_date: string | null;
    measurement_type: string;
    target_quantity: number | null;
    current_quantity: number | null;
    status: string;
    review_status: string;
  }>;
  teamTargets: Array<{ id: string; team_name: string; title: string; responsible_user_id: string; due_date: string | null; progress: number | null; status: string }>;
  departmentTargets: Array<{ id: string; department_id: string; title: string; responsible_user_id: string; due_date: string | null; target_measurement: string; progress: number | null; status: string }>;
  attendance: Array<{ id: string; user_id: string; attendance_date: string; attendance_category: string; leave_category: string | null; recorded_hours: number | null; notes: string }>;
};

const emptyData: EmployeePerformanceData = {
  schemaReady: false,
  role: "client_user",
  employees: [],
  departments: [],
  individualTargets: [],
  teamTargets: [],
  departmentTargets: [],
  attendance: [],
};

const fieldClass =
  "mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900";

const objectiveTabs = [
  "Overview",
  "Departments",
  "Individual Targets",
  "Team Targets",
  "Departmental Targets",
  "Attendance",
] as const;

type ObjectiveTab = (typeof objectiveTabs)[number];

export default function EmployeePerformancePage() {
  const { workspaceId } = useSelectedWorkspace();
  return (
    <ClientWorkspaceShell title="Workspace Objectives">
      {workspaceId
        ? <EmployeePerformanceContent key={workspaceId} workspaceId={workspaceId} />
        : <p role="status" className="p-6 text-slate-600">Select a Workspace to continue.</p>}
    </ClientWorkspaceShell>
  );
}

function EmployeePerformanceContent({ workspaceId }: { workspaceId: string }) {
  const [data, setData] = useState<EmployeePerformanceData>(emptyData);
  const [activeTab, setActiveTab] = useState<ObjectiveTab>("Overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [departmentName, setDepartmentName] = useState("");
  const [targetTitle, setTargetTitle] = useState("");
  const [assignedUserId, setAssignedUserId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [measurementType, setMeasurementType] = useState("quantity");
  const [targetQuantity, setTargetQuantity] = useState("");
  const [teamName, setTeamName] = useState("");
  const [teamTargetTitle, setTeamTargetTitle] = useState("");
  const [teamResponsibleId, setTeamResponsibleId] = useState("");
  const [departmentTargetTitle, setDepartmentTargetTitle] = useState("");
  const [departmentResponsibleId, setDepartmentResponsibleId] = useState("");
  const [attendanceUserId, setAttendanceUserId] = useState("");
  const [attendanceDate, setAttendanceDate] = useState("");
  const [attendanceCategory, setAttendanceCategory] = useState("present");
  const [progressTargetId, setProgressTargetId] = useState("");
  const [progressNote, setProgressNote] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/client/employee-performance?workspace=${encodeURIComponent(workspaceId)}`,
        { cache: "no-store" },
      );
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result)) {
        throw new Error(errorFrom(result, "Workspace objectives could not be loaded."));
      }
      setData({
        schemaReady: result.schemaReady === true,
        role: result.role === "client_administrator" ? "client_administrator" : "client_user",
        employees: Array.isArray(result.employees) ? result.employees.filter(isEmployee) : [],
        departments: Array.isArray(result.departments) ? result.departments.filter(isDepartment) : [],
        individualTargets: Array.isArray(result.individualTargets) ? result.individualTargets.filter(isIndividualTarget) : [],
        teamTargets: Array.isArray(result.teamTargets) ? result.teamTargets.filter(isTeamTarget) : [],
        departmentTargets: Array.isArray(result.departmentTargets) ? result.departmentTargets.filter(isDepartmentTarget) : [],
        attendance: Array.isArray(result.attendance) ? result.attendance.filter(isAttendance) : [],
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Workspace objectives could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function submitDepartment(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/client/employee-performance?workspace=${encodeURIComponent(workspaceId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "create_department", name: departmentName }),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Department could not be created."));
      setDepartmentName("");
      setNotice("Department created.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Department could not be created.");
    } finally {
      setSaving(false);
    }
  }

  async function submitTeamTarget(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/client/employee-performance?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_team_target",
          teamName,
          title: teamTargetTitle,
          responsibleUserId: teamResponsibleId,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Team target could not be created."));
      setTeamName("");
      setTeamTargetTitle("");
      setTeamResponsibleId("");
      setNotice("Team target created.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Team target could not be created.");
    } finally {
      setSaving(false);
    }
  }

  async function submitDepartmentTarget(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/client/employee-performance?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_department_target",
          departmentId,
          title: departmentTargetTitle,
          responsibleUserId: departmentResponsibleId,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Departmental target could not be created."));
      setDepartmentTargetTitle("");
      setDepartmentResponsibleId("");
      setNotice("Departmental target created.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Departmental target could not be created.");
    } finally {
      setSaving(false);
    }
  }

  async function submitAttendance(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/client/employee-performance?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "record_attendance",
          assignedUserId: attendanceUserId,
          attendanceDate,
          attendanceCategory,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Attendance could not be recorded."));
      setAttendanceUserId("");
      setAttendanceDate("");
      setAttendanceCategory("present");
      setNotice("Attendance record saved.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Attendance could not be recorded.");
    } finally {
      setSaving(false);
    }
  }

  async function submitProgress(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/client/employee-performance?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "submit_progress",
          targetType: "individual",
          targetId: progressTargetId,
          progressNote,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Progress could not be submitted."));
      setProgressTargetId("");
      setProgressNote("");
      setNotice("Progress submitted for Manager review.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Progress could not be submitted.");
    } finally {
      setSaving(false);
    }
  }

  async function submitTarget(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/client/employee-performance?workspace=${encodeURIComponent(workspaceId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create_individual_target",
            title: targetTitle,
            assignedUserId,
            departmentId,
            dueDate,
            measurementType,
            targetQuantity: targetQuantity ? Number(targetQuantity) : null,
          }),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Individual target could not be created."));
      setTargetTitle("");
      setAssignedUserId("");
      setDepartmentId("");
      setDueDate("");
      setTargetQuantity("");
      setNotice("Individual target created.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Individual target could not be created.");
    } finally {
      setSaving(false);
    }
  }

  const completed = data.individualTargets.filter((target) => target.status === "completed").length;
  const outstanding = data.individualTargets.filter((target) => target.status !== "completed" && target.status !== "cancelled").length;
  const overdue = data.individualTargets.filter((target) =>
    target.due_date &&
    target.due_date < new Date().toISOString().slice(0, 10) &&
    target.status !== "completed" &&
    target.status !== "cancelled",
  ).length;

  return (
    <div className="space-y-5 p-4 sm:p-6 lg:p-8">
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-800">{notice}</p>}
      <nav aria-label="Workspace Objectives sections" className="border-b border-slate-200">
        <div role="tablist" aria-label="Workspace Objectives tabs" className="flex min-w-0 gap-1 overflow-x-auto">
          {objectiveTabs.map((tab) => {
            const tabId = `workspace-objectives-tab-${tab.toLowerCase().replaceAll(" ", "-")}`;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                id={tabId}
                aria-selected={activeTab === tab}
                aria-controls="workspace-objectives-panel"
                tabIndex={activeTab === tab ? 0 : -1}
                onClick={() => setActiveTab(tab)}
                onKeyDown={(event) => {
                  const currentIndex = objectiveTabs.indexOf(activeTab);
                  let nextIndex = currentIndex;
                  if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % objectiveTabs.length;
                  if (event.key === "ArrowLeft") nextIndex = (currentIndex + objectiveTabs.length - 1) % objectiveTabs.length;
                  if (event.key === "Home") nextIndex = 0;
                  if (event.key === "End") nextIndex = objectiveTabs.length - 1;
                  if (nextIndex !== currentIndex) {
                    event.preventDefault();
                    const nextTab = objectiveTabs[nextIndex];
                    setActiveTab(nextTab);
                    document.getElementById(`workspace-objectives-tab-${nextTab.toLowerCase().replaceAll(" ", "-")}`)?.focus();
                  }
                }}
                className={`min-h-11 shrink-0 border-b-2 px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${activeTab === tab ? "border-teal-700 text-teal-800" : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"}`}
              >
                {tab}
              </button>
            );
          })}
        </div>
      </nav>
      <div
        id="workspace-objectives-panel"
        role="tabpanel"
        aria-labelledby={`workspace-objectives-tab-${activeTab.toLowerCase().replaceAll(" ", "-")}`}
        tabIndex={0}
        className="space-y-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
      >
      {loading ? (
        <p role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">Loading Workspace objectives…</p>
      ) : !data.schemaReady ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-6">
          <h2 className="text-xl font-bold text-amber-950">Team Performance migration required</h2>
          <p className="mt-2 text-sm text-amber-900">
            The additive database migration is prepared but not applied. Existing tasks and records are unchanged.
          </p>
        </section>
      ) : (
        <>
          {activeTab === "Overview" && (
            <section aria-label="Workspace objective summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {[
              ["Company Members", data.employees.length],
              ["Active Targets", outstanding],
              ["Completed Targets", completed],
              ["Outstanding Targets", outstanding],
              ["Overdue Deliverables", overdue],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-sm text-slate-600">{label}</p>
                <p className="mt-2 text-2xl font-bold text-slate-950">{value}</p>
              </div>
            ))}
            </section>
          )}

          {data.role === "client_administrator" && (
            <div className="space-y-5">
              {activeTab === "Departments" && (
              <form onSubmit={submitDepartment} className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-lg font-bold text-slate-950">Create department</h2>
                <label className="mt-4 block text-sm font-semibold text-slate-700">
                  Department name
                  <input value={departmentName} onChange={(event) => setDepartmentName(event.target.value)} maxLength={100} className={fieldClass} />
                </label>
                <button disabled={saving || !departmentName.trim()} className="mt-4 min-h-11 rounded-lg bg-teal-700 px-5 font-semibold text-white disabled:opacity-50">Save department</button>
              </form>
              )}
              {activeTab === "Individual Targets" && (
              <form onSubmit={submitTarget} className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-lg font-bold text-slate-950">Create individual target</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-semibold text-slate-700 sm:col-span-2">
                    Target title
                    <input value={targetTitle} onChange={(event) => setTargetTitle(event.target.value)} className={fieldClass} />
                  </label>
                  <label className="text-sm font-semibold text-slate-700">
                    Assigned employee
                    <select value={assignedUserId} onChange={(event) => setAssignedUserId(event.target.value)} className={fieldClass}>
                      <option value="">Select employee</option>
                      {data.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-semibold text-slate-700">
                    Department
                    <select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className={fieldClass}>
                      <option value="">No department</option>
                      {data.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-semibold text-slate-700">
                    Due date
                    <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} className={fieldClass} />
                  </label>
                  <label className="text-sm font-semibold text-slate-700">
                    Measurement
                    <select value={measurementType} onChange={(event) => setMeasurementType(event.target.value)} className={fieldClass}>
                      <option value="quantity">Quantity</option>
                      <option value="percentage">Percentage</option>
                      <option value="milestone">Milestones</option>
                      <option value="deliverable">Deliverable</option>
                    </select>
                  </label>
                  {measurementType === "quantity" && (
                    <label className="text-sm font-semibold text-slate-700 sm:col-span-2">
                      Target quantity
                      <input type="number" min="0" value={targetQuantity} onChange={(event) => setTargetQuantity(event.target.value)} className={fieldClass} />
                    </label>
                  )}
                </div>
                <button disabled={saving || !targetTitle.trim() || !assignedUserId} className="mt-4 min-h-11 rounded-lg bg-teal-700 px-5 font-semibold text-white disabled:opacity-50">Save target</button>
              </form>
              )}
            </div>
          )}

          <div className="space-y-5">
            {data.role === "client_administrator" && (
              <>
                {activeTab === "Team Targets" && (
                <form onSubmit={submitTeamTarget} className="rounded-xl border border-slate-200 bg-white p-5">
                  <h2 className="font-bold text-slate-950">Create team target</h2>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">Team name<input value={teamName} onChange={(event) => setTeamName(event.target.value)} className={fieldClass} /></label>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">Target title<input value={teamTargetTitle} onChange={(event) => setTeamTargetTitle(event.target.value)} className={fieldClass} /></label>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">Responsible Manager
                    <select value={teamResponsibleId} onChange={(event) => setTeamResponsibleId(event.target.value)} className={fieldClass}>
                      <option value="">Select Manager</option>
                      {data.employees.filter((employee) => employee.role === "client_administrator").map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                    </select>
                  </label>
                  <button disabled={saving || !teamName.trim() || !teamTargetTitle.trim() || !teamResponsibleId} className="mt-4 min-h-11 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Save team target</button>
                </form>
                )}
                {activeTab === "Departmental Targets" && (
                <form onSubmit={submitDepartmentTarget} className="rounded-xl border border-slate-200 bg-white p-5">
                  <h2 className="font-bold text-slate-950">Create departmental target</h2>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">Department
                    <select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className={fieldClass}>
                      <option value="">Select department</option>
                      {data.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                    </select>
                  </label>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">Target title<input value={departmentTargetTitle} onChange={(event) => setDepartmentTargetTitle(event.target.value)} className={fieldClass} /></label>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">Responsible Manager
                    <select value={departmentResponsibleId} onChange={(event) => setDepartmentResponsibleId(event.target.value)} className={fieldClass}>
                      <option value="">Select Manager</option>
                      {data.employees.filter((employee) => employee.role === "client_administrator").map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                    </select>
                  </label>
                  <button disabled={saving || !departmentId || !departmentTargetTitle.trim() || !departmentResponsibleId} className="mt-4 min-h-11 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Save departmental target</button>
                </form>
                )}
                {activeTab === "Attendance" && (
                <form onSubmit={submitAttendance} className="rounded-xl border border-slate-200 bg-white p-5">
                  <h2 className="font-bold text-slate-950">Record attendance</h2>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">Employee
                    <select value={attendanceUserId} onChange={(event) => setAttendanceUserId(event.target.value)} className={fieldClass}>
                      <option value="">Select employee</option>
                      {data.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                    </select>
                  </label>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">Date<input type="date" value={attendanceDate} onChange={(event) => setAttendanceDate(event.target.value)} className={fieldClass} /></label>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">Category
                    <select value={attendanceCategory} onChange={(event) => setAttendanceCategory(event.target.value)} className={fieldClass}>
                      {["present","absent","leave","remote","late","half_day"].map((category) => <option key={category} value={category}>{category.replaceAll("_", " ")}</option>)}
                    </select>
                  </label>
                  <button disabled={saving || !attendanceUserId || !attendanceDate} className="mt-4 min-h-11 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Save attendance</button>
                </form>
                )}
              </>
            )}
          </div>

          {activeTab === "Departments" && (
            <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 p-5"><h2 className="text-lg font-bold text-slate-950">Departments</h2></div>
              {data.departments.length === 0
                ? <p className="p-6 text-sm text-slate-600">No departments have been recorded.</p>
                : (
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-slate-700"><tr><th className="p-3">Department</th><th className="p-3">Description</th><th className="p-3">Status</th></tr></thead>
                    <tbody>
                      {data.departments.map((department) => (
                        <tr key={department.id} className="border-t border-slate-100">
                          <td className="p-3 font-semibold text-slate-900">{department.name}</td>
                          <td className="p-3">{department.description || "-"}</td>
                          <td className="p-3">{department.active ? "Active" : "Inactive"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
            </section>
          )}

          {activeTab === "Overview" && data.role === "client_user" && (
            <form onSubmit={submitProgress} className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="font-bold text-slate-950">Submit target progress</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-semibold text-slate-700">My target
                  <select value={progressTargetId} onChange={(event) => setProgressTargetId(event.target.value)} className={fieldClass}>
                    <option value="">Select target</option>
                    {data.individualTargets.map((target) => <option key={target.id} value={target.id}>{target.title}</option>)}
                  </select>
                </label>
                <label className="text-sm font-semibold text-slate-700">Progress note
                  <input value={progressNote} onChange={(event) => setProgressNote(event.target.value)} maxLength={2000} className={fieldClass} />
                </label>
              </div>
              <button disabled={saving || !progressTargetId || !progressNote.trim()} className="mt-4 min-h-11 rounded-lg bg-teal-700 px-5 font-semibold text-white disabled:opacity-50">Submit for review</button>
            </form>
          )}

          {data.role === "client_administrator" && (
            <div className="space-y-5">
              {activeTab === "Team Targets" && (
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-200 p-5"><h2 className="text-lg font-bold text-slate-950">Team targets</h2></div>
                {data.teamTargets.length === 0
                  ? <p className="p-6 text-sm text-slate-600">No team targets have been recorded.</p>
                  : <table className="w-full text-left text-sm">{data.teamTargets.map((target) => <tbody key={target.id}><tr className="border-t border-slate-100"><td className="p-3 font-semibold">{target.team_name}</td><td className="p-3">{target.title}</td><td className="p-3">{target.status}</td></tr></tbody>)}</table>}
              </div>
              )}
              {activeTab === "Departmental Targets" && (
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-200 p-5"><h2 className="text-lg font-bold text-slate-950">Departmental targets</h2></div>
                {data.departmentTargets.length === 0
                  ? <p className="p-6 text-sm text-slate-600">No departmental targets have been recorded.</p>
                  : <table className="w-full text-left text-sm">{data.departmentTargets.map((target) => <tbody key={target.id}><tr className="border-t border-slate-100"><td className="p-3 font-semibold">{target.title}</td><td className="p-3">{target.target_measurement || "Deliverable"}</td><td className="p-3">{target.status}</td></tr></tbody>)}</table>}
              </div>
              )}
            </div>
          )}

          {activeTab === "Individual Targets" && (
          <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 p-5">
              <h2 className="text-lg font-bold text-slate-950">Individual targets</h2>
            </div>
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-slate-50 text-slate-700">
                <tr>{["Target", "Assigned employee", "Due date", "Measurement", "Progress", "Status", "Review"].map((heading) => <th key={heading} className="p-3">{heading}</th>)}</tr>
              </thead>
              <tbody>
                {data.individualTargets.map((target) => (
                  <tr key={target.id} className="border-t border-slate-100">
                    <td className="p-3 font-semibold text-slate-900">{target.title}</td>
                    <td className="p-3">{data.employees.find((employee) => employee.id === target.assigned_user_id)?.name || "Employee"}</td>
                    <td className="p-3">{target.due_date || "Not set"}</td>
                    <td className="p-3">{target.measurement_type}</td>
                    <td className="p-3">{target.measurement_type === "quantity" && target.target_quantity ? `${target.current_quantity ?? 0} / ${target.target_quantity}` : "Recorded status"}</td>
                    <td className="p-3">{target.status.replaceAll("_", " ")}</td>
                    <td className="p-3">{target.review_status.replaceAll("_", " ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.individualTargets.length === 0 && <p className="p-6 text-sm text-slate-600">No individual targets have been recorded.</p>}
          </section>
          )}

          {activeTab === "Attendance" && (
          <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 p-5"><h2 className="text-lg font-bold text-slate-950">Attendance register</h2></div>
            {data.attendance.length === 0
              ? <p className="p-6 text-sm text-slate-600">No attendance records have been recorded.</p>
              : (
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="bg-slate-50"><tr>{["Employee","Date","Category","Hours","Notes"].map((heading) => <th key={heading} className="p-3">{heading}</th>)}</tr></thead>
                  <tbody>
                    {data.attendance.map((record) => (
                      <tr key={record.id} className="border-t border-slate-100">
                        <td className="p-3">{data.employees.find((employee) => employee.id === record.user_id)?.name || "Employee"}</td>
                        <td className="p-3">{record.attendance_date}</td>
                        <td className="p-3">{record.attendance_category.replaceAll("_", " ")}</td>
                        <td className="p-3">{record.recorded_hours ?? "-"}</td>
                        <td className="p-3">{record.notes || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
          </section>
          )}
        </>
      )}
    </div>
    </div>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

function isEmployee(value: unknown): value is EmployeePerformanceData["employees"][number] {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" &&
    typeof value.role === "string" && typeof value.active === "boolean";
}

function isDepartment(value: unknown): value is EmployeePerformanceData["departments"][number] {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" &&
    typeof value.description === "string" && typeof value.active === "boolean";
}

function isIndividualTarget(value: unknown): value is EmployeePerformanceData["individualTargets"][number] {
  return isRecord(value) && typeof value.id === "string" && typeof value.title === "string" &&
    typeof value.assigned_user_id === "string" &&
    (value.department_id === null || typeof value.department_id === "string") &&
    (value.due_date === null || typeof value.due_date === "string") &&
    typeof value.measurement_type === "string" &&
    (value.target_quantity === null || typeof value.target_quantity === "number") &&
    (value.current_quantity === null || typeof value.current_quantity === "number") &&
    typeof value.status === "string" && typeof value.review_status === "string";
}

function isTeamTarget(value: unknown): value is EmployeePerformanceData["teamTargets"][number] {
  return isRecord(value) && typeof value.id === "string" &&
    typeof value.team_name === "string" && typeof value.title === "string" &&
    typeof value.responsible_user_id === "string" &&
    (value.due_date === null || typeof value.due_date === "string") &&
    (value.progress === null || typeof value.progress === "number") &&
    typeof value.status === "string";
}

function isDepartmentTarget(value: unknown): value is EmployeePerformanceData["departmentTargets"][number] {
  return isRecord(value) && typeof value.id === "string" &&
    typeof value.department_id === "string" && typeof value.title === "string" &&
    typeof value.responsible_user_id === "string" &&
    (value.due_date === null || typeof value.due_date === "string") &&
    typeof value.target_measurement === "string" &&
    (value.progress === null || typeof value.progress === "number") &&
    typeof value.status === "string";
}

function isAttendance(value: unknown): value is EmployeePerformanceData["attendance"][number] {
  return isRecord(value) && typeof value.id === "string" &&
    typeof value.user_id === "string" && typeof value.attendance_date === "string" &&
    typeof value.attendance_category === "string" &&
    (value.leave_category === null || typeof value.leave_category === "string") &&
    (value.recorded_hours === null || typeof value.recorded_hours === "number") &&
    typeof value.notes === "string";
}
