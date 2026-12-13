"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import SignOutButton from "@/components/auth/SignOutButton";
import GlobalNotificationsBell from "@/components/global/GlobalNotificationsBell";
import GlobalNavigation from "./GlobalNavigation";

export default function WorkspacesNavigationShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const previousOpen = useRef(false);

  useEffect(() => {
    if (mobileOpen) {
      document.querySelector<HTMLElement>("#global-workspaces-sidebar nav a")?.focus();
    } else if (previousOpen.current) {
      document.querySelector<HTMLButtonElement>("#global-workspaces-toggle")?.focus();
    }
    previousOpen.current = mobileOpen;
  }, [mobileOpen]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!mobileOpen) return;
    if (event.key === "Escape") {
      setMobileOpen(false);
      return;
    }
    if (event.key !== "Tab") return;
    const sidebar = document.getElementById("global-workspaces-sidebar");
    const focusable = sidebar?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)");
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (!sidebar?.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-slate-50" onKeyDown={handleKeyDown}>
      {mobileOpen && (
        <button type="button" aria-label="Close navigation" onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/40 md:hidden" />
      )}
      <aside
        id="global-workspaces-sidebar"
        aria-label="Global sidebar"
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen ? "true" : undefined}
        className={`${mobileOpen ? "fixed inset-y-0 left-0 z-50 flex w-[264px] shadow-xl" : "hidden"} h-[100dvh] shrink-0 flex-col overflow-hidden bg-slate-950 text-white md:static md:z-auto md:flex md:w-[240px] md:shadow-none`}
      >
        <div className="flex min-h-[76px] items-center border-b border-slate-800 px-4">
          <Link href="/workspaces" onClick={() => setMobileOpen(false)} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-400">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white p-1">
              <Image src="/deadline-monitor-logo.png" alt="Deadline-Monitor logo" width={40} height={40} priority className="h-full w-full object-contain" />
            </span>
            <span className="truncate text-[17px] font-bold tracking-tight">Deadline-Monitor</span>
          </Link>
          {mobileOpen && (
            <button type="button" aria-label="Close navigation" onClick={() => setMobileOpen(false)}
              className="ml-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-300 hover:bg-slate-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 md:hidden">
              <span aria-hidden="true">×</span>
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-3">
          <GlobalNavigation showSingleWorkspace onNavigate={() => setMobileOpen(false)} />
        </div>
        <div className="shrink-0 border-t border-slate-800 p-3">
          <SignOutButton onNavigate={() => setMobileOpen(false)} />
        </div>
      </aside>
      <div inert={mobileOpen} className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="hidden min-h-12 items-center justify-between border-b border-slate-200 bg-white px-5 md:flex">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Global workspace</span>
          <GlobalNotificationsBell />
        </div>
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-2 md:hidden">
          <button type="button" id="global-workspaces-toggle" aria-label="Open navigation"
            aria-controls="global-workspaces-sidebar" aria-expanded={mobileOpen}
            onClick={() => setMobileOpen(true)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-300 hover:bg-slate-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <GlobalNotificationsBell />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">{children}</div>
      </div>
    </div>
  );
}
