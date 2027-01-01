"use client";

/**
 * Shane dancing as a figure of light, and the numbers that go with it.
 *
 * The look comes from an art piece, "White Figure / Code View" (HTK-1/64) by
 * terneinchernaja: https://www.instagram.com/reel/DhksokquSJ3/
 * Only the idea and the feel. No code, no frame and no number was copied.
 *
 * What is shown is recorded: tools/dance-tracker followed his body in a video
 * and wrote the points, lib/dance-dots.ts draws them, and every number printed
 * here comes from the same files.
 *
 * The server sends a still picture of the dots together with the joints and
 * numbers of that same moment, all of it solid from the first paint (SHAN-549).
 * The points are fetched after that, and the loop starts from the still, so the
 * change from picture to canvas is not seen. With motion turned off, the still
 * is all there is and nothing is fetched.
 */
import { useEffect, type RefObject } from "react";
import type { DanceReadout } from "@/lib/dance-readout";
import { drawDots, makeDot, plan, type Stage } from "@/lib/dance-dots";
import {
  DANCE_JOINTS_URL,
  DANCE_POINTS_URL,
  DANCE_STILL_URL,
  unpack,
  type DanceTrack,
} from "@/lib/dance-track";

/** The joints that carry a label on the figure, and the side it stands on. */
const LABELLED = [
  { joint: "right wrist", side: -1 },
  { joint: "left wrist", side: 1 },
] as const;
/** Where a label's line starts, in units from the top of the picture. */
const LINE_TOP = 88;
const SQUARE = 16;

