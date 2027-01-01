"use client";

import Link from "@/components/transition-link";
import { useAuth } from "@/lib/auth-context";

/**
 * Inside a page's sign-in gate: everyone but the site's owner is told the page
 * is not for them, instead of being given a form whose every save is refused.
 */
export function OwnerOnly({
  children,
  message,
  backHref,
  backLabel,
}: {
  children: React.ReactNode;
  message: string;
  backHref: string;
  backLabel: string;
}) {
  const { user } = useAuth();
  if (user?.isSiteOwner) return <>{children}</>;
  return (
    <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-gray-400">
      <Link href={backHref} className="text-gray-400 hover:text-white">
        &larr; {backLabel}
      </Link>
      <p className="mt-4">{message}</p>
    </div>
  );
}
