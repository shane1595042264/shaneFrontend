import { ClipCardSkeletons } from "@/components/humor/clip-skeleton";
import { PlaylistsPanelSkeleton } from "@/components/humor/playlist-skeleton";

// humor/layout.tsx is a passthrough, so this skeleton renders the page's own
// container (mx-auto max-w-3xl px-4 py-12): the header, the paste box, the
// playlists panel, the filter row and the card list from humor/page.tsx. The
// panel's 2.75rem is the page's notice line under the paste box (mt-2 plus
// min-h-5) and the panel's own mt-4.
export default function HumorLoading() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <header className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
        <div className="space-y-2">
          <div className="h-8 w-32 rounded bg-white/8 animate-pulse" />
          <div className="h-3 w-80 max-w-full rounded bg-white/8 animate-pulse" />
        </div>
        <div className="h-4 w-16 rounded bg-white/8 animate-pulse" />
      </header>

      <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="h-9 rounded-md bg-white/8 animate-pulse sm:flex-[3]" />
          <div className="h-9 rounded-md bg-white/8 animate-pulse sm:flex-[2]" />
          <div className="h-9 w-16 rounded-md bg-white/8 animate-pulse" />
        </div>
      </div>

      <PlaylistsPanelSkeleton className="mt-[2.75rem]" />

      <div className="mb-4 mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex gap-1.5">
          <div className="h-8 w-12 rounded-full bg-white/8 animate-pulse" />
          <div className="h-8 w-20 rounded-full bg-white/8 animate-pulse" />
          <div className="h-8 w-24 rounded-full bg-white/8 animate-pulse" />
        </div>
        <div className="flex gap-2 sm:ml-auto">
          <div className="h-9 w-32 rounded-md bg-white/8 animate-pulse" />
          <div className="h-9 flex-1 rounded-md bg-white/8 animate-pulse sm:w-56 sm:flex-none" />
        </div>
      </div>

      <ClipCardSkeletons />
    </div>
  );
}