function clock(seconds: number): string {
  const tenths = Math.floor(seconds * 10 + 1e-6);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

function all<T extends Element>(root: Element, name: string): T[] {
  return Array.from(root.querySelectorAll<T>(`[data-dance="${name}"]`));
}

/**
 * Plays the loop inside `root` while `active`. It writes to the marked elements
 * directly: twelve joints and a dozen numbers, many times a second, are no work
 * for React.
 */
export function useDance(root: RefObject<HTMLElement | null>, active: boolean, dance: DanceReadout) {
  useEffect(() => {
    const el = root.current;
    if (!el || !active) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (typeof DecompressionStream === "undefined") return;
    const canvas = all<HTMLCanvasElement>(el, "canvas")[0];
    const still = all<HTMLElement>(el, "still")[0];
    const ctx = canvas?.getContext("2d");
    if (!canvas || !still || !ctx) return;

    const stop = new AbortController();
    let frame = 0;
    let watcher: ResizeObserver | undefined;

    const play = (track: DanceTrack, grid: Int16Array) => {
      const squares = all<SVGRectElement>(el, "square");
      const lines = all<SVGLineElement>(el, "line");
      const places = all<HTMLElement>(el, "place");
      const times = all<HTMLElement>(el, "time");
      const counts = all<HTMLElement>(el, "frame");
      const cursors = all<SVGLineElement>(el, "cursor");
      const values = all<HTMLElement>(el, "value");
      const bars = all<SVGRectElement>(el, "bar");
      const code = all<HTMLElement>(el, "code");

      const stage: Stage = { half: 1, scale: 1 };
      let dot = makeDot(1);
      let time = track.still / track.fps;
      let last = 0;
      let shown = -1;
      let mode = "";
      let second = -1;
      const length = track.frames / track.fps;

      const fit = () => {
        const { width, height } = canvas.getBoundingClientRect();
        if (!width || !height) return;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        stage.scale = Math.min(canvas.height / 1000, canvas.width / (2 * track.half));
        stage.half = canvas.width / 2 / stage.scale;
        dot = makeDot(ratio);
      };

      const draw = () => {
        drawDots(ctx, dot, grid, track.points, track.fps, time, stage);
        const at = Math.min(track.frames - 1, time * track.fps);
        const n = Math.floor(at);
        const now = track.joints[n];
        const next = track.joints[Math.min(track.frames - 1, n + 1)];
        const where = (k: number) => now[k] + (next[k] - now[k]) * (at - n);
        for (const s of squares) {
          const j = Number(s.dataset.joint);
          s.setAttribute("x", String(where(2 * j) - SQUARE / 2));
          s.setAttribute("y", String(where(2 * j + 1) - SQUARE / 2));
        }
        for (const l of lines) {
          const j = Number(l.dataset.joint);
          l.setAttribute("x2", String(where(2 * j)));
          l.setAttribute("y2", String(where(2 * j + 1)));
        }

        if (n === shown) return;
        shown = n;
        for (const p of places) {
          const j = Number(p.dataset.joint);
          p.textContent = `${track.found[n][2 * j]}, ${track.found[n][2 * j + 1]}`;
        }
        for (const t of times) t.textContent = clock(n / track.fps);
        for (const c of counts) c.textContent = String(n * track.sourceStep);
        for (const c of cursors) {
          c.setAttribute("x1", String(n));
          c.setAttribute("x2", String(n));
        }
        values.forEach((v, k) => (v.textContent = String(dance.charts[k].values[n])));
        const s = Math.floor(n / track.fps);
        if (s !== second) {
          second = s;
          bars.forEach((b, k) => b.toggleAttribute("data-on", k === s));
        }
        const on = plan(time).to;
        if (on !== mode) {
          mode = on;
          code.forEach((c) => c.toggleAttribute("data-on", c.dataset.mode === on));
        }
      };

      const tick = (stamp: number) => {
        // A long gap is a tab that was away, not time he danced.
        const gone = last ? Math.min(0.1, (stamp - last) / 1000) : 0;
        last = stamp;
        time = (time + gone) % length;
        draw();
        frame = requestAnimationFrame(tick);
      };
      const run = () => {
        cancelAnimationFrame(frame);
        last = 0;
        if (!document.hidden) frame = requestAnimationFrame(tick);
      };

      fit();
      draw();
      still.style.opacity = "0";
      watcher = new ResizeObserver(() => {
        fit();
        draw();
      });
      watcher.observe(canvas);
      document.addEventListener("visibilitychange", run, { signal: stop.signal });
      run();
    };

    const load = async () => {
      try {
        const get = async (url: string) => {
          const res = await fetch(url, { signal: stop.signal });
          if (!res.ok) throw new Error(`${url}: ${res.status}`);
          return res;
        };
        const [points, joints] = await Promise.all([get(DANCE_POINTS_URL), get(DANCE_JOINTS_URL)]);
        const track = (await joints.json()) as DanceTrack;
        const grid = await unpack(await points.arrayBuffer(), track.frames, track.points);
        if (!stop.signal.aborted) play(track, grid);
      } catch {
        // The still and its numbers stay, and they are true on their own.
      }
    };

    // After the first paint, and late enough that a visitor whose page turns
    // out to open on the table never asks for the points.
    const wait = setTimeout(load, 250);
    return () => {
      clearTimeout(wait);
      stop.abort();
      cancelAnimationFrame(frame);
      watcher?.disconnect();
      // The marked elements keep the moment the loop stopped at, and so does
      // the canvas, so coming back to this view shows one moment, not two.
    };
  }, [root, active, dance]);
}

/** The height of the figure's stage. app/loading.tsx draws the same box. */
export const DANCE_STAGE = "relative h-[54svh] min-h-[20rem] w-full overflow-hidden sm:h-[62svh]";

/** The picture's own box: as large as the stage allows, in the picture's shape. */
const BOX = "absolute left-1/2 top-1/2 h-full max-w-full -translate-x-1/2 -translate-y-1/2";

export function DanceStill() {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- already the right size and format
    <img
      data-dance="still"
      src={DANCE_STILL_URL}
      alt="Shane dancing, drawn as white dots."
      fetchPriority="high"
      className="absolute inset-0 h-full w-full object-contain mix-blend-screen"
    />
  );
}

