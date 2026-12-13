"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import SignOutButton from "@/components/auth/SignOutButton";
import GlobalNavigation from "@/components/navigation/GlobalNavigation";
import {
  getWorkspaceNavigationItems,
  isWorkspaceNavigationItemActive,
  withWorkspaceQuery,
} from "@/lib/workspaceNavigation";

const legacyNavigation = [
  { label: "Notifications", href: "/client/notifications", icon: "♧" },
];

type ClientSidebarProps = {
  mobileOpen?: boolean;
  onNavigate?: () => void;
  userName: string;
  organisationName: string;
  jobTitle: string;
  isSeniorManager: boolean;
  workspaceId?: string;
  workspaceType?: string;
  primaryBrandColor?: string | null;
  accentBrandColor?: string | null;
  brandLogoUrl?: string;
};

export default function ClientSidebar({
  mobileOpen = false,
  onNavigate,
  userName,
  organisationName,
  jobTitle,
  isSeniorManager,
  workspaceId,
  workspaceType,
  primaryBrandColor,
  accentBrandColor,
  brandLogoUrl,
}: ClientSidebarProps) {
  const pathname = usePathname();
  const workspaceItems = getWorkspaceNavigationItems(
    isSeniorManager ? "manager" : "member",
    workspaceId,
    workspaceType,
  );

  return (
    <aside
      id="client-workspace-sidebar"
      aria-label="Client workspace sidebar"
      role={mobileOpen ? "dialog" : undefined}
      aria-modal={mobileOpen ? "true" : undefined}
      className={`${mobileOpen ? "fixed inset-y-0 left-0 z-50 flex w-[264px] shadow-xl" : "hidden"} h-[100dvh] shrink-0 flex-col overflow-hidden bg-slate-950 text-white md:static md:z-auto md:flex md:w-[240px] md:shadow-none`}
    >
      <div className="shrink-0 border-b border-slate-800 px-4">
        <div className="flex min-h-[76px] items-center">
          <Link
            href={withWorkspaceQuery("/client/dashboard", workspaceId)}
            onClick={onNavigate}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-400"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white p-1">
              <Image
                src={brandLogoUrl || "/deadline-monitor-logo.png"}
                alt={brandLogoUrl ? `${organisationName || "Workspace"} logo` : "Deadline-Monitor logo"}
                width={44}
                height={44}
                priority
                unoptimized={Boolean(brandLogoUrl)}
                className="h-full w-full object-contain"
              />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[17px] font-bold tracking-tight">
                {brandLogoUrl ? organisationName || "Workspace" : "Deadline-Monitor"}
              </span>
              <span className="mt-1 block truncate text-[10px] font-bold uppercase tracking-wider text-teal-400">
                Client Workspace
              </span>
            </span>
            <span className="sr-only">
              Deadline-Monitor Client Workspace
            </span>
          </Link>

          {mobileOpen && (
            <button
              type="button"
              aria-label="Close navigation"
              onClick={onNavigate}
              className="ml-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-300 hover:bg-slate-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 md:hidden"
            >
              <span aria-hidden="true">×</span>
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-3">
        <GlobalNavigation onNavigate={onNavigate} />

        <div className="my-3 border-t border-slate-800" />

        <div className="mb-3">
          <p className="cursor-default px-3 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
            Workspace
          </p>
          <p className="mt-1 truncate px-3 text-sm text-slate-200">
            {organisationName || "Workspace"}
          </p>
        </div>

        <nav aria-label="Client workspace navigation">
          <p className="mb-2 cursor-default px-3 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
            Navigation
          </p>

          <div className="space-y-0.5">
            {workspaceItems.map((item) => {
              const active =
                isWorkspaceNavigationItemActive(
                  pathname,
                  item.href,
                );

              const isDisabled =
                item.href === null;

              if (isDisabled) {
                return (
                  <span
                    key={item.label}
                    aria-disabled="true"
                    className="flex min-h-[40px] cursor-not-allowed items-center gap-3 rounded-lg border-l-2 border-transparent px-3 py-2 text-sm font-medium text-slate-500"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-5 w-5 shrink-0 items-center justify-center text-lg"
                    >
                      {item.icon}
                    </span>

                    <span className="min-w-0 flex-1 truncate">
                      {item.label}
                    </span>

                    <span className="text-xs">
                      Unavailable
                    </span>
                  </span>
                );
              }

              return (
                <Link
                  key={item.label}
                  href={item.href as string}
                  onClick={onNavigate}
                  aria-current={
                    active ? "page" : undefined
                  }
                  className={`group flex min-h-[40px] cursor-pointer items-center gap-3 rounded-lg border-l-2 px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-teal-400 ${
                    active
                      ? "border-teal-300 bg-teal-700 text-white"
                      : "border-transparent text-slate-300 hover:bg-slate-900 hover:text-white"
                  }`}
                  style={active && primaryBrandColor ? {
                    backgroundColor: primaryBrandColor,
                    borderColor: accentBrandColor || primaryBrandColor,
                    color: getContrastColor(primaryBrandColor),
                  } : undefined}
                >
                  <span
                    aria-hidden="true"
                    className="flex h-5 w-5 shrink-0 items-center justify-center text-lg"
                  >
                    {item.icon}
                  </span>

                  <span className="min-w-0 flex-1 truncate">
                    {item.label}
                  </span>
                </Link>
              );
            })}
          </div>

          {(legacyNavigation.length > 0 ||
            isSeniorManager) && (
            <>
              <div className="my-3 border-t border-slate-800" />

              <p className="mb-2 cursor-default px-3 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
                Operations
              </p>

              <div className="space-y-0.5">
                {legacyNavigation.map((item) => {
                  const active =
                    pathname === item.href ||
                    pathname.startsWith(
                      `${item.href}/`,
                    );

                  return (
                    <Link
                      key={item.href}
                      href={withWorkspaceQuery(item.href, workspaceId)}
                      onClick={onNavigate}
                      aria-current={
                        active
                          ? "page"
                          : undefined
                      }
                      className={`flex min-h-[40px] cursor-pointer items-center gap-3 rounded-lg border-l-2 px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-teal-400 ${
                        active
                          ? "border-teal-300 bg-teal-700 text-white"
                          : "border-transparent text-slate-300 hover:bg-slate-900 hover:text-white"
                      }`}
                      style={active && primaryBrandColor ? {
                        backgroundColor: primaryBrandColor,
                        borderColor: accentBrandColor || primaryBrandColor,
                        color: getContrastColor(primaryBrandColor),
                      } : undefined}
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-5 w-5 shrink-0 items-center justify-center text-lg"
                      >
                        {item.icon}
                      </span>

                      <span className="min-w-0 flex-1 truncate">
                        {item.label}
                      </span>
                    </Link>
                  );
                })}

                {isSeniorManager && (
                  <Link
                    href={withWorkspaceQuery("/client/team", workspaceId)}
                    onClick={onNavigate}
                    aria-current={
                      pathname ===
                      "/client/team"
                        ? "page"
                        : undefined
                    }
                    className={`flex min-h-[40px] cursor-pointer items-center gap-3 rounded-lg border-l-2 px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-teal-400 ${
                      pathname ===
                      "/client/team"
                        ? "border-teal-300 bg-teal-700 text-white"
                        : "border-transparent text-slate-300 hover:bg-slate-900 hover:text-white"
                    }`}
                    style={pathname === "/client/team" && primaryBrandColor ? {
                      backgroundColor: primaryBrandColor,
                      borderColor: accentBrandColor || primaryBrandColor,
                      color: getContrastColor(primaryBrandColor),
                    } : undefined}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-5 w-5 shrink-0 items-center justify-center text-lg"
                    >
                      ♙
                    </span>

                    <span className="min-w-0 flex-1 truncate">
                      Team / Access
                    </span>
                  </Link>
                )}
              </div>
            </>
          )}
        </nav>
      </div>

      <div className="shrink-0 border-t border-slate-800 bg-slate-950 p-3">
        <div className="rounded-lg border border-slate-800 bg-slate-900 p-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-600 text-sm font-bold text-white">
              {userName
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map((part) =>
                  part.charAt(0).toUpperCase(),
                )
                .join("") || "U"}
            </span>

            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">
                {userName ||
                  "Workspace Member"}
              </span>

              <span className="mt-0.5 block truncate text-xs text-slate-400">
                {isSeniorManager
                  ? "Workspace Manager"
                  : jobTitle ||
                    "Workspace Member"}
              </span>
            </span>
          </div>

          <SignOutButton
            onNavigate={onNavigate}
          />
        </div>
      </div>
    </aside>
  );
}

function getContrastColor(hexColor: string) {
  const channels = hexColor.slice(1).match(/.{2}/g)?.map(
    (channel) => parseInt(channel, 16) / 255,
  );
  if (!channels || channels.length !== 3) return "#ffffff";
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.179
    ? "#111827"
    : "#ffffff";
}