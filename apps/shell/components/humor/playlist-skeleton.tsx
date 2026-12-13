// No "use client": pure markup, so app/humor/loading.tsx (a server component)
// and the playlists panel's own loading state draw the same shape, as
// clip-skeleton.tsx does for the clip list.

/** Placeholder rows in the playlist list's own shape. */
export function PlaylistRowSkeletons({ count = 2 }: { count?: number }) {
  return (
    <ul className="divide-y divide-white/[0.06]" aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <li key={i} className="py-3">
          <div className="flex items-center gap-1.5">
            <div className="h-5 w-16 rounded-md bg-white/8 animate-pulse" />
            <div className="ml-auto h-3 w-16 rounded bg-white/8 animate-pulse" />
          </div>
          <div className="mt-2.5 h-4 w-1/2 rounded bg-white/8 animate-pulse" />
          <div className="mt-2 h-3 w-1/3 rounded bg-white/8 animate-pulse" />
        </li>
      ))}
    </ul>
  );
}

/** The whole panel (components/humor/playlists-panel.tsx) for app/humor/loading.tsx. */
export function PlaylistsPanelSkeleton({ className = "" }: { className?: string }) {
  return (
    <div className={`rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 sm:p-4 ${className}`}>
      <div className="h-4 w-20 rounded bg-white/8 animate-pulse" />
      <div className="mt-2 h-3 w-80 max-w-full rounded bg-white/8 animate-pulse" />
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <div className="h-9 rounded-md bg-white/8 animate-pulse sm:flex-[3]" />
        <div className="h-9 rounded-md bg-white/8 animate-pulse sm:flex-[2]" />
        <div className="h-9 w-28 rounded-md bg-white/8 animate-pulse" />
      </div>
      <div className="mt-2 h-5" />
      <PlaylistRowSkeletons count={1} />
    </div>
  );
}