export function DanceFigure({ dance }: { dance: DanceReadout }) {
  const { half, still, jointNames } = dance;
  return (
    <div className={`${DANCE_STAGE} font-mono text-xs leading-4 text-gray-300`}>
      <DanceStill />
      <canvas data-dance="canvas" aria-hidden="true" className="absolute inset-0 h-full w-full" />
      <svg
        aria-hidden="true"
        viewBox={`${-half} 0 ${half * 2} 1000`}
        className="absolute inset-0 h-full w-full overflow-visible"
        fill="none"
        stroke="#fff"
      >
        {LABELLED.map(({ joint, side }) => {
          const j = jointNames.indexOf(joint);
          return (
            <line
              key={joint}
              data-dance="line"
              data-joint={j}
              x1={side * half * 0.94}
              y1={LINE_TOP}
              x2={still.joints[2 * j]}
              y2={still.joints[2 * j + 1]}
              strokeOpacity={0.55}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
        {jointNames.map((name, j) => (
          <rect
            key={name}
            data-dance="square"
            data-joint={j}
            x={still.joints[2 * j] - SQUARE / 2}
            y={still.joints[2 * j + 1] - SQUARE / 2}
            width={SQUARE}
            height={SQUARE}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <div className={BOX} style={{ aspectRatio: `${half * 2} / 1000` }}>
        {LABELLED.map(({ joint, side }) => {
          const j = jointNames.indexOf(joint);
          return (
            <p
              key={joint}
              className={`absolute top-1 bg-[var(--background)] tabular-nums ${side < 0 ? "left-[3%]" : "right-[3%] text-right"}`}
            >
              {joint}
              <br />
              <span data-dance="place" data-joint={j} className="text-white">
                {still.found[2 * j]}, {still.found[2 * j + 1]}
              </span>
            </p>
          );
        })}
      </div>
      <p className="absolute bottom-1 left-5 bg-[var(--background)] tabular-nums sm:left-8 md:left-12">
        time <span data-dance="time" className="text-white">{clock(still.time)}</span>
        <br />
        frame <span data-dance="frame" className="text-white">{still.frame}</span> / {dance.sourceFrames}
      </p>
    </div>
  );
}

/** Every tracked joint and where the tracker found it, in pixels of the video. */
export function DanceJoints({ dance, className }: { dance: DanceReadout; className: string }) {
  return (
    <dl className={`grid grid-cols-[auto_auto] justify-between gap-x-6 font-mono text-xs leading-5 tabular-nums ${className}`}>
      {dance.jointNames.map((name, j) => (
        <div key={name} className="col-span-2 grid grid-cols-subgrid">
          <dt className="text-gray-400">{name}</dt>
          <dd data-dance="place" data-joint={j} className="text-right text-gray-200">
            {dance.still.found[2 * j]}, {dance.still.found[2 * j + 1]}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function DanceCharts({ dance }: { dance: DanceReadout }) {
  const { charts, moved, still } = dance;
  const most = Math.max(...moved);
  const second = Math.floor(still.time);
  return (
    <div className="flex flex-col gap-6 font-mono text-xs text-gray-400">
      {charts.map((chart) => {
        const wide = chart.values.length - 1;
        const d = chart.values
          .map((v, n) => `${n ? "L" : "M"}${n} ${(48 - (v / chart.max) * 46).toFixed(1)}`)
          .join("");
        return (
          <div key={chart.label}>
            <p className="flex justify-between tabular-nums">
              {chart.label}
              <span>
                <span data-dance="value" className="text-white">{chart.values[still.index]}</span> {chart.unit}
              </span>
            </p>
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${wide} 50`}
              preserveAspectRatio="none"
              className="mt-2 h-14 w-full border-b border-white/20"
              fill="none"
              stroke="#fff"
            >
              <path d={d} strokeOpacity={0.8} vectorEffect="non-scaling-stroke" />
              <line
                data-dance="cursor"
                x1={still.index}
                x2={still.index}
                y1={0}
                y2={50}
                strokeOpacity={0.5}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </div>
        );
      })}
      <div>
        <p className="flex justify-between tabular-nums">
          movement in each second
          <span>most {most} px</span>
        </p>
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${moved.length} 50`}
          preserveAspectRatio="none"
          className="mt-2 h-20 w-full border-b border-white/20"
        >
          {moved.map((v, s) => (
            <rect
              key={s}
              data-dance="bar"
              data-on={s === second ? "" : undefined}
              x={s}
              y={50 - (v / most) * 50}
              width={0.5}
              height={(v / most) * 50}
              className="fill-gray-600 data-[on]:fill-white"
            />
          ))}
        </svg>
      </div>
    </div>
  );
}

/** The lines of lib/dance-dots.ts that place the dots, the ones at work now lit. */
export function DanceCode({ dance }: { dance: DanceReadout }) {
  const { file, lines } = dance.code;
  return (
    <figure className="font-mono text-xs leading-[1.15rem]">
      <figcaption className="mb-3 text-gray-400">{file}</figcaption>
      <pre className="gap-12 whitespace-pre-wrap lg:columns-2">
        <code>
          {lines.map(({ number, text, mode }) => (
            <span
              key={number}
              data-dance="code"
              data-mode={mode ?? undefined}
              data-on={mode === "body" ? "" : undefined}
              className="grid grid-cols-[2.25rem_1fr] text-gray-400 data-[on]:bg-white/10 data-[on]:text-white"
            >
              <span>{number}</span>
              <span>{text || " "}</span>
            </span>
          ))}
        </code>
      </pre>
    </figure>
  );
}
