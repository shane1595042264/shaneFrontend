"use client";

import { useAuth } from "@/lib/auth-context";
import { useHydrated } from "@/lib/use-hydrated";

/**
 * Whether the viewer is the site's owner, the only account whose writes to the
 * public pages are accepted (requireSiteOwner on the backend). Anyone can sign
 * in with Google, so `user` alone is not enough to show a writing control.
 *
 * False on the server and in the hydration render, so a prerendered page can
 * gate markup on it (SHAN-492).
 */
export function useSiteOwner(): boolean {
  const { user } = useAuth();
  const hydrated = useHydrated();
  return hydrated && !!user?.isSiteOwner;
}
