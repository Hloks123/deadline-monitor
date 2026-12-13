"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Note = { id: string; created_by: string; file_name: string; content_type: string; size_bytes: number; created_at: string };
export default function ClientTaskVoiceNotes({ taskId, workspaceId, userId, people }: {
  taskId: string; workspaceId: string; userId: string; people: Array<{ id: string; name: string }>;
}) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const previewAudio = useRef<HTMLAudioElement | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const base = `/api/client/tasks/${encodeURIComponent(taskId)}/voice-notes`;
  const query = `?workspace=${encodeURIComponent(workspaceId)}`;
  const enabled = process.env.NEXT_PUBLIC_PHASE5_VOICE_NOTES_ENABLED === "true";
  const load = useCallback(async () => {
    const response = await fetch(base + query, { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok || !Array.isArray(payload.notes)) throw new Error(payload.error || "Could not load Voice Notes.");
    setNotes(payload.notes);
  }, [base, query]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void load().catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load Voice Notes.");
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [enabled, load]);
  useEffect(() => {
    const audio = previewAudio.current;
    if (!audio || !file) return;
    const url = URL.createObjectURL(file);
    audio.src = url;
    return () => {
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(url);
    };
  }, [file]);
  useEffect(() => () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
    stream.current?.getTracks().forEach((track) => track.stop());
  }, []);

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { setError("Audio recording is not supported by this browser."); return; }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/webm", "audio/ogg", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
      if (!mime) { media.getTracks().forEach((track) => track.stop()); setError("This browser has no supported audio recording format. Upload an audio file instead."); return; }
      stream.current = media;
      const chunks: BlobPart[] = [];
      const r = new MediaRecorder(media, { mimeType: mime });
      recorder.current = r;
      r.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      r.onstop = () => {
        media.getTracks().forEach((track) => track.stop());
        stream.current = null;
        setRecording(false);
        if (chunks.length) {
          const ext = mime.includes("webm") ? "webm" : mime.includes("ogg") ? "ogg" : "m4a";
          setFile(new File(chunks, `voice-note-${Date.now()}.${ext}`, { type: mime }));
        }
      };
      r.start(); setRecording(true); setError("");
    } catch { setError("Microphone access was unavailable."); }
  }
  async function upload() {
    if (!file || busy) return;
    setBusy(true); setError("");
    try {
      const form = new FormData(); form.append("file", file);
      const response = await fetch(base + query, { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Upload failed.");
      setFile(null); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Upload failed."); }
    finally { setBusy(false); }
  }
  async function remove(note: Note) {
    if (note.created_by !== userId || !window.confirm("Permanently delete your Voice Note? This cannot be undone.")) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`${base}/${encodeURIComponent(note.id)}${query}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Deletion failed.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Deletion failed."); }
    finally { setBusy(false); }
  }
  if (!enabled) return <p role="status" className="dm-supporting-text">Additional Voice Notes will be available after the Development database migration is approved and activated.</p>;
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy || recording} onClick={() => void start()}>Start recording</button>
      {recording && <button type="button" onClick={() => recorder.current?.stop()}>Stop recording</button>}
      <label>Upload audio <input type="file" accept=".webm,.ogg,.wav,.m4a,.mp4,audio/*" disabled={busy || recording} onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
    </div>
    {file && <div className="space-y-2"><p>{file.name} ({Math.ceil(file.size / 1024)} KB)</p>
      <audio ref={previewAudio} controls aria-label="Preview selected recording" />
      <button type="button" disabled={busy || file.size > 10 * 1024 * 1024} onClick={() => void upload()}>Save Voice Note</button>
      <button type="button" disabled={busy} onClick={() => setFile(null)}>Discard</button></div>}
    {error && <p role="alert" className="dm-explorer-alert">{error}</p>}
    {notes.length === 0 && <p>No additional Voice Notes yet.</p>}
    <ul className="space-y-3">{notes.map((note) => <li key={note.id} className="rounded border p-3">
      <p>{note.file_name} · {people.find((person) => person.id === note.created_by)?.name ?? "Workspace participant"} · {new Date(note.created_at).toLocaleString()}</p>
      <audio controls preload="none" src={`${base}/${encodeURIComponent(note.id)}${query}`} aria-label={`Play ${note.file_name}`} />
      {note.created_by === userId && <button type="button" disabled={busy} onClick={() => void remove(note)}>Permanently delete my recording</button>}
    </li>)}</ul>
  </div>;
}
