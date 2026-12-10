// No "use client": pure markup, so app/humor/loading.tsx (a server component)
// and the page's own loading state draw the same shape.
/** Placeholder cards in the list's own shape; shared by the page and loading.tsx. */
export function ClipCardSkeletons({ count = 4 }: { count?: number }) {
  return (
    <ul className="space-y-3" aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <li key={i} className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
          <div className="flex items-center gap-1.5">
            <div className="h-5 w-16 rounded-md bg-white/8 animate-pulse" />
            <div className="h-5 w-24 rounded-full bg-white/8 animate-pulse" />
            <div className="ml-auto h-3 w-16 rounded bg-white/8 animate-pulse" />
          </div>
          <div className="mt-3 h-4 w-2/3 rounded bg-white/8 animate-pulse" />
          <div className="mt-2 h-3 w-5/6 rounded bg-white/8 animate-pulse" />
          <div className="mt-3 flex gap-1.5">
            <div className="h-5 w-14 rounded-full bg-white/8 animate-pulse" />
            <div className="h-5 w-20 rounded-full bg-white/8 animate-pulse" />
          </div>
        </li>
      ))}
    </ul>
  );
}
