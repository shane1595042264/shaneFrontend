"use client";

import { useLayoutEffect } from "react";

/**
 * Around the room. The policy it puts on the page cannot be taken off again,
 * and the next page may frame other hosts. So leaving it inside the app, by a
 * link or by back and forward, loads the next page afresh.
 *
 * Not inside Room, which also goes when its reader signs out on the page.
 */
export function FreshPageAfter({ children }: { children: React.ReactNode }) {
  useLayoutEffect(() => {
    const here = window.location.pathname;
    return () => {
      // Once React is done, when the address is the next page's. In development
      // effects also run twice in place, and there the address is the same. The
      // fresh page has no policy tag, so it never loads itself again.
      queueMicrotask(() => {
        const bound = document.head.querySelector('meta[http-equiv="Content-Security-Policy"]');
        if (bound && window.location.pathname !== here) window.location.reload();
      });
    };
  }, []);
  return <>{children}</>;
}
