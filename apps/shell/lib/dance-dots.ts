/**
 * Draws Shane as a figure of light.
 *
 * The look comes from an art piece, "White Figure / Code View" (HTK-1/64) by
 * terneinchernaja: https://www.instagram.com/reel/DhksokquSJ3/
 * Only the idea and the feel. No code, no frame and no number was copied.
 *
 * Every dot is a point that tools/dance-tracker followed on his body in a
 * video. `PLACE.body` leaves the dots where they were tracked, the others move them
 * for an effect, and nothing else here moves them.
 *
 * The lines between the two "shown" marks are printed on the home page as they
 * stand (lib/dance-readout.ts reads this file), so keep them short.
 */
export type Mode = "body" | "threads" | "orb" | "rain";

export interface Stage {
  /** Half the width of the canvas, in the track's units. */
  half: number;
  /** Canvas pixels in one unit. */
  scale: number;
}

/** x and y are where the dot was tracked; `half` is Stage.half. */
type Place = (x: number, y: number, time: number, half: number) => void;

/** When, in seconds of the clip, the dots set off for something else. */
export const PLAN: { at: number; take: number; to: Mode }[] = [
  { at: 0, take: 0.9, to: "body" },
  { at: 18, take: 1.1, to: "threads" },
  { at: 19.6, take: 0.8, to: "orb" },
  { at: 21.5, take: 0.7, to: "rain" },
  { at: 22.6, take: 1.1, to: "body" },
  { at: 30.2, take: 0.6, to: "rain" },
];

/** A number from 0 to 1 that is always the same for the same dot. */
function own(i: number, salt: number): number {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/** Which effect is on at a time, which one it came from, and how far along it is. */
export function plan(time: number): { from: Mode; to: Mode; far: number } {
  let k = PLAN.length - 1;
  while (k > 0 && PLAN[k].at > time) k--;
  const from = PLAN[(k + PLAN.length - 1) % PLAN.length].to;
  const far = Math.min(1, (time - PLAN[k].at) / PLAN[k].take);
  return { from: far < 1 ? from : PLAN[k].to, to: PLAN[k].to, far };
}

/** The dot being placed: two numbers of its own, where it goes, how bright. */
const dot = { a: 0, b: 0, x: 0, y: 0, light: 1 };

// shown: from here
const PLACE: Record<Mode, Place> = {
  body(x, y) {
    dot.x = x;
    dot.y = y;
    dot.light = 1;
  },
  threads(x, y) {
    dot.x = Math.round(x / 26) * 26;
    dot.y = y + (dot.a - 0.5) * 1100;
    dot.light = 0.75;
  },
  orb(x, y, time) {
    const up = 1 - 2 * dot.a;
    const turn = dot.b * 6.28 + time;
    const wide = Math.sqrt(1 - up * up);
    dot.x = Math.cos(turn) * wide * 340;
    dot.y = 500 - up * 340;
    dot.light = 0.7 + Math.sin(turn) / 4;
  },
  rain(x, y, time, half) {
    const speed = 0.7 + dot.a * 0.5;
    const fall = dot.b + time * speed;
    dot.x = (dot.a * 2 - 1) * half;
    dot.y = (fall % 1) * 1120 - 60;
    dot.light = 0.8;
  },
};
// shown: to here

/** One dot with its glow, drawn once and then stamped. */
export function makeDot(ratio: number): HTMLCanvasElement {
  const size = Math.ceil(9 * ratio);
  const stamp = document.createElement("canvas");
  stamp.width = stamp.height = size;
  const ctx = stamp.getContext("2d");
  if (!ctx) return stamp;
  const c = size / 2;
  const glow = ctx.createRadialGradient(c, c, 0, c, c, c);
  glow.addColorStop(0, "rgb(255 255 255 / 1)");
  glow.addColorStop(0.12, "rgb(255 255 255 / 0.85)");
  glow.addColorStop(0.22, "rgb(255 255 255 / 0.075)");
  glow.addColorStop(1, "rgb(255 255 255 / 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  return stamp;
}

/** Draws every dot for one moment of the clip. `time` is in seconds. */
export function drawDots(
  ctx: CanvasRenderingContext2D,
  stamp: HTMLCanvasElement,
  grid: Int16Array,
  count: number,
  fps: number,
  time: number,
  stage: Stage,
) {
  const frames = grid.length / count / 2;
  const at = Math.min(frames - 1, time * fps);
  const n = Math.floor(at);
  const part = at - n;
  const a = n * count * 2;
  const b = Math.min(frames - 1, n + 1) * count * 2;
  const { from, to, far } = plan(time);
  const middle = ctx.canvas.width / 2;
  const top = (ctx.canvas.height - 1000 * stage.scale) / 2;
  const back = stamp.width / 2;

  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.globalCompositeOperation = "lighter";

  for (let i = 0; i < count; i++) {
    let x = grid[a + 2 * i];
    let y = grid[a + 2 * i + 1];
    const nx = grid[b + 2 * i];
    const ny = grid[b + 2 * i + 1];
    if (Math.abs(nx - x) < 96 && Math.abs(ny - y) < 96) {
      x += (nx - x) * part;
      y += (ny - y) * part;
    }
    dot.a = own(i, 1);
    dot.b = own(i, 2);
    PLACE[to](x, y, time, stage.half);
    if (far < 1) {
      // Dots do not all leave at once.
      const late = own(i, 3) * 0.45;
      const p = Math.min(1, Math.max(0, (far - late) / 0.55));
      const ease = p * p * (3 - 2 * p);
      const tx = dot.x;
      const ty = dot.y;
      const light = dot.light;
      PLACE[from](x, y, time, stage.half);
      dot.x += (tx - dot.x) * ease;
      dot.y += (ty - dot.y) * ease;
      dot.light += (light - dot.light) * ease;
    }
    ctx.globalAlpha = dot.light;
    ctx.drawImage(stamp, middle + dot.x * stage.scale - back, top + dot.y * stage.scale - back);
  }
}
