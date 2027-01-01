"use client";

/**
 * The figure behind the periodic table. It is a backdrop and nothing more: no
 * words, no clicks, hidden from screen readers, and under everything else.
 *
 * HomeView mounts it only while the Table view shows and the table is up, so
 * no other view or page asks for its file. lib/dance-dots.ts draws it.
 */
import { useEffect, useRef } from "react";
import { makePainter, placeDots, type Stage } from "@/lib/dance-dots";
import { DANCE_POINTS_URL, unpack, type DanceTrack } from "@/lib/dance-track";

/**
 * How bright the figure is, from 0 to 1. This is the one number to change.
 * Dots that overlap add up to white and no further, so the figure never adds
 * more light than this behind a label, on top of the page's own. Above about 0.14 the smallest grey labels fall
 * under 4.5:1.
 */
const BRIGHTNESS = 0.14;

/** The height of his picture, against the height of the table. */
const TALL = 1.12;
/** How much of that stands above the table's top edge; the rest is his feet's room below. */
const ABOVE = 0.1;
/** The width of a dot, against the height of the table. */
const DOT = 0.0052;
/** Most pictures drawn in a second. The dance itself was recorded at 12. */
const RATE = 30;
/** Canvas pixels to one CSS pixel, at most. The dots are soft and dim. */
const SHARP = 1.5;

/** Kept after the first load, so going back and forth does not unpack it again. */
let kept: DanceTrack | null = null;

async function load(signal: AbortSignal): Promise<DanceTrack> {
  if (kept) return kept;
  const res = await fetch(DANCE_POINTS_URL, { signal });
  if (!res.ok) throw new Error(`${DANCE_POINTS_URL}: ${res.status}`);
  kept = await unpack(await res.arrayBuffer());
  return kept;
}

export function DanceBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const table = canvas?.parentElement;
    if (!canvas || !table || typeof DecompressionStream === "undefined") return;
    let paint = makePainter(canvas);
    if (!paint) return;
    const stop = new AbortController();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stage: Stage = { width: 1, height: 1, scale: 1, top: 0, fade: 1 };
    let track: DanceTrack | null = null;
    let dots = new Float32Array(0);
    let size = 1;
    let time = 0;
    let last = 0;
    let frame = 0;
    let seen = true;

    const draw = () => {
      if (!track || !paint) return;
      placeDots(dots, track, time, stage);
      paint(dots, size);
    };
    const fit = () => {
      const box = canvas.getBoundingClientRect();
      const grid = table.getBoundingClientRect();
      if (!box.width || !box.height || !grid.height) return;
      const ratio = Math.min(SHARP, window.devicePixelRatio || 1);
      stage.width = canvas.width = Math.round(box.width * ratio);
      stage.height = canvas.height = Math.round(box.height * ratio);
      const tall = grid.height * TALL * ratio;
      stage.scale = tall / 1000;
      stage.top = (grid.top - box.top) * ratio - tall * ABOVE;
      stage.fade = 48 * ratio;
      size = grid.height * DOT * ratio;
      draw();
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const gone = now - last;
      // A little early is on time: a 60 Hz screen's frames are never exact.
      if (last && gone < 1000 / RATE - 4) return;
      // A long gap is a page that was away, not time he danced.
      if (track && last) time = (time + Math.min(100, gone) / 1000) % (track.frames / track.fps);
      last = now;
      draw();
    };
    /** Runs the loop while there is someone to see it, and rests otherwise. */
    const run = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (track && seen && !document.hidden && !calm.matches) frame = requestAnimationFrame(tick);
    };

    const shape = new ResizeObserver(fit);
    const sight = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      run();
    });
    document.addEventListener("visibilitychange", run, { signal: stop.signal });
    calm.addEventListener("change", run, { signal: stop.signal });
    // A phone may take the drawing memory back while the page is away.
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault(), { signal: stop.signal });
    canvas.addEventListener(
      "webglcontextrestored",
      () => {
        paint = makePainter(canvas);
        draw();
      },
      { signal: stop.signal },
    );

    // The table first: the file is asked for once most of its entrance has run.
    const wait = setTimeout(() => {
      load(stop.signal).then(
        (got) => {
          if (stop.signal.aborted) return;
          track = got;
          time = got.still / got.fps;
          dots = new Float32Array(got.points * 3);
          shape.observe(canvas);
          shape.observe(table);
          sight.observe(canvas);
          fit();
          canvas.style.opacity = String(BRIGHTNESS);
          run();
        },
        () => {
          // No figure, then. The table does not need it.
        },
      );
    }, 900);

    return () => {
      clearTimeout(wait);
      stop.abort();
      cancelAnimationFrame(frame);
      shape.disconnect();
      sight.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      // Out to the edges of the screen through the Table view's own padding, and
      // down no further than that padding, so the page gets no longer.
      className="pointer-events-none absolute -inset-x-2 -bottom-10 -top-16 -z-[3] h-[calc(100%+6.5rem)] w-[calc(100%+1rem)] opacity-0 transition-opacity duration-1000 sm:-inset-x-4 sm:-bottom-14 sm:h-[calc(100%+7.5rem)] sm:w-[calc(100%+2rem)] md:-inset-x-6 md:-bottom-20 md:h-[calc(100%+9rem)] md:w-[calc(100%+3rem)] print:hidden"
    />
  );
}
