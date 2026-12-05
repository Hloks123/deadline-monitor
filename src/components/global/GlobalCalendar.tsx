"use client";

import { useMemo, useState } from "react";
import CalendarAgendaView from "@/components/client/calendar/CalendarAgendaView";
import CalendarDayPanel from "@/components/client/calendar/CalendarDayPanel";
import CalendarMonthView from "@/components/client/calendar/CalendarMonthView";
import CalendarWeekView from "@/components/client/calendar/CalendarWeekView";
import {
  formatCalendarDate, formatCalendarMonth, getCalendarWeekDays, getMonthGridDays,
  monthKeyFromDate, shiftCalendarDate, shiftMonth,
} from "@/components/client/calendar/calendarUtils";
import { getActivitiesForDate, getActivitiesForMonth, getActivitiesForWeek } from "@/lib/clientActivities";
import { clientBusinessToday } from "@/lib/clientWorkspaceSelectors";
import { globalCalendarActivities, type GlobalOperations } from "@/lib/globalOperationsSelectors";

export default function GlobalCalendar({ data }: { data: GlobalOperations }) {
  const today = clientBusinessToday();
  const [view, setView] = useState<"month" | "week" | "agenda">("month");
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [date, setDate] = useState(today);
  const [workspaceId, setWorkspaceId] = useState("all");
  const [dayOpen, setDayOpen] = useState(false);
  const activities = useMemo(() => globalCalendarActivities(data.items, today, workspaceId), [data.items, today, workspaceId]);
  const days = getCalendarWeekDays(date);
  const heading = view === "week"
    ? `${formatCalendarDate(days[0], { weekday: "short", day: "numeric", month: "short" })} - ${formatCalendarDate(days[6], { weekday: "short", day: "numeric", month: "short", year: "numeric" })}`
    : formatCalendarMonth(month);

  function navigate(offset: number) {
    if (view === "week") {
      const next = shiftCalendarDate(date, offset * 7);
      setDate(next);
      setMonth(monthKeyFromDate(next));
    } else {
      const next = shiftMonth(month, offset);
      setMonth(next);
      setDate(`${next}-01`);
    }
  }

  return (
    <>
      <section aria-label="Calendar controls" className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { setDate(today); setMonth(today.slice(0, 7)); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">Today</button>
          <button type="button" onClick={() => navigate(-1)} aria-label={`Previous ${view === "week" ? "week" : "month"}`} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">Previous</button>
          <button type="button" onClick={() => navigate(1)} aria-label={`Next ${view === "week" ? "week" : "month"}`} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">Next</button>
          <h2 className="text-xl font-bold">{heading}</h2>
          <div className="ml-auto flex gap-1" role="group" aria-label="Calendar view">
            {(["month", "week", "agenda"] as const).map((option) => (
              <button key={option} type="button" aria-pressed={view === option} onClick={() => setView(option)}
                className={`rounded-lg px-3 py-2 text-sm font-semibold ${view === option ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700"}`}>
                {option[0].toUpperCase() + option.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <label className="mt-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
          Workspace
          <select value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="all">All Workspaces</option>
            {data.workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name || workspace.id}</option>)}
          </select>
        </label>
        <p className="mt-2 text-xs text-slate-600">Record expiries and tasks assigned to you. Browser-local activities are not included.</p>
      </section>
      <section aria-label={`${heading} ${view} view`}>
        {view === "month" && <CalendarMonthView days={getMonthGridDays(month)} month={month} today={today} selectedDate={date} activities={activities}
          onSelectDate={(selected) => { setDate(selected); setMonth(monthKeyFromDate(selected)); setDayOpen(true); }} />}
        {view === "week" && <CalendarWeekView days={days} today={today} activities={getActivitiesForWeek(activities, date)} />}
        {view === "agenda" && <CalendarAgendaView month={month} today={today} activities={getActivitiesForMonth(activities, month)} />}
      </section>
      {dayOpen && <CalendarDayPanel date={date} today={today} activities={getActivitiesForDate(activities, date)} onClose={() => setDayOpen(false)} organisationLabel="Workspace" />}
    </>
  );
}
