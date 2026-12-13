"use client";

import { ChangeEvent, useCallback, useEffect, useState } from "react";

type ProofFile = {
  id: string;
  submission_id: string;
  file_name: string;
};

type ProofSubmission = {
  id: string;
  status: "submitted" | "approved" | "rejected";
  rejection_reason: string;
  created_at: string;
  files: ProofFile[];
};

export default function ClientTaskProof({
  taskId,
  taskStatus,
  workspaceId,
  manager,
}: {
  taskId: string;
  taskStatus: string;
  workspaceId: string;
  manager: boolean;
}) {
  const [submissions, setSubmissions] = useState<ProofSubmission[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadSubmissions = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/client/tasks/proof?workspace=${encodeURIComponent(workspaceId)}&taskId=${encodeURIComponent(taskId)}`,
        { cache: "no-store" },
      );
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !Array.isArray(result.submissions)) {
        throw new Error(errorFrom(result, "Task evidence could not be loaded."));
      }
      if (!result.submissions.every(isProofSubmission)) {
        throw new Error("Task evidence returned invalid data.");
      }
      setSubmissions(result.submissions);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Task evidence could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [taskId, workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => void loadSubmissions(),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [loadSubmissions]);

  async function submitEvidence(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (files.length === 0) {
      setError("Choose at least one evidence file.");
      return;
    }
    const formData = new FormData();
    formData.append("taskId", taskId);
    files.forEach((file) => formData.append("files", file));
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/client/tasks/proof?workspace=${encodeURIComponent(workspaceId)}`,
        { method: "POST", body: formData },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Evidence could not be submitted."));
      setFiles([]);
      await loadSubmissions();
      window.dispatchEvent(new CustomEvent("deadline-monitor-client-tasks-updated"));
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Evidence could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  async function review(submissionId: string, decision: "approved" | "rejected") {
    const reason = (reasons[submissionId] || "").trim();
    if (decision === "rejected" && !reason) {
      setError("Enter a reason before rejecting evidence.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/client/tasks/proof?workspace=${encodeURIComponent(workspaceId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            taskId,
            submissionId,
            decision,
            ...(decision === "rejected" ? { reason } : {}),
          }),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Evidence could not be reviewed."));
      await loadSubmissions();
      window.dispatchEvent(new CustomEvent("deadline-monitor-client-tasks-updated"));
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "Evidence could not be reviewed.");
    } finally {
      setBusy(false);
    }
  }

  const currentSubmission = submissions[0];
  const canSubmit = !manager &&
    ["accepted", "in_progress"].includes(taskStatus) &&
    !submissions.some((submission) =>
      submission.status === "submitted" || submission.status === "approved",
    );

  return (
    <section className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3" aria-label="Proof of completion">
      <h3 className="font-semibold text-slate-900">Proof of completion</h3>
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      {loading && <p role="status" className="text-sm text-slate-600">Loading evidence…</p>}
      {!loading && submissions.length === 0 && <p className="text-sm text-slate-600">No evidence submitted yet.</p>}
      {submissions.map((submission) => (
        <article key={submission.id} className="space-y-2 rounded border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold capitalize text-slate-800">
              {submission.status} · {new Date(submission.created_at).toLocaleString()}
            </p>
            {submission.status === "rejected" && submission.rejection_reason && (
              <p className="basis-full text-sm text-red-800">
                Manager reason: {submission.rejection_reason}
              </p>
            )}
          </div>
          <ul className="list-inside list-disc space-y-1 text-sm">
            {submission.files.map((file) => (
              <li key={file.id}>
                <a
                  className="text-teal-800 underline"
                  href={`/api/client/tasks/proof/files/${encodeURIComponent(file.id)}?workspace=${encodeURIComponent(workspaceId)}`}
                >
                  {file.file_name}
                </a>
              </li>
            ))}
          </ul>
          {manager && submission.status === "submitted" && (
            <div className="space-y-2 border-t border-slate-200 pt-2">
              <label className="block text-sm font-medium text-slate-700">
                Rejection reason (required to reject)
                <textarea
                  maxLength={1000}
                  rows={2}
                  value={reasons[submission.id] || ""}
                  onChange={(event) => setReasons((current) => ({
                    ...current,
                    [submission.id]: event.target.value,
                  }))}
                  className="mt-1 w-full rounded border border-slate-300 p-2"
                />
              </label>
              <div className="flex gap-2">
                <button disabled={busy} type="button" onClick={() => void review(submission.id, "approved")} className="rounded bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Approve</button>
                <button disabled={busy} type="button" onClick={() => void review(submission.id, "rejected")} className="rounded border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">Reject</button>
              </div>
            </div>
          )}
        </article>
      ))}
      {canSubmit && (
        <form onSubmit={submitEvidence} className="space-y-2 border-t border-slate-200 pt-3">
          {currentSubmission?.status === "rejected" && (
            <p className="text-sm text-slate-700">Add evidence and resubmit for Manager review.</p>
          )}
          <label className="block text-sm font-medium text-slate-700">
            Attach supporting evidence
            <input
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp"
              onChange={(event: ChangeEvent<HTMLInputElement>) => setFiles(
                Array.from(event.target.files ?? []),
              )}
              className="mt-1 block w-full text-sm"
            />
          </label>
          <p className="text-xs text-slate-600">PDF, Word, Excel, or images. Up to 5 files, 10 MB each.</p>
          {files.length > 0 && <p className="text-sm text-slate-700">{files.length} file(s) selected.</p>}
          <button disabled={busy || files.length === 0} type="submit" className="rounded bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Submit for review</button>
        </form>
      )}
    </section>
  );
}

function isProofSubmission(value: unknown): value is ProofSubmission {
  return isRecord(value) &&
    typeof value.id === "string" &&
    (value.status === "submitted" || value.status === "approved" || value.status === "rejected") &&
    typeof value.rejection_reason === "string" &&
    typeof value.created_at === "string" &&
    Array.isArray(value.files) &&
    value.files.every((file) =>
      isRecord(file) &&
      typeof file.id === "string" &&
      typeof file.submission_id === "string" &&
      typeof file.file_name === "string",
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : fallback;
}
