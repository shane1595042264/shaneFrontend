"use client";

import { useRef } from "react";
import {
  DanceCharts,
  DanceCode,
  DanceFigure,
  DanceJoints,
  useDance,
} from "@/components/dance-figure";
import type { DanceReadout } from "@/lib/dance-readout";
import {
  FEATURED_PROJECTS,
  PORTFOLIO_HERO,
  portfolioSlotLabel,
  PROFILE_LINKS,
  RESERVED_SLOTS,
} from "@/lib/portfolio";

const REEL_URL = "https://www.instagram.com/reel/DdxYaQfB7HY/";
const INSTAGRAM_URL = PROFILE_LINKS.find((profile) => profile.id === "instagram")?.url;

const GUTTER = "px-5 sm:px-8 md:px-12";
const TEXT_LINK =
  "text-white underline decoration-white/40 underline-offset-4 transition-colors duration-300 hover:decoration-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60";

/**
 * The Portfolio view of the homepage (SHAN-517): what a signed-out visitor
 * lands on. Shane dancing as a figure of light, with a readout of true numbers
 * around it (components/dance-figure.tsx says where the look comes from).
 *
 * The view is black, white and grey: no card, no rounded corner, no shadow, and
 * brightness alone says what matters. `data-mono` on the wrapper in
 * components/home-view.tsx takes the colour out of everything around it, and
 * app/globals.css holds those rules.
 *
 * Two constraints carried over unchanged, both measured:
 *  - SHAN-549: nothing fades in from opacity 0, so the hero is legible, and
 *    LCP-eligible, on the first frame.
 *  - Every muted tone is text-gray-400 or lighter (lib/contrast-guard.ts), and
 *    no text is smaller than 12px.
 */
