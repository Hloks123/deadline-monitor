"use client";

import Image from "next/image";
import { ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import useClientWorkspaceData from "@/components/client/useClientWorkspaceData";

type Branding = {
  companyName: string;
  primaryColor: string | null;
  accentColor: string | null;
  hasLogo: boolean;
  includePreparerBranding: boolean;
};
type Preparer = { name: string; hasLogo: boolean };

export default function ClientWorkspaceBranding({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { role, authOrganisationId } = useClientWorkspaceData({
    includePrototypeWork: false,
  });
  const [branding, setBranding] = useState<Branding>({
    companyName: "",
    primaryColor: "#0f766e",
    accentColor: "#14b8a6",
    hasLogo: false,
    includePreparerBranding: false,
  });
  const [preparer, setPreparer] = useState<Preparer>({ name: "", hasLogo: false });
  const [logo, setLogo] = useState<File | null>(null);
  const [preparerLogo, setPreparerLogo] = useState<File | null>(null);
  const [preparerName, setPreparerName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<string | null>(null);
  const [savedPreparerBranding, setSavedPreparerBranding] = useState(false);
  const requestId = useRef(0);
  const selectedWorkspaceId = useRef(workspaceId);
  useEffect(() => {
    selectedWorkspaceId.current = workspaceId;
  }, [workspaceId]);
  const isManager = role === "client_administrator" &&
    authOrganisationId === workspaceId;

  const load = useCallback(async (signal?: AbortSignal) => {
    const currentRequestId = ++requestId.current;
    const isCurrent = () =>
      requestId.current === currentRequestId &&
      selectedWorkspaceId.current === workspaceId &&
      !signal?.aborted;
    if (!workspaceId || !isManager) {
      if (isCurrent()) {
        setLoading(false);
        setLoadedWorkspaceId(workspaceId);
      }
      return;
    }
    setLoading(true);
    setLoadedWorkspaceId(null);
    setError("");
    try {
      const response = await fetch(
        `/api/client/branding?workspace=${encodeURIComponent(workspaceId)}`,
        { cache: "no-store", signal },
      );
      const result: unknown = await response.json();
      const next = isRecord(result) ? result.branding : null;
      if (!response.ok || !isBranding(next)) {
        throw new Error(errorFrom(result, "Workspace branding could not be loaded."));
      }
      if (!isCurrent()) return;
      setBranding(next);
      setSavedPreparerBranding(next.includePreparerBranding);
      const preparerResponse = await fetch(
        `/api/client/branding/preparer?workspace=${encodeURIComponent(workspaceId)}`,
        { cache: "no-store", signal },
      );
      const preparerResult: unknown = await preparerResponse.json();
      const nextPreparer = isRecord(preparerResult) ? preparerResult.preparer : null;
      if (!preparerResponse.ok || !isPreparer(nextPreparer)) {
        throw new Error(errorFrom(preparerResult, "Authorised preparer details could not be loaded."));
      }
      if (!isCurrent()) return;
      setPreparer(nextPreparer);
      setPreparerName(nextPreparer.name);
      setLoadedWorkspaceId(workspaceId);
    } catch (loadError) {
      if (isCurrent()) {
        setError(loadError instanceof Error ? loadError.message : "Workspace branding could not be loaded.");
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [isManager, workspaceId]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => void load(controller.signal),
      0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load]);

  function chooseLogo(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setLogo(file);
    setError("");
  }

  async function save() {
    const targetWorkspaceId = workspaceId;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      let body: BodyInit;
      const headers: Record<string, string> = {};
      if (logo) {
        const formData = new FormData();
        formData.append("companyName", branding.companyName);
        formData.append("primaryColor", branding.primaryColor || "");
        formData.append("accentColor", branding.accentColor || "");
        formData.append("logo", logo);
        body = formData;
      } else {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify({
          companyName: branding.companyName,
          primaryColor: branding.primaryColor,
          accentColor: branding.accentColor,
          includePreparerBranding: branding.includePreparerBranding,
        });
      }
      const response = await fetch(
        `/api/client/branding?workspace=${encodeURIComponent(workspaceId)}`,
        { method: "PATCH", headers, body },
      );
      const result: unknown = await response.json();
      const next = isRecord(result) ? result.branding : null;
      if (!response.ok || !isBranding(next)) {
        throw new Error(errorFrom(result, "Workspace branding could not be saved."));
      }
      if (selectedWorkspaceId.current !== targetWorkspaceId) return;
      setBranding(next);
      setSavedPreparerBranding(next.includePreparerBranding);
      setLogo(null);
      setNotice("Workspace branding saved.");
      window.dispatchEvent(new CustomEvent("deadline-monitor-workspace-branding-updated"));
    } catch (saveError) {
      if (selectedWorkspaceId.current === targetWorkspaceId) {
        setError(saveError instanceof Error ? saveError.message : "Workspace branding could not be saved.");
      }
    } finally {
      if (selectedWorkspaceId.current === targetWorkspaceId) setSaving(false);
    }
  }

  async function savePreparerBrandingPreference() {
    const targetWorkspaceId = workspaceId;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/client/branding?workspace=${encodeURIComponent(targetWorkspaceId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            includePreparerBranding: branding.includePreparerBranding,
          }),
        },
      );
      const result: unknown = await response.json();
      const next = isRecord(result) ? result.branding : null;
      if (!response.ok || !isBranding(next)) {
        throw new Error(errorFrom(result, "Preparer branding preference could not be saved."));
      }
      if (selectedWorkspaceId.current !== targetWorkspaceId) return;
      setBranding(next);
      setSavedPreparerBranding(next.includePreparerBranding);
      setNotice("Authorised preparer branding preference saved.");
    } catch (saveError) {
      if (selectedWorkspaceId.current === targetWorkspaceId) {
        setError(saveError instanceof Error ? saveError.message : "Preparer branding preference could not be saved.");
      }
    } finally {
      if (selectedWorkspaceId.current === targetWorkspaceId) setSaving(false);
    }
  }

  async function savePreparer() {
    const targetWorkspaceId = workspaceId;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      let response: Response;
      if (preparerLogo) {
        const formData = new FormData();
        formData.append("preparerName", preparerName);
        formData.append("logo", preparerLogo);
        response = await fetch(
          `/api/client/branding/preparer?workspace=${encodeURIComponent(workspaceId)}`,
          { method: "PATCH", body: formData },
        );
      } else {
        response = await fetch(
          `/api/client/branding/preparer?workspace=${encodeURIComponent(workspaceId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ preparerName }),
          },
        );
      }
      const result: unknown = await response.json();
      const next = isRecord(result) ? result.preparer : null;
      if (!response.ok || !isPreparer(next)) {
        throw new Error(errorFrom(result, "Authorised preparer details could not be saved."));
      }
      if (selectedWorkspaceId.current !== targetWorkspaceId) return;
      setPreparer(next);
      setPreparerName(next.name);
      setPreparerLogo(null);
      setNotice("Authorised preparer details saved.");
    } catch (saveError) {
      if (selectedWorkspaceId.current === targetWorkspaceId) {
        setError(saveError instanceof Error ? saveError.message : "Authorised preparer details could not be saved.");
      }
    } finally {
      if (selectedWorkspaceId.current === targetWorkspaceId) setSaving(false);
    }
  }

  async function removePreparer() {
    const targetWorkspaceId = workspaceId;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/client/branding/preparer?workspace=${encodeURIComponent(workspaceId)}`,
        { method: "DELETE" },
      );
      const result: unknown = await response.json();
      const next = isRecord(result) ? result.preparer : null;
      if (!response.ok || !isPreparer(next)) {
        throw new Error(errorFrom(result, "Authorised preparer branding could not be removed."));
      }
      if (selectedWorkspaceId.current !== targetWorkspaceId) return;
      setPreparer(next);
      setPreparerName("");
      setPreparerLogo(null);
      setNotice("Authorised preparer branding removed.");
    } catch (removeError) {
      if (selectedWorkspaceId.current === targetWorkspaceId) {
        setError(removeError instanceof Error ? removeError.message : "Authorised preparer branding could not be removed.");
      }
    } finally {
      if (selectedWorkspaceId.current === targetWorkspaceId) setSaving(false);
    }
  }

  async function removeCompanyLogo() {
    const targetWorkspaceId = workspaceId;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/client/branding?workspace=${encodeURIComponent(workspaceId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clearLogo: true }),
        },
      );
      const result: unknown = await response.json();
      const next = isRecord(result) ? result.branding : null;
      if (!response.ok || !isBranding(next)) {
        throw new Error(errorFrom(result, "Workspace logo could not be removed."));
      }
      if (selectedWorkspaceId.current !== targetWorkspaceId) return;
      setBranding(next);
      setSavedPreparerBranding(next.includePreparerBranding);
      setNotice("Workspace logo removed.");
      window.dispatchEvent(new CustomEvent("deadline-monitor-workspace-branding-updated"));
    } catch (removeError) {
      if (selectedWorkspaceId.current === targetWorkspaceId) {
        setError(removeError instanceof Error ? removeError.message : "Workspace logo could not be removed.");
      }
    } finally {
      if (selectedWorkspaceId.current === targetWorkspaceId) setSaving(false);
    }
  }

  if (!isManager) return null;
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 className="text-xl font-bold text-slate-950">Workspace branding</h2>
        <p className="mt-1 text-sm text-slate-600">Only Workspace Managers can update the company logo and colours.</p>
      </div>
      {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {loading || loadedWorkspaceId !== workspaceId ? <p role="status" className="text-sm text-slate-600">Loading branding…</p> : (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">
            Company name
            <input
              type="text"
              maxLength={200}
              value={branding.companyName}
              onChange={(event) => setBranding((current) => ({ ...current, companyName: event.target.value }))}
              className="mt-1 min-h-11 w-full rounded border border-slate-300 px-3"
            />
          </label>
          <label className="text-sm font-medium text-slate-700">
            Primary company colour
            <input
              type="color"
              value={branding.primaryColor || "#0f766e"}
              onChange={(event) => setBranding((current) => ({ ...current, primaryColor: event.target.value }))}
              className="mt-1 block h-11 w-full rounded border border-slate-300 p-1"
            />
          </label>
          <label className="text-sm font-medium text-slate-700">
            Accent company colour
            <input
              type="color"
              value={branding.accentColor || "#14b8a6"}
              onChange={(event) => setBranding((current) => ({ ...current, accentColor: event.target.value }))}
              className="mt-1 block h-11 w-full rounded border border-slate-300 p-1"
            />
          </label>
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">
            Company logo (PNG, JPEG, or WebP; up to 5 MB)
            <input
              type="file"
              accept=".png,.jpg,.jpeg,.webp"
              onChange={chooseLogo}
              className="mt-1 block w-full text-sm"
            />
          </label>
          {branding.hasLogo && (
            <div className="flex items-center gap-3 sm:col-span-2">
              <Image
                src={`/api/client/branding/logo?workspace=${encodeURIComponent(workspaceId)}`}
                alt="Current Workspace logo"
                width={64}
                height={64}
                unoptimized
                className="size-16 rounded border border-slate-200 object-contain p-1"
              />
              <span className="text-sm text-slate-600">Current logo</span>
              <button type="button" disabled={saving} onClick={() => void removeCompanyLogo()} className="rounded border border-slate-300 px-3 py-2 text-sm disabled:opacity-50">Remove logo</button>
            </div>
          )}
          {logo && <p className="text-sm text-slate-600 sm:col-span-2">Selected: {logo.name}</p>}
          <button type="button" disabled={saving} onClick={() => void save()} className="min-h-11 justify-self-start rounded bg-teal-700 px-5 font-semibold text-white disabled:opacity-50">Save branding</button>
        </div>
      )}
      {!loading && loadedWorkspaceId === workspaceId && (
        <section className="space-y-4 border-t border-slate-200 pt-5">
          <div>
            <h3 className="text-lg font-bold text-slate-950">Authorised Preparer</h3>
            <p className="mt-1 text-sm text-slate-600">Optional preparer details are stored separately and included only when requested during document generation.</p>
          </div>
          <label className="flex items-start gap-3 rounded-lg border border-slate-200 p-4 text-sm text-slate-800">
            <input
              type="checkbox"
              checked={branding.includePreparerBranding}
              onChange={(event) => setBranding((current) => ({
                ...current,
                includePreparerBranding: event.target.checked,
              }))}
              className="mt-0.5 size-4"
            />
            <span>
              <span className="block font-semibold">Include authorised preparer branding</span>
              <span className="mt-1 block text-slate-600">Applies to future payslips in this Company Workspace. Save this preference after changing it.</span>
            </span>
          </label>
          <button
            type="button"
            disabled={saving || branding.includePreparerBranding === savedPreparerBranding}
            onClick={() => void savePreparerBrandingPreference()}
            className="min-h-11 rounded border border-teal-700 px-4 font-semibold text-teal-800 disabled:opacity-50"
          >
            Save preparer branding preference
          </button>
          {!preparer.name.trim() && (
            <p role="status" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              Configure an authorised preparer below before enabling preparer branding on generated payslips.
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">
              Preparer company name
              <input
                type="text"
                maxLength={200}
                value={preparerName}
                onChange={(event) => setPreparerName(event.target.value)}
                className="mt-1 min-h-11 w-full rounded border border-slate-300 px-3"
              />
            </label>
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">
              Preparer logo (PNG, JPEG, or WebP; up to 5 MB)
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.webp"
                onChange={(event) => setPreparerLogo(event.target.files?.[0] ?? null)}
                className="mt-1 block w-full text-sm"
              />
            </label>
            {preparer.hasLogo && (
              <div className="flex items-center gap-3 sm:col-span-2">
                <Image
                  src={`/api/client/branding/preparer/logo?workspace=${encodeURIComponent(workspaceId)}`}
                  alt="Current authorised preparer logo"
                  width={64}
                  height={64}
                  unoptimized
                  className="size-16 rounded border border-slate-200 object-contain p-1"
                />
                <span className="text-sm text-slate-600">Current preparer logo</span>
              </div>
            )}
            {preparerLogo && <p className="text-sm text-slate-600 sm:col-span-2">Selected: {preparerLogo.name}</p>}
            <div className="flex flex-wrap gap-3 sm:col-span-2">
              <button type="button" disabled={saving} onClick={() => void savePreparer()} className="min-h-11 rounded bg-teal-700 px-5 font-semibold text-white disabled:opacity-50">Save preparer</button>
              {(preparer.name || preparer.hasLogo) && <button type="button" disabled={saving} onClick={() => void removePreparer()} className="min-h-11 rounded border border-red-300 px-4 font-semibold text-red-700 disabled:opacity-50">Remove preparer branding</button>}
            </div>
          </div>
        </section>
      )}
      {!loading && loadedWorkspaceId === workspaceId && (
        <section aria-label="Workspace branding preview" className="rounded-lg border border-slate-200 p-4">
          <h3 className="font-semibold text-slate-900">Document branding preview</h3>
          <p className="mb-3 mt-1 text-sm text-slate-600">Preview of the configured Workspace identity. The payslip generator provides a detailed layout preview.</p>
          <div className="flex min-h-20 items-center gap-4 rounded border border-slate-200 bg-white p-3">
            {branding.hasLogo && <Image src={`/api/client/branding/logo?workspace=${encodeURIComponent(workspaceId)}`} alt="" width={72} height={48} unoptimized className="max-h-12 w-auto max-w-[72px] object-contain" />}
            <strong style={{ color: branding.primaryColor || "#0f766e" }}>{branding.companyName || "Workspace company name"}</strong>
            <span className="ml-auto h-2 w-14 rounded" style={{ backgroundColor: branding.accentColor || "#14b8a6" }} />
          </div>
        </section>
      )}
    </section>
  );
}

function isBranding(value: unknown): value is Branding {
  return isRecord(value) &&
    typeof value.companyName === "string" &&
    (value.primaryColor === null || typeof value.primaryColor === "string") &&
    (value.accentColor === null || typeof value.accentColor === "string") &&
    typeof value.hasLogo === "boolean" &&
    typeof value.includePreparerBranding === "boolean";
}

function isPreparer(value: unknown): value is Preparer {
  return isRecord(value) && typeof value.name === "string" &&
    typeof value.hasLogo === "boolean";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : fallback;
}
