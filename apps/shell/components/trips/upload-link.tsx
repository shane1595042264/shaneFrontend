"use client";

import Link from "@/components/transition-link";
import { useSiteOwner } from "@/lib/use-site-owner";

/** The ways into /trips/new, for the site's owner: nobody else's upload is accepted. */
export function UploadTripButton() {
  if (!useSiteOwner()) return null;
  return (
    <Link
      href="/trips/new"
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-white px-4 text-sm font-medium text-black hover:bg-gray-200"
    >
      <span aria-hidden="true">＋</span>
      Upload HTML
    </Link>
  );
}

export function UploadFirstTrip() {
  if (!useSiteOwner()) return null;
  return (
    <Link href="/trips/new" className="underline">
      Upload your first one.
    </Link>
  );
}
