"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  getGlobalNavigationItems,
  getSingleWorkspaceId,
  isGlobalNavigationItemActive,
  parseGlobalNavigationAccess,
  type GlobalNavigationAccess,
} from "@/lib/globalNavigation";
import { getWorkspaceNavigationItems } from "@/lib/workspaceNavigation";
import { isGlobalOperations } from "@/lib/globalOperationsSelectors";
import { useGlobalUnreadCount } from "@/components/global/useGlobalUnreadCount";

type GlobalNavigationProps = {
  onNavigate?: () => void;
  showSingleWorkspace?: boolean;
};

export function SingleWorkspaceNavigationLinks({
  access,
  workspaceId,
  onNavigate,
}: {
  access: GlobalNavigationAccess | null;
  workspaceId: string | null;
  onNavigate?: () => void;
}) {
  if (!access || access.platformRoles.includes("main_consultant") ||
      access.memberships.some(({ role }) => role === "assistant_consultant")) return null;
  const memberships = access.memberships.filter(({ role }) =>
    role === "client_administrator" || role === "client_user",
  );
  if (!workspaceId) return null;
  const membership = memberships.find(({ organisationId }) => organisationId === workspaceId);
  if (!membership) return null;
  const items = getWorkspaceNavigationItems(
    membership.role === "client_administrator" ? "manager" : "member",
    workspaceId,
  );
  return (
    <nav aria-label="Workspace navigation" className="mt-4 space-y-0.5 border-t border-slate-800 pt-3">
      <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">Workspace</p>
      {items.map((item) => item.href ? (
        <Link key={item.label} href={item.href} onClick={onNavigate}
          className="flex min-h-[40px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-slate-900 hover:text-white">
          <span aria-hidden="true">{item.icon}</span><span>{item.label}</span>
        </Link>
      ) : (
        <span key={item.label} aria-disabled="true" className="flex min-h-[40px] items-center gap-3 px-3 py-2 text-sm text-slate-500">
          <span aria-hidden="true">{item.icon}</span><span>{item.label} (Unavailable)</span>
        </span>
      ))}
      <Link href={`/client/calendar?workspace=${encodeURIComponent(workspaceId)}`} onClick={onNavigate}
        className="flex min-h-[40px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-slate-900 hover:text-white">
        Workspace Calendar
      </Link>
      {membership.role === "client_administrator" && !access.platformRoles.includes("administrator") && (
        <Link href={`/client/team?workspace=${encodeURIComponent(workspaceId)}`}
          onClick={onNavigate} className="flex min-h-[40px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-slate-900 hover:text-white">
          Team / Access
        </Link>
      )}
    </nav>
  );
}

export function GlobalNavigationLinks({
  access,
  pathname,
  onNavigate,
}: {
  access: GlobalNavigationAccess | null;
  pathname: string;
  onNavigate?: () => void;
}) {
  const unreadCount = useGlobalUnreadCount();
  return (
    <nav aria-label="Global navigation" className="space-y-0.5">
      {getGlobalNavigationItems(access).map((item) => {
        const active = item.href !== null && isGlobalNavigationItemActive(pathname, item.href);
        const content = (
          <>
            <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center text-lg">
              {item.icon}
            </span>
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.label === "Notifications" && unreadCount !== null && unreadCount > 0 && (
              <span aria-label={`${unreadCount} unread`} className="flex min-w-[24px] items-center justify-center rounded-full bg-red-600 px-1.5 py-1 text-[11px] font-bold text-white">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </>
        );
        if (!item.href) {
          return (
            <span key={item.label} aria-disabled="true" className="flex min-h-[40px] cursor-not-allowed items-center gap-3 rounded-lg border-l-2 border-transparent px-3 py-2 text-sm font-medium text-slate-500">
              {content}
              <span className="text-xs">Unavailable</span>
            </span>
          );
        }
        return (
          <Link
            key={item.label}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-[40px] items-center gap-3 rounded-lg border-l-2 px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-teal-400 ${
              active ? "border-teal-300 bg-teal-700 text-white" : "border-transparent text-slate-300 hover:bg-slate-900 hover:text-white"
            }`}
          >
            {content}
          </Link>
        );
      })}
    </nav>
  );
}

export default function GlobalNavigation({ onNavigate, showSingleWorkspace = false }: GlobalNavigationProps) {
  const pathname = usePathname();
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; access: GlobalNavigationAccess; singleWorkspaceId: string | null; rosterUnavailable: boolean; pathname: string }
    | { status: "unavailable" }
  >({ status: "loading" });

  useEffect(() => {
    let active = true;
    let requestId = 0;
    async function loadAccess() {
      const currentRequest = ++requestId;
      try {
        const response = await fetch("/api/auth/workspace", { cache: "no-store" });
        const access = parseGlobalNavigationAccess(await response.json());
        if (!active || currentRequest !== requestId) return;
        if (!response.ok || !access) {
          setState({ status: "unavailable" });
          return;
        }
        let singleWorkspaceId: string | null = null;
        let rosterUnavailable = false;
        if (showSingleWorkspace && getGlobalNavigationItems(access)[0].href === "/client/global-dashboard") {
          const rosterResponse = await fetch("/api/client/global-operations", { cache: "no-store" });
          if (rosterResponse.ok) {
            const roster: unknown = await rosterResponse.json();
            if (isGlobalOperations(roster)) {
              singleWorkspaceId = getSingleWorkspaceId(access, roster);
              rosterUnavailable = !roster.complete;
            } else {
              rosterUnavailable = true;
            }
          } else {
            rosterUnavailable = true;
          }
        }
        if (active && currentRequest === requestId) setState({ status: "ready", access, singleWorkspaceId, rosterUnavailable, pathname });
      } catch {
        if (active && currentRequest === requestId) setState({ status: "unavailable" });
      }
    }
    function refresh() {
      setState({ status: "loading" });
      void loadAccess();
    }
    void loadAccess();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, [pathname, showSingleWorkspace]);

  return (
    <>
      <p className="mb-2 cursor-default px-3 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
        Global
      </p>
      <GlobalNavigationLinks
        access={state.status === "ready" ? state.access : null}
        pathname={pathname}
        onNavigate={onNavigate}
      />
      {showSingleWorkspace && (
        <SingleWorkspaceNavigationLinks access={state.status === "ready" ? state.access : null}
          workspaceId={state.status === "ready" && state.pathname === pathname ? state.singleWorkspaceId : null} onNavigate={onNavigate} />
      )}
      {(state.status === "unavailable" || (state.status === "ready" && state.rosterUnavailable)) && (
        <p role="status" className="px-3 py-2 text-xs text-slate-400">
          Some navigation is unavailable because access could not be verified.
        </p>
      )}
    </>
  );
}
