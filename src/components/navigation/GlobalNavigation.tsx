"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  getGlobalNavigationItems,
  isGlobalNavigationItemActive,
  parseGlobalNavigationAccess,
  type GlobalNavigationAccess,
} from "@/lib/globalNavigation";

type GlobalNavigationProps = {
  onNavigate?: () => void;
};

export function GlobalNavigationLinks({
  access,
  pathname,
  onNavigate,
}: {
  access: GlobalNavigationAccess | null;
  pathname: string;
  onNavigate?: () => void;
}) {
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
            {item.label === "Reminders" && (
              <span className={`flex min-w-[24px] items-center justify-center rounded-full px-1.5 py-1 text-[11px] font-bold ${active ? "bg-white text-teal-700" : "bg-red-500 text-white"}`}>
                3
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export default function GlobalNavigation({ onNavigate }: GlobalNavigationProps) {
  const pathname = usePathname();
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; access: GlobalNavigationAccess }
    | { status: "unavailable" }
  >({ status: "loading" });

  useEffect(() => {
    let active = true;
    async function loadAccess() {
      try {
        const response = await fetch("/api/auth/workspace", { cache: "no-store" });
        const access = parseGlobalNavigationAccess(await response.json());
        if (!active) return;
        if (!response.ok || !access) {
          setState({ status: "unavailable" });
          return;
        }
        setState({ status: "ready", access });
      } catch {
        if (active) setState({ status: "unavailable" });
      }
    }
    void loadAccess();
    return () => { active = false; };
  }, []);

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
      {state.status === "unavailable" && (
        <p role="status" className="px-3 py-2 text-xs text-slate-400">
          Some navigation is unavailable because access could not be verified.
        </p>
      )}
    </>
  );
}
