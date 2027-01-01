import { readFileSync } from "node:fs";
import path from "node:path";
import type { DanceTrack } from "./dance-track";

/**
 * The true numbers the home page prints around the figure, worked out once at
 * build time from the tracker's own file. Server only: it reads files.
 */
export interface DanceChart {
  label: string;
  unit: string;
  /** One value for each recorded frame. */
  values: number[];
  max: number;
}

export interface DanceReadout {
  /** Seconds of video, and how many of its frames they span. */
  seconds: number;
  sourceFrames: number;
  half: number;
  still: { time: number; frame: number; index: number; joints: number[]; found: number[] };
  jointNames: string[];
  charts: DanceChart[];
  /** Pixels an average joint travelled in each second of the clip. */
  moved: number[];
  code: { file: string; lines: { number: number; text: string; mode: string | null }[] };
}

const RIGHT_WRIST = 5;
const HIPS = [6, 7];

function shownCode(): DanceReadout["code"] {
  const file = "lib/dance-dots.ts";
  const all = readFileSync(path.join(process.cwd(), file), "utf8").split("\n");
  const from = all.indexOf("// shown: from here") + 1;
  const to = all.indexOf("// shown: to here");
  if (from < 1 || to < from) throw new Error(`${file}: the "shown" marks are gone`);
  let mode: string | null = null;
  const lines = all.slice(from, to).map((text, i) => {
    const start = /^ {2}(\w+)\(/.exec(text);
    if (start) mode = start[1];
    else if (/^\S/.test(text)) mode = null;
    return { number: from + i + 1, text, mode };
  });
  return { file, lines };
}

export function readDance(): DanceReadout {
  const track = JSON.parse(
    readFileSync(path.join(process.cwd(), "public", "dance", "joints.json"), "utf8"),
  ) as DanceTrack;
  const { joints, pixels, fps, frames, centre, sourceStep, still } = track;
  const count = track.jointNames.length;

  const wrist = joints.map((f) => Math.round((1000 - f[RIGHT_WRIST * 2 + 1]) * pixels));
  const hips = joints.map((f) =>
    Math.round((1000 - (f[HIPS[0] * 2 + 1] + f[HIPS[1] * 2 + 1]) / 2) * pixels),
  );
  // How far the average joint went since the frame before, in pixels.
  const step = joints.map((f, n) => {
    if (n === 0) return 0;
    const old = joints[n - 1];
    const slid = centre[n] - centre[n - 1];
    let sum = 0;
    for (let j = 0; j < count; j++) {
      sum += Math.hypot(f[2 * j] - old[2 * j] + slid, f[2 * j + 1] - old[2 * j + 1]);
    }
    return (sum / count) * pixels;
  });
  const speed = step.map((v) => Math.round(v * fps));
  const moved = Array.from({ length: Math.ceil(frames / fps) }, (_, s) =>
    Math.round(step.slice(s * fps, (s + 1) * fps).reduce((a, b) => a + b, 0)),
  );
  const chart = (label: string, unit: string, values: number[]): DanceChart => ({
    label, unit, values, max: Math.max(...values),
  });

  return {
    seconds: frames / fps,
    sourceFrames: frames * sourceStep,
    half: track.half,
    still: {
      time: still / fps,
      frame: still * sourceStep,
      index: still,
      joints: joints[still],
      found: track.found[still],
    },
    jointNames: track.jointNames,
    charts: [
      chart("right wrist height", "px", wrist),
      chart("hip height", "px", hips),
      chart("speed", "px/s", speed),
    ],
    moved,
    code: shownCode(),
  };
}
