// Mirrors KnowledgeSkeleton in components/knowledge/knowledge-browser.tsx, which
// mirrors the page: composer, filter row (category pills, search, the place
// pair), deck bar (count, Pick one at random, Recite), grid. Change the page's
// shape and change both.
//
// Sized from the page itself so nothing jumps when it lands. The filter row is
// what the page prerenders (the category pills and the place pair come with
// it), and the place pair is in because the page shows it whenever any card
// has a place. The deck bar is DeckBarPlaceholder (components/knowledge/
// deck-bar.tsx) box for box: the page itself shows those boxes until its list
// is the one its URL asked for, so here, the prerender and the hydrated page
// all agree. It is copied rather than imported to keep this file free of
// client code. Each card is the real card's line boxes (the 17px title at
// leading-snug, the 12px category line, two 14px lines at leading-relaxed,
// the h-7 Practice pill): 177px, the shortest row the grid has. Edit is left
// out: only a signed-in owner sees it, and only once the bar has settled.

const PILL_WIDTHS = ["w-11", "w-[70px]", "w-[66px]", "w-[74px]", "w-24"];
const TITLE_WIDTHS = ["w-3/5", "w-1/2", "w-2/3"];

export default function KnowledgeLoading() {
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only">Loading cards</span>
      <div className="h-12 w-full rounded-xl bg-white/[0.05] motion-safe:animate-pulse" />

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1.5">
          {PILL_WIDTHS.map((w) => (
            <div key={w} className={`h-8 ${w} rounded-full bg-white/[0.05] motion-safe:animate-pulse`} />
          ))}
        </div>
        <div className="h-8 w-44 rounded-lg bg-white/[0.05] motion-safe:animate-pulse" />
        <div className="flex gap-2">
          <div className="h-8 w-[148px] rounded-lg bg-white/[0.05] motion-safe:animate-pulse" />
          <div className="h-8 w-[131px] rounded-lg bg-white/[0.05] motion-safe:animate-pulse" />
        </div>
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(2rem,auto)] items-center gap-3 sm:flex sm:justify-between">
          <div className="h-4 w-32 rounded bg-white/[0.05] motion-safe:animate-pulse" />
          <div className="col-span-2 grid grid-cols-2 gap-2 max-[360px]:grid-cols-1 sm:flex">
            <div className="h-11 rounded-full bg-white/[0.05] motion-safe:animate-pulse sm:h-10 sm:w-[179px]" />
            <div className="h-11 rounded-full bg-white/[0.08] motion-safe:animate-pulse sm:h-10 sm:w-[104px]" />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex flex-col rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
              <div className="flex h-[23.375px] items-center">
                <div className={`h-3.5 ${TITLE_WIDTHS[i % 3]} rounded bg-white/[0.06] motion-safe:animate-pulse`} />
              </div>
              <div className="mt-1 flex h-4 items-center">
                <div className="h-2.5 w-12 rounded bg-white/[0.06] motion-safe:animate-pulse" />
              </div>
              <div className="mt-2.5">
                <div className="flex h-[22.75px] items-center">
                  <div className="h-3 w-full rounded bg-white/[0.06] motion-safe:animate-pulse" />
                </div>
                <div className="flex h-[22.75px] items-center">
                  <div className="h-3 w-3/4 rounded bg-white/[0.06] motion-safe:animate-pulse" />
                </div>
              </div>
              <div className="mt-auto flex items-center justify-between pt-4">
                <div className="h-7 w-[68px] rounded-full bg-white/[0.05] motion-safe:animate-pulse" />
                <div className="flex gap-[3px]">
                  {Array.from({ length: 7 }).map((_, t) => (
                    <div key={t} className="h-1 w-2 rounded-full bg-white/[0.08]" />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
