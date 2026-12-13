"use client";

import { useEffect, useState } from "react";
import {
  isGlobalTaskNotificationResponse,
  isGlobalTaskNotificationUnread,
} from "@/lib/globalTaskNotifications";

export function useGlobalUnreadCount() {
  const [unreadCount, setUnreadCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const response = await fetch("/api/client/global-task-notifications", { cache: "no-store" });
        const result: unknown = await response.json();
        if (!response.ok || !isGlobalTaskNotificationResponse(result)) return;
        if (active) {
          setUnreadCount(result.notifications.filter(isGlobalTaskNotificationUnread).length);
        }
      } catch {
        if (active) setUnreadCount(null);
      }
    }

    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("global-notifications-updated", refresh);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("global-notifications-updated", refresh);
    };
  }, []);

  return unreadCount;
}

export function notifyGlobalNotificationsChanged() {
  window.dispatchEvent(new Event("global-notifications-updated"));
}
