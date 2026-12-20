"use client";

import { useEffect } from "react";

type WakeLockSentinel = { release?: () => Promise<void> };
type WakeLockNavigator = Navigator & {
  wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinel> };
};

/**
 * Keeps the screen on while `active`, the way the practice runners do: a
 * phone propped against a wall while you dance a move must not go dark
 * between looks. The browser drops the lock whenever the tab is hidden, so it
 * is asked for again each time the page comes back. Unsupported browsers and
 * refusals (low battery, no user gesture yet) are ignored.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === "undefined") return;
    const nav = navigator as WakeLockNavigator;
    if (!nav.wakeLock) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const acquire = () => {
      if (document.visibilityState !== "visible") return;
      nav.wakeLock
        ?.request("screen")
        .then((s) => {
          if (cancelled) void s.release?.().catch(() => {});
          else sentinel = s;
        })
        .catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") acquire();
    };

    acquire();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void sentinel?.release?.().catch(() => {});
      sentinel = null;
    };
  }, [active]);
}
