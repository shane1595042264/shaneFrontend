import { DANCE_STAGE, DanceStill } from "@/components/dance-figure";

/**
 * Homepage Suspense fallback.
 *
 * It mirrors the Portfolio view (components/portfolio-view.tsx) because that
 * is what the homepage now opens on for a signed-out visitor, which is
 * everyone on a first load (SHAN-517). It used to draw a grid of squares for
 * the periodic table, and left alone it would have flashed a table-shaped
 * placeholder in front of a hero-shaped page on every cold load.
 *
 * The figure's still picture is a plain file, so the skeleton shows the real one.
 *
 * Keep the widths and the gaps here in step with portfolio-view.tsx — the
 * point of a skeleton is that nothing moves when the real markup replaces it.
 *
 * Do not delete this file to "simplify" the boundary away: removing it was
 * measured on prod during SHAN-504 and made the intermittent cold-load React
 * #418 rate worse, not better.
 */
export default function HomeLoading() {
  return (
    <div data-mono="" className="flex w-full flex-col items-center">
      {/* The Portfolio / Table switch that HomeView renders above both views. */}
      <div className="mx-auto flex w-full max-w-[1100px] justify-end px-5 pt-5 sm:px-8">
        <div className="h-[38px] w-40 animate-pulse rounded-full border border-white/[0.08] bg-white/[0.02]" />
      </div>

      <div className="w-full pb-20">
        <div className={DANCE_STAGE}>
          <DanceStill />
        </div>
        <div className="grid gap-x-12 gap-y-5 px-5 pt-4 sm:px-8 md:px-12 lg:grid-cols-[1fr_22rem]">
          <div className="flex flex-col gap-2 lg:order-2 lg:pt-1">
            <div className="h-3 w-full animate-pulse bg-white/8" />
            <div className="h-3 w-full animate-pulse bg-white/8" />
            <div className="h-3 w-2/3 animate-pulse bg-white/8" />
            <div className="h-3 w-1/2 animate-pulse bg-white/8" />
          </div>
          <div className="flex flex-col gap-3">
            <div className="h-3 w-20 animate-pulse bg-white/8" />
            <div className="h-6 w-[85%] max-w-xl animate-pulse bg-white/8 sm:h-9 lg:h-12" />
            <div className="h-6 w-[90%] max-w-xl animate-pulse bg-white/8 sm:h-9 lg:h-12" />
            <div className="h-4 w-full max-w-2xl animate-pulse bg-white/5" />
          </div>
        </div>
      </div>
    </div>
  );
}
