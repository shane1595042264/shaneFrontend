"use client";

import { useLayoutEffect } from "react";
import Link from "@/components/transition-link";
import { useAuth } from "@/lib/auth-context";
import { LoginButton } from "@/components/login-button";

/**
 * Signed-in pages show everyone else a sign-in prompt. Its way out is the home
 * page unless the page passes its own `back` (a GateBackLink): the recite page
 * goes back to the Knowledge view it was opened from. A page can also say what
 * signing in is for (`message`); the rest keep the generic line. Pages keep
 * `<AuthGate>` in their own module either way; lib/seo-routes-guard.ts looks
 * for it there.
 */
export function AuthGate({
  children,
  back,
  message,
}: {
  children: React.ReactNode;
  back?: React.ReactNode;
  message?: React.ReactNode;
}) {
  const { user, loading } = useAuth();
  const prompting = !loading && !user;

  // Opened from a scrolled page (a Dance it pill far down the Knowledge
  // grid), the prompt kept that page's scroll: it is shorter than the screen
  // plus the site header, so it sat partway down with the header hidden.
  // Start it at the top, before it paints. A direct load is already there.
  useLayoutEffect(() => {
    if (prompting) window.scrollTo({ top: 0, behavior: "instant" });
  }, [prompting]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-32">
        <div className="w-6 h-6 border-2 border-white/20 border-t-white rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center py-32 gap-6">
        <div className="text-center space-y-2">
          <h2 className="text-2xl font-bold">Sign in required</h2>
          <p className="text-gray-400 text-sm">
            {message ?? "This feature requires authentication. Sign in with Google to continue."}
          </p>
        </div>
        <LoginButton />
        {back ?? <GateBackLink href="/">← Home</GateBackLink>}
      </div>
    );
  }

  return <>{children}</>;
}

/** The sign-in prompt's quiet way out, for pages that pass their own `back`. */
export function GateBackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="text-sm text-gray-400 hover:text-gray-300">
      {children}
    </Link>
  );
}
