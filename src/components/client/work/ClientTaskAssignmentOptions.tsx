"use client";

import type { RefObject } from "react";

export default function ClientTaskAssignmentOptions({
  requiresCompletionEvidence,
  onEvidenceChange,
  voiceRecording,
  voiceNote,
  voiceError,
  voicePreview,
  busy,
  onStartRecording,
  onStopRecording,
  onDeleteRecording,
}: {
  requiresCompletionEvidence: boolean;
  onEvidenceChange: (checked: boolean) => void;
  voiceRecording: boolean;
  voiceNote: Blob | null;
  voiceError: string;
  voicePreview: RefObject<HTMLAudioElement | null>;
  busy: boolean;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onDeleteRecording: () => void;
}) {
  return (
    <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3 md:col-span-2">
      <legend className="px-1 text-sm font-semibold text-slate-700">Task options</legend>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={requiresCompletionEvidence}
          onChange={(event) => onEvidenceChange(event.target.checked)}
        />
        Attach proof of completion
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {!voiceRecording
          ? <button type="button" disabled={busy} onClick={onStartRecording} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">Record voice note</button>
          : <button type="button" onClick={onStopRecording} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700">Stop recording</button>}
        {voiceNote && <button type="button" onClick={onDeleteRecording} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700">Delete and rerecord</button>}
        {voiceNote && <audio ref={voicePreview} controls preload="metadata" aria-label="Preview voice note" />}
      </div>
      {voiceError && <p role="alert" className="text-sm text-red-800">{voiceError}</p>}
    </fieldset>
  );
}
