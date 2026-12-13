// wheel/layout.tsx is a passthrough, so this skeleton renders the page's own
// container (mx-auto max-w-5xl px-4 py-12): the header, the wheel with its
// Spin button, the entries column and the saved-wheels row from wheel/page.tsx.
export default function WheelLoading() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <header className="mb-8 flex flex-wrap items-baseline justify-between gap-3">
        <div className="space-y-2">
          <div className="h-8 w-40 rounded bg-white/8 animate-pulse" />
          <div className="h-3 w-96 max-w-full rounded bg-white/8 animate-pulse" />
        </div>
        <div className="h-4 w-16 rounded bg-white/8 animate-pulse" />
      </header>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="flex flex-col items-center gap-5">
          <div className="aspect-square w-full max-w-[22rem] rounded-full bg-white/8 animate-pulse" />
          <div className="h-11 w-28 rounded-full bg-white/8 animate-pulse" />
        </div>
        <div>
          <div className="mb-3 h-6 w-28 rounded bg-white/8 animate-pulse" />
          <div className="flex gap-2">
            <div className="h-9 flex-1 rounded-md bg-white/8 animate-pulse" />
            <div className="h-9 w-14 rounded-md bg-white/8 animate-pulse" />
          </div>
          <div className="mt-4 h-40 rounded-lg bg-white/8 animate-pulse" />
        </div>
      </div>

      <div className="mt-12 border-t border-white/[0.08] pt-8">
        <div className="h-6 w-36 rounded bg-white/8 animate-pulse" />
        <div className="mt-4 h-9 max-w-lg rounded-md bg-white/8 animate-pulse" />
      </div>
    </div>
  );
}
