"use client";

import Link from "next/link";
import { useGlobalUnreadCount } from "@/components/global/useGlobalUnreadCount";

export default function GlobalNotificationsBell() {
  const enabled =
    process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true" &&
    process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED === "true";
  const unreadCount = useGlobalUnreadCount();
  if (!enabled) return null;
  return (
    <Link
      href="/global-notifications"
      aria-label={unreadCount === null ? "Notifications" : `Notifications, ${unreadCount} unread`}
      className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
      </svg>
      <span>Notifications</span>
      {unreadCount !== null && unreadCount > 0 && (
        <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      )}
    </Link>
  );
}
