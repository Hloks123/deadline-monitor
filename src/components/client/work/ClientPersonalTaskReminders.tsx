"use client";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Reminder = { id: string; title: string; description: string; next_reminder_at: string; timezone: string; repeat_rule: string; status: string };
export default function ClientPersonalTaskReminders({ taskId, workspaceId }: { taskId: string; workspaceId: string }) {
  const enabled = process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED === "true";
  const base = `/api/client/tasks/${encodeURIComponent(taskId)}/personal-reminders`;
  const query = `?workspace=${encodeURIComponent(workspaceId)}`;
  const [items, setItems] = useState<Reminder[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState("");
  const [rule, setRule] = useState("once");
  const [timezone, setTimezone] = useState("Africa/Johannesburg");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const response = await fetch(base + query, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok || !Array.isArray(data.reminders)) throw new Error(data.error || "Unable to load reminders.");
    setItems(data.reminders);
  }, [base, query]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const timer = window.setTimeout(() => { void load().catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load reminders."); }); }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [enabled, load]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const at = new Date(date);
    if (!title.trim() || !date || !Number.isFinite(at.getTime())) { setError("Enter a title and valid date/time."); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch(base + query, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, description, nextReminderAt: at.toISOString(), repeatRule: rule, timezone }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Could not create reminder.");
      setTitle(""); setDescription(""); setDate(""); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create reminder."); }
    finally { setBusy(false); }
  }
  async function change(item: Reminder, action: "stop" | "restart" | "snooze" | "delete") {
    if (busy) return;
    if (action === "delete" && !window.confirm("Delete this personal reminder?")) return;
    setBusy(true); setError("");
    try {
      const payload = action === "stop" ? { status: "stopped" } : action === "restart" ? { status: "active" } :
        { nextReminderAt: getSnoozeTime(), status: "active" };
      const response = await fetch(`${base}/${encodeURIComponent(item.id)}${query}`, {
        method: action === "delete" ? "DELETE" : "PATCH",
        ...(action !== "delete" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}),
      });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Reminder update failed.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Reminder update failed."); }
    finally { setBusy(false); }
  }
  if (!enabled) return <p className="dm-supporting-text">Personal reminder scheduling is awaiting Development schema approval and activation.</p>;
  return <div className="space-y-4">
    <form onSubmit={(event) => void create(event)} className="space-y-2 rounded border p-3">
      <h3 className="font-semibold">Create personal reminder</h3>
      <label className="block">Title <input required maxLength={200} className="w-full rounded border p-2" value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block">Description <textarea maxLength={1000} className="w-full rounded border p-2" value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      <label className="block">Date and time <input required type="datetime-local" className="w-full rounded border p-2" value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <label className="block">Repeat <select className="w-full rounded border p-2" value={rule} onChange={(event) => setRule(event.target.value)}>
        <option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
      </select></label>
      <label className="block">Time zone <input className="w-full rounded border p-2" value={timezone} onChange={(event) => setTimezone(event.target.value)} /></label>
      <button type="submit" disabled={busy}>Save reminder</button>
    </form>
    {error && <p role="alert" className="dm-explorer-alert">{error}</p>}
    <ul className="space-y-2">{items.map((item) => <li key={item.id} className="rounded border p-3">
      <strong>{item.title}</strong><p>{item.description}</p>
      <p>{new Date(item.next_reminder_at).toLocaleString()} · {item.repeat_rule} · {item.status}</p>
      <div className="flex flex-wrap gap-3">
        {item.status === "active" ? <button type="button" disabled={busy} onClick={() => void change(item, "stop")}>Stop</button> : <button type="button" disabled={busy} onClick={() => void change(item, "restart")}>Restart</button>}
        <button type="button" disabled={busy} onClick={() => void change(item, "snooze")}>Snooze 15 minutes</button>
        <button type="button" disabled={busy} onClick={() => void change(item, "delete")}>Delete</button>
      </div>
    </li>)}</ul>
  </div>;
}

function getSnoozeTime() {
  return new Date(Date.now() + 15 * 60000).toISOString();
}
