"use client";

import {
  useEffect,
  useRef,
  useState,
} from "react";
import ClientHeader from "./ClientHeader";
import ClientSidebar from "./ClientSidebar";
import useSelectedWorkspace from "./useSelectedWorkspace";
import { resolvePrototypeClientForOrganisation } from "@/lib/clientStore";
import {
  clearAuthenticatedClientOrganisation,
  setAuthenticatedClientOrganisation,
  type AuthenticatedClientOrganisation,
} from "@/lib/clientWorkspaceConstants";

type ClientWorkspaceShellProps = {
  children: React.ReactNode;
  title: string;
  actions?: React.ReactNode;
};

type ClientWorkspaceContextState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      workspaceId: string;
      organisationName: string;
      userName: string;
      jobTitle: string;
      isSeniorManager: boolean;
      workspaceType: string;
    };

type WorkspaceBrandingState = {
  workspaceId: string;
  primaryColor: string | null;
  accentColor: string | null;
  hasLogo: boolean;
} | null;

export default function ClientWorkspaceShell({
  children,
  title,
  actions,
}: ClientWorkspaceShellProps) {
  const {
    ready: selectionReady,
    workspaceId: selectedWorkspaceId,
    confirm: confirmWorkspace,
    reject: rejectWorkspace,
  } = useSelectedWorkspace();

  const [
    mobileNavigationOpen,
    setMobileNavigationOpen,
  ] = useState(false);

  const previousNavigationState =
    useRef(false);

  const [
    contextState,
    setContextState,
  ] = useState<ClientWorkspaceContextState>({
    status: "loading",
  });
  const [workspaceBranding, setWorkspaceBranding] =
    useState<WorkspaceBrandingState>(null);
  const [brandingError, setBrandingError] = useState("");

  useEffect(() => {
    if (!selectionReady || !selectedWorkspaceId) {
      return;
    }

    let active = true;
    async function loadBranding() {
      try {
        const response = await fetch(
          `/api/client/branding?workspace=${encodeURIComponent(selectedWorkspaceId)}`,
          { cache: "no-store" },
        );
        const result: unknown = await response.json();
        const branding =
          isRecord(result) ? result.branding : null;
        if (
          !response.ok ||
          !isRecord(branding) ||
          (branding.primaryColor !== null &&
            typeof branding.primaryColor !== "string") ||
          (branding.accentColor !== null &&
            typeof branding.accentColor !== "string") ||
          typeof branding.hasLogo !== "boolean"
        ) {
          throw new Error(
            getWorkspaceErrorMessage(result) ||
              "Workspace branding could not be loaded.",
          );
        }
        if (!active) return;
        setWorkspaceBranding({
          workspaceId: selectedWorkspaceId,
          primaryColor: branding.primaryColor,
          accentColor: branding.accentColor,
          hasLogo: branding.hasLogo,
        });
        setBrandingError("");
      } catch (error) {
        if (!active) return;
        setBrandingError(
          error instanceof Error
            ? error.message
            : "Workspace branding could not be loaded.",
        );
      }
    }

    const refresh = () => void loadBranding();
    refresh();
    window.addEventListener(
      "deadline-monitor-workspace-branding-updated",
      refresh,
    );
    return () => {
      active = false;
      window.removeEventListener(
        "deadline-monitor-workspace-branding-updated",
        refresh,
      );
    };
  }, [selectionReady, selectedWorkspaceId]);

  useEffect(() => {
    if (!selectionReady) {
      return;
    }

    let active = true;

    clearAuthenticatedClientOrganisation();

    async function loadOrganisationContext() {
      try {
        const endpoint = selectedWorkspaceId
          ? `/api/client/workspace?workspace=${encodeURIComponent(
              selectedWorkspaceId,
            )}`
          : "/api/client/workspace";

        const response = await fetch(endpoint, {
          cache: "no-store",
        });

        const result: unknown =
          await response.json();

        if (!active) {
          return;
        }

        if (
          !response.ok ||
          !isClientWorkspaceResponse(result)
        ) {
          if (
            response.status === 403 &&
            selectedWorkspaceId
          ) {
            rejectWorkspace(selectedWorkspaceId);
          }

          setContextState({
            status: "error",
            message:
              getWorkspaceErrorMessage(result),
          });
          return;
        }

        if (
          selectedWorkspaceId &&
          result.organisation.id !==
            selectedWorkspaceId
        ) {
          setContextState({
            status: "error",
            message:
              "The server returned a different Workspace from the one selected. Return to Workspaces and try again.",
          });
          return;
        }

        const context:
          AuthenticatedClientOrganisation = {
            id: result.organisation.id,
            name: result.organisation.name,
            role: result.organisation.role,
            isPrimary:
              result.organisation
                .isSeniorManager,
            userId: result.user.id,
            userName: result.user.name,
            userEmail: result.user.email,
          };

        const prototypeClient =
          resolvePrototypeClientForOrganisation(
            context.id,
            context.name,
          );

        if (!active) {
          return;
        }

        setAuthenticatedClientOrganisation(
          context,
          prototypeClient?.id,
        );

        confirmWorkspace(context.id);

        setContextState({
          status: "ready",
          workspaceId: context.id,
          organisationName: context.name,
          userName: context.userName,
          jobTitle:
            result.organisation.jobTitle,
          isSeniorManager:
            result.organisation.role === "client_administrator",
          workspaceType:
            typeof result.organisation.workspaceType === "string"
              ? result.organisation.workspaceType
              : "",
        });
      } catch {
        if (!active) {
          return;
        }

        setContextState({
          status: "error",
          message:
            "We could not load the selected Workspace. Return to Workspaces and try again.",
        });
      }
    }

    void loadOrganisationContext();

    return () => {
      active = false;

      clearAuthenticatedClientOrganisation();
    };
  }, [
    selectionReady,
    selectedWorkspaceId,
    confirmWorkspace,
    rejectWorkspace,
  ]);

  useEffect(() => {
    if (mobileNavigationOpen) {
      document
        .querySelector<HTMLElement>(
          "#client-workspace-sidebar nav a",
        )
        ?.focus();
    } else if (
      previousNavigationState.current
    ) {
      document
        .querySelector<HTMLButtonElement>(
          "#client-navigation-toggle",
        )
        ?.focus();
    }

    previousNavigationState.current =
      mobileNavigationOpen;
  }, [mobileNavigationOpen]);

  function handleNavigationKeyDown(
    event: React.KeyboardEvent<HTMLDivElement>,
  ) {
    if (!mobileNavigationOpen) {
      return;
    }

    if (event.key === "Escape") {
      setMobileNavigationOpen(false);
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const sidebar =
      document.getElementById(
        "client-workspace-sidebar",
      );

    const focusable =
      sidebar?.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled)',
      );

    if (!focusable?.length) {
      return;
    }

    const first = focusable[0];
    const last =
      focusable[focusable.length - 1];
    const activeElement =
      document.activeElement;

    if (
      !sidebar?.contains(activeElement)
    ) {
      event.preventDefault();
      first.focus();
    } else if (
      event.shiftKey &&
      activeElement === first
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      activeElement === last
    ) {
      event.preventDefault();
      first.focus();
    }
  }

  const contextIsCurrent =
    contextState.status === "ready" &&
    contextState.workspaceId === selectedWorkspaceId;

  return (
    <div
      className="client-workspace-shell flex h-[100dvh] overflow-hidden bg-slate-50"
      onKeyDown={handleNavigationKeyDown}
    >
      {mobileNavigationOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() =>
            setMobileNavigationOpen(false)
          }
          className="fixed inset-0 z-40 bg-slate-950/40 md:hidden"
        />
      )}

      <ClientSidebar
      workspaceId={selectedWorkspaceId}
        workspaceType={
          contextIsCurrent && contextState.status === "ready"
            ? contextState.workspaceType
            : ""
        }
        primaryBrandColor={
          workspaceBranding?.workspaceId === selectedWorkspaceId
            ? workspaceBranding.primaryColor
            : null
        }
        accentBrandColor={
          workspaceBranding?.workspaceId === selectedWorkspaceId
            ? workspaceBranding.accentColor
            : null
        }
        brandLogoUrl={
          selectedWorkspaceId &&
          workspaceBranding?.workspaceId === selectedWorkspaceId &&
          workspaceBranding.hasLogo
            ? `/api/client/branding/logo?workspace=${encodeURIComponent(selectedWorkspaceId)}`
            : undefined
        }
        mobileOpen={mobileNavigationOpen}
        onNavigate={() =>
          setMobileNavigationOpen(false)
        }
        userName={
          contextIsCurrent && contextState.status === "ready"
            ? contextState.userName
            : ""
        }
        organisationName={
          contextIsCurrent && contextState.status === "ready"
            ? contextState.organisationName
            : ""
        }
        jobTitle={
          contextIsCurrent && contextState.status === "ready"
            ? contextState.jobTitle
            : ""
        }
        isSeniorManager={
          contextIsCurrent && contextState.status === "ready" &&
          contextState.isSeniorManager
        }
      />

      <div
        inert={mobileNavigationOpen}
        className="client-workspace-shell-content flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        <ClientHeader
          title={title}
          actions={contextIsCurrent ? actions : undefined}
          workspaceId={contextIsCurrent ? selectedWorkspaceId : undefined}
          mobileNavigationOpen={
            mobileNavigationOpen
          }
          onOpenNavigation={() =>
            setMobileNavigationOpen(true)
          }
        />

        <main className="client-workspace-shell-main min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-slate-50">
          {brandingError && <p role="alert" className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950">{brandingError}</p>}
          {process.env.NODE_ENV !==
            "production" && (
            <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950 sm:px-6">
              Development environment. Do not
              enter real or confidential
              information. Company records and
              task assignments are server-backed;
              legacy checklist and recurring-work
              data may remain browser-local.
            </p>
          )}

          {contextState.status ===
          "loading" || (contextState.status === "ready" && !contextIsCurrent) ? (
            <p
              role="status"
              className="p-8 text-slate-600"
            >
              Loading the selected Workspace...
            </p>
          ) : contextState.status ===
            "error" ? (
            <p
              role="alert"
              className="m-6 rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950"
            >
              {contextState.message}
            </p>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getWorkspaceErrorMessage(
  value: unknown,
): string {
  if (
    value &&
    typeof value === "object" &&
    "status" in value &&
    typeof value.status === "string"
  ) {
    if (
      value.status === "workspace_required"
    ) {
      return "Select a Workspace before opening the Workspace dashboard.";
    }

    if (value.status === "no_membership") {
      return "You do not have access to the selected Workspace.";
    }

    if (value.status === "unauthenticated") {
      return "Your session has ended. Sign in again to continue.";
    }

    if (
      value.status === "profile_inactive"
    ) {
      return "Your account is inactive. Contact an Administrator.";
    }

    if (value.status === "unavailable") {
      return "The selected Workspace is temporarily unavailable. Try again.";
    }
  }

  return "We could not verify access to the selected Workspace. Return to Workspaces and try again.";
}

function isClientWorkspaceResponse(
  value: unknown,
): value is {
  status: "authorized";
  organisation: {
    id: string;
    name: string;
    workspaceType: string;
    role:
      | "client_administrator"
      | "client_user";
    isSeniorManager: boolean;
    jobTitle: string;
  };
  user: {
    id: string;
    name: string;
    email: string;
  };
} {
  if (
    !value ||
    typeof value !== "object"
  ) {
    return false;
  }

  const response =
    value as Record<string, unknown>;

  if (response.status !== "authorized") {
    return false;
  }

  const organisation =
    response.organisation;
  const user = response.user;

  return Boolean(
    organisation &&
      typeof organisation === "object" &&
      "id" in organisation &&
      typeof organisation.id === "string" &&
      "name" in organisation &&
      typeof organisation.name ===
        "string" &&
      "role" in organisation &&
      (organisation.role ===
        "client_user" ||
        organisation.role ===
          "client_administrator") &&
      "isSeniorManager" in organisation &&
      typeof organisation.isSeniorManager ===
        "boolean" &&
      "jobTitle" in organisation &&
      typeof organisation.jobTitle ===
        "string" &&
      user &&
      typeof user === "object" &&
      "id" in user &&
      typeof user.id === "string" &&
      "name" in user &&
      typeof user.name === "string" &&
      "email" in user &&
      typeof user.email === "string",
  );
}