export function PortfolioView({
  /**
   * False while the Table view is showing. This subtree stays mounted then
   * (components/home-view.tsx explains why), and the dance stops.
   */
  active,
  dance,
  onShowTable,
}: {
  active: boolean;
  dance: DanceReadout;
  onShowTable: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useDance(root, active, dance);

  return (
    <div ref={root} className="relative w-full overflow-hidden pb-20">
      <DanceFigure dance={dance} />

      <div className={`grid gap-x-12 gap-y-5 pt-4 lg:grid-cols-[1fr_22rem] ${GUTTER}`}>
        <div className="font-mono text-[13px] leading-5 text-gray-300 lg:order-2 lg:pt-1">
          <p>
            That&apos;s me dancing. A program tracked the video and drew the
            dots. When the dots fly apart, that&apos;s the program.
          </p>
          <p className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
            <a href={REEL_URL} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
              Watch the reel
            </a>
            <a href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
              @douvleplus
            </a>
          </p>
        </div>

        <header className="flex flex-col gap-3">
          <p className="font-mono text-xs text-gray-400">{PORTFOLIO_HERO.eyebrow}</p>
          {/*
            The line break is data, not layout (SHAN-519): app/opengraph-image.tsx
            renders the same two lines so the share card breaks where the page
            does. The second line is the quieter tone of the pair.
          */}
          <h1 className="font-mono text-[1.5rem] font-medium leading-[1.15] tracking-[-0.05em] text-white sm:text-4xl lg:text-5xl">
            {PORTFOLIO_HERO.headline[0]}
            <br />
            <span className="text-gray-400">{PORTFOLIO_HERO.headline[1]}</span>
          </h1>
          <p className="max-w-2xl font-mono text-sm leading-relaxed text-gray-300">
            {PORTFOLIO_HERO.blurb}
          </p>
        </header>
      </div>

      <div className={`mt-16 grid gap-x-16 gap-y-16 lg:grid-cols-[1fr_22rem] ${GUTTER}`}>
        <section aria-labelledby="featured-work" className="font-mono">
          <h2 id="featured-work" className="pb-3 text-xs text-gray-400">
            {PORTFOLIO_HERO.sectionLabel}
          </h2>

          {FEATURED_PROJECTS.map((project, index) => (
            <a
              key={project.id}
              href={project.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${project.name}: ${project.tagline} Opens ${project.host} in a new tab.`}
              className="group/project grid grid-cols-[2.25rem_1fr] border-t border-white/30 py-6 transition-colors duration-300 hover:border-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <span aria-hidden="true" className="text-xs leading-9 text-gray-400">
                {portfolioSlotLabel(index)}
              </span>
              <div className="flex min-w-0 flex-col gap-4">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-3xl font-medium tracking-[-0.05em] text-white">{project.name}</span>
                  <span className="flex items-center gap-2 text-xs text-gray-300">
                    <span aria-hidden="true" className="h-1.5 w-1.5 bg-white" />
                    live
                  </span>
                </div>
                <span className="-mt-3 text-xs text-gray-400">{project.host}</span>
                <p className="max-w-xl text-base leading-relaxed text-white">{project.tagline}</p>
                <p className="max-w-xl text-sm leading-relaxed text-gray-400">{project.blurb}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-3 text-xs text-gray-400">
                  {project.tags.map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                  <span className="text-sm text-white underline decoration-white/40 underline-offset-4 transition-colors duration-300 group-hover/project:decoration-white sm:ml-auto">
                    Open {project.host} &#8599;
                  </span>
                </div>
              </div>
            </a>
          ))}

          {/*
            Reserved slots. A list with no open end reads like the entire
            portfolio; these say it is a selection. Decoration only: aria-hidden,
            not focusable, no link (SHAN-544).
          */}
          {RESERVED_SLOTS.map((slot) => (
            <div
              key={slot}
              aria-hidden="true"
              className="flex items-center justify-between border-t border-dashed border-white/20 py-5"
            >
              <span className="text-xs text-gray-400">{slot}</span>
              <span className="flex gap-1.5">
                {[0, 1, 2].map((dot) => (
                  <span key={dot} className="h-1 w-1 bg-white/30" />
                ))}
              </span>
            </div>
          ))}
        </section>

        <div className="flex flex-col gap-10">
          <DanceCharts dance={dance} />
          {/* On a wide screen this is the narrow column at the far left of the figure. */}
          <DanceJoints dance={dance} className="lg:absolute lg:left-12 lg:top-2" />
        </div>
      </div>

      <div className={`mt-16 ${GUTTER}`}>
        <DanceCode dance={dance} />
      </div>

      <footer className={`mt-16 font-mono ${GUTTER}`}>
        <div className="flex flex-col gap-8 border-t border-white/20 pt-8 lg:flex-row lg:justify-between">
          {/*
            SHAN-521: the profiles the Person JSON-LD on this route declares
            in `sameAs`, read from the same const app/page.tsx uses, so the two
            can never disagree. Real anchors: these leave the site.
          */}
          <nav aria-label="Shane's profiles elsewhere">
            <ul className="flex flex-wrap items-center gap-x-6 gap-y-3">
              {PROFILE_LINKS.map((profile) => (
                <li key={profile.id}>
                  <a
                    href={profile.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${profile.label}: opens ${profile.host} in a new tab.`}
                    className="text-sm text-gray-300 underline-offset-4 transition-colors duration-300 hover:text-white hover:underline focus-visible:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                  >
                    {profile.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="flex max-w-md flex-col gap-4">
            <p className="text-sm leading-relaxed text-gray-400">
              The rest of it is filed as a periodic table. Journals, trackers,
              half-finished tools, a few links out.
            </p>
            {/*
              A button, not a link: the table is already in this document and
              switching is a client-side toggle (components/home-view.tsx).
            */}
            <button
              type="button"
              onClick={onShowTable}
              className="w-fit border border-white/40 px-4 py-2.5 text-sm text-white transition-colors duration-300 hover:border-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              Open the periodic table <span aria-hidden="true">&#8594;</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
