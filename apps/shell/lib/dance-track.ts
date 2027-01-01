/**
 * The recorded dance behind the periodic table, and how its file is unpacked.
 * tools/dance-tracker writes the file and its README describes the format;
 * `unpack` mirrors `pack` in track.py.
 */
export const DANCE_POINTS_URL = "/dance/points.bin";

export interface DanceTrack {
  /** Recorded frames a second, and how many there are. */
  fps: number;
  frames: number;
  points: number;
  /** The recorded frame to show when nothing moves. */
  still: number;
  /**
   * x, y of every point in every frame, in units: the picture is 1000 units
   * high, y runs down from its top and x is measured from its middle.
   */
  grid: Int16Array;
  /** Per point and frame: 1 where the point did not come from its place a frame before. */
  jump: Uint8Array;
}

const GRID = 64;
const CELL = 32;

/** From the file's steps of 2 units to units. */
const unitX = (step: number) => Math.round((step - 512) * 2);
const unitY = (step: number) => Math.round((step - 100) * 2);

export async function unpack(file: ArrayBuffer): Promise<DanceTrack> {
  const stream = new Blob([file]).stream().pipeThrough(new DecompressionStream("gzip"));
  const all = new Uint8Array(await new Response(stream).arrayBuffer());
  const start = all.indexOf(10) + 1;
  const { fps, frames, points: count, still } = JSON.parse(
    new TextDecoder().decode(all.subarray(0, start)),
  ) as Pick<DanceTrack, "fps" | "frames" | "points" | "still">;

  // How many points each frame sends: all in the first and last, half between.
  const whole = (n: number) => n === 0 || n === frames - 1;
  const sentIn = (n: number) => (whole(n) ? count : Math.ceil((count - (n % 2)) / 2));
  let numbers = 0;
  for (let n = 0; n < frames; n++) numbers += sentIn(n) * 2;
  const low = all.subarray(start);
  const high = low.subarray(numbers);
  const marks = high.subarray(numbers);

  const grid = new Int16Array(frames * count * 2);
  const jump = new Uint8Array(frames * count);
  const now = new Int16Array(count * 2);
  const total = new Int32Array(GRID * GRID * 3);
  let read = 0;
  let mark = 0;

  for (let n = 0; n < frames; n++) {
    // A breather, so a slow phone is never held up by the whole file at once.
    if (n % 12 === 11) await new Promise((done) => setTimeout(done));
    const sent = sentIn(n);
    const step = whole(n) ? 1 : 2;
    const row = n * count * 2;
    const wide = count * 2;
    total.fill(0);
    let gx = 0;
    let gy = 0;
    for (let k = 0, i = whole(n) ? 0 : n % 2; k < sent; k++, i += step, mark++) {
      const ox = now[2 * i];
      const oy = now[2 * i + 1];
      const t = (Math.floor(oy / CELL) * GRID + Math.floor(ox / CELL)) * 3;
      const seen = total[t + 2];
      if (seen) {
        gx = Math.floor((2 * total[t] + seen) / (2 * seen));
        gy = Math.floor((2 * total[t + 1] + seen) / (2 * seen));
      }
      const zx = low[read + k] | (high[read + k] << 8);
      const zy = low[read + sent + k] | (high[read + sent + k] << 8);
      const dx = gx + ((zx >> 1) ^ -(zx & 1));
      const dy = gy + ((zy >> 1) ^ -(zy & 1));
      const anew = (marks[mark >> 3] >> (mark & 7)) & 1;
      if (!anew) {
        total[t] += dx;
        total[t + 1] += dy;
        total[t + 2]++;
      }
      const x = ox + dx;
      const y = oy + dy;
      now[2 * i] = x;
      now[2 * i + 1] = y;
      grid[row + 2 * i] = unitX(x);
      grid[row + 2 * i + 1] = unitY(y);
      jump[n * count + i] = anew;
      // The frame before did not send this point. It was halfway there, or, if
      // it was then placed anew, halfway along with the points around it.
      if (n > 1 && (i + n) % 2 === 0) {
        grid[row - wide + 2 * i] = unitX(ox + (anew ? gx : dx) / 2);
        grid[row - wide + 2 * i + 1] = unitY(oy + (anew ? gy : dy) / 2);
      }
    }
    read += sent * 2;
  }
  return { fps, frames, points: count, still, grid, jump };
}
