/**
 * The recorded dance on the home page: what the tracker's files hold, and how
 * the points file is unpacked. tools/dance-tracker writes both files and its
 * README describes the format; `unpack` mirrors `pack` in track.py.
 */
export const DANCE_POINTS_URL = "/dance/points.bin";
export const DANCE_JOINTS_URL = "/dance/joints.json";
export const DANCE_STILL_URL = "/dance/still.webp";

/** joints.json. Positions are in units: the picture is 1000 units high. */
export interface DanceTrack {
  /** Recorded frames a second, and how many there are. */
  fps: number;
  frames: number;
  points: number;
  /** Half the width of the picture, in units. x runs from -half to half. */
  half: number;
  /** The recorded frame the still picture shows. */
  still: number;
  /** The video's own frame rate, and how many of its frames one recorded frame spans. */
  sourceFps: number;
  sourceStep: number;
  jointNames: string[];
  /** Per frame: x, y of each joint, in units. */
  joints: number[][];
  /** Per frame: x, y of each joint as found, in pixels of the video. */
  found: number[][];
  /** Video pixels in one unit. */
  pixels: number;
  /** Per frame: how far the picture was moved to keep him in the middle, in units. */
  centre: number[];
}

const GRID = 64;
const CELL = 32;
const FAR = 48;

/** x, y of every point in every frame, in units. */
export async function unpack(file: ArrayBuffer, frames: number, count: number): Promise<Int16Array> {
  const stream = new Blob([file]).stream().pipeThrough(new DecompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  const high = bytes.length / 2;
  const grid = new Int16Array(frames * count * 2);
  const now = new Int16Array(count * 2);
  const total = new Int32Array(GRID * GRID * 3);
  let read = 0;

  for (let n = 0; n < frames; n++) {
    // A breather, so a slow phone is never held up by the whole file at once.
    if (n % 40 === 39) await new Promise((done) => setTimeout(done));
    const whole = n === 0 || n === frames - 1;
    const first = whole ? 0 : n % 2;
    const step = whole ? 1 : 2;
    const sent = whole ? count : Math.ceil((count - first) / 2);
    const row = n * count * 2;
    total.fill(0);
    let gx = 0;
    let gy = 0;
    for (let k = 0, i = first; k < sent; k++, i += step) {
      const ox = now[2 * i];
      const oy = now[2 * i + 1];
      const t = (Math.floor(oy / CELL) * GRID + Math.floor(ox / CELL)) * 3;
      const seen = total[t + 2];
      if (seen) {
        gx = Math.floor((2 * total[t] + seen) / (2 * seen));
        gy = Math.floor((2 * total[t + 1] + seen) / (2 * seen));
      }
      const zx = bytes[read + k] | (bytes[high + read + k] << 8);
      const zy = bytes[read + sent + k] | (bytes[high + read + sent + k] << 8);
      const dx = gx + ((zx >> 1) ^ -(zx & 1));
      const dy = gy + ((zy >> 1) ^ -(zy & 1));
      if (Math.abs(dx) <= FAR && Math.abs(dy) <= FAR) {
        total[t] += dx;
        total[t + 1] += dy;
        total[t + 2]++;
      }
      now[2 * i] = ox + dx;
      now[2 * i + 1] = oy + dy;
      grid[row + 2 * i] = ox + dx;
      grid[row + 2 * i + 1] = oy + dy;
    }
    read += sent * 2;
  }

  // The points that sat a frame out go between their two places, unless one of
  // those places is somewhere else on the body altogether.
  for (let n = 1; n < frames - 1; n++) {
    const row = n * count * 2;
    const wide = count * 2;
    for (let i = 1 - (n % 2); i < count; i += 2) {
      for (let a = 0; a < 2; a++) {
        const at = row + 2 * i + a;
        const before = grid[at - wide];
        const after = grid[at + wide];
        const near =
          Math.abs(grid[row + 2 * i - wide] - grid[row + 2 * i + wide]) <= FAR &&
          Math.abs(grid[row + 2 * i + 1 - wide] - grid[row + 2 * i + 1 + wide]) <= FAR;
        grid[at] = near ? (before + after) / 2 : after;
      }
    }
  }
  for (let at = 0; at < grid.length; at += 2) {
    grid[at] = (grid[at] - 512) * 2;
    grid[at + 1] = (grid[at + 1] - 100) * 2;
  }
  return grid;
}
