/**
 * Draws the figure behind the periodic table: Shane dancing, as dots.
 *
 * The look comes from an art piece, "White Figure / Code View" (HTK-1/64) by
 * terneinchernaja: https://www.instagram.com/reel/DhksokquSJ3/
 * Only the idea and the feel. No code, no frame and no number was copied.
 *
 * Every dot is a point that tools/dance-tracker followed on his body in a
 * video. `PLACE.body` leaves the dots where they were tracked; the other three
 * move them for an effect, and nothing else here moves them.
 */
import type { DanceTrack } from "./dance-track";

type Mode = "body" | "threads" | "orb" | "rain";

/** How the track's picture falls on the canvas. All but `scale` in canvas pixels. */
export interface Stage {
  width: number;
  height: number;
  /** Canvas pixels in one unit of the track. */
  scale: number;
  /** Where the top of the track's picture falls. */
  top: number;
  /** How far from its top and bottom edge the canvas fades out. */
  fade: number;
}

/** When, in seconds of the loop, the dots set off for something else. */
const PLAN: { at: number; take: number; to: Mode }[] = [
  { at: 0, take: 0.9, to: "body" },
  { at: 18, take: 1.1, to: "threads" },
  { at: 19.6, take: 0.8, to: "orb" },
  { at: 21.5, take: 0.7, to: "rain" },
  { at: 22.6, take: 1.1, to: "body" },
  { at: 30.2, take: 0.6, to: "rain" },
];

/** Three numbers from 0 to 1 for every dot, always the same for the same dot. */
let own: Float32Array = new Float32Array(0);
function ownNumbers(points: number): Float32Array {
  const all = new Float32Array(points * 3);
  for (let i = 0; i < points; i++) {
    for (let k = 0; k < 3; k++) {
      const v = Math.sin(i * 12.9898 + (k + 1) * 78.233) * 43758.5453;
      all[3 * i + k] = v - Math.floor(v);
    }
  }
  return all;
}

/** The dot being placed: two numbers of its own, where it goes, how bright. */
const dot = { a: 0, b: 0, x: 0, y: 0, light: 1 };

/**
 * x and y are where the dot was tracked. `half` is half the width of the canvas,
 * in units, and `length` the loop's own, in seconds.
 */
type Place = (x: number, y: number, time: number, half: number, length: number) => void;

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
  rain(x, y, time, half, length) {
    // A whole number of falls in one loop, so the rain runs on over its end.
    const falls = Math.round((0.7 + dot.a * 0.5) * length);
    const fall = dot.b + (time / length) * falls;
    dot.x = (dot.a * 2 - 1) * half;
    dot.y = (fall % 1) * 1120 - 60;
    dot.light = 0.8;
  },
};

/**
 * Works out every dot for one moment of the loop: x and y in canvas pixels and
 * a light from 0 to 1, three numbers a dot, written into `out`. `time` is in
 * seconds.
 */
export function placeDots(out: Float32Array, track: DanceTrack, time: number, stage: Stage) {
  const { grid, jump, points, frames, fps } = track;
  const { width, height, scale, top, fade } = stage;
  const half = width / 2 / scale;
  const length = frames / fps;
  if (own.length !== points * 3) own = ownNumbers(points);
  const at = Math.min(frames - 1, time * fps);
  const n = Math.floor(at);
  const part = at - n;
  const next = Math.min(frames - 1, n + 1);
  const a = n * points * 2;
  const b = next * points * 2;

  let k = PLAN.length - 1;
  while (k > 0 && PLAN[k].at > time) k--;
  const to = PLACE[PLAN[k].to];
  const from = PLACE[PLAN[(k + PLAN.length - 1) % PLAN.length].to];
  const far = Math.min(1, (time - PLAN[k].at) / PLAN[k].take);

  for (let i = 0; i < points; i++) {
    let x = grid[a + 2 * i];
    let y = grid[a + 2 * i + 1];
    // A dot the tracker placed anew goes out here and comes up there.
    const jumps = next > n && jump[next * points + i] === 1;
    if (!jumps) {
      x += (grid[b + 2 * i] - x) * part;
      y += (grid[b + 2 * i + 1] - y) * part;
    }
    dot.a = own[3 * i];
    dot.b = own[3 * i + 1];
    to(x, y, time, half, length);
    if (far < 1) {
      // Dots do not all leave at once.
      const late = own[3 * i + 2] * 0.45;
      const p = Math.min(1, Math.max(0, (far - late) / 0.55));
      const ease = p * p * (3 - 2 * p);
      const tx = dot.x;
      const ty = dot.y;
      const light = dot.light;
      from(x, y, time, half, length);
      dot.x += (tx - dot.x) * ease;
      dot.y += (ty - dot.y) * ease;
      dot.light += (light - dot.light) * ease;
    }
    const py = top + dot.y * scale;
    const edge = Math.max(0, Math.min(1, py / fade, (height - py) / fade));
    out[3 * i] = width / 2 + dot.x * scale;
    out[3 * i + 1] = py;
    out[3 * i + 2] = dot.light * edge * (jumps ? 1 - part : 1);
  }
}

const VERTEX = `
attribute vec3 placed;
uniform vec2 canvas;
uniform mediump float size;
varying float light;
void main() {
  gl_Position = vec4(placed.x / canvas.x * 2.0 - 1.0, 1.0 - placed.y / canvas.y * 2.0, 0.0, 1.0);
  gl_PointSize = size + 2.0;
  light = placed.z;
}`;

/** A white disc with a soft edge one pixel wide. */
const FRAGMENT = `
precision mediump float;
uniform mediump float size;
varying float light;
void main() {
  float away = length(gl_PointCoord - 0.5) * (size + 2.0);
  gl_FragColor = vec4(light * clamp(size / 2.0 + 0.5 - away, 0.0, 1.0));
}`;

/**
 * Something that draws placed dots on the canvas, `size` canvas pixels wide, or
 * null where the browser has no WebGL. Three thousand dots many times a second
 * cost a 2D canvas about four times the processor time.
 */
export function makePainter(canvas: HTMLCanvasElement): ((dots: Float32Array, size: number) => void) | null {
  const gl = canvas.getContext("webgl", { antialias: false, depth: false, powerPreference: "low-power" });
  const program = gl?.createProgram();
  if (!gl || !program) return null;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  const at = gl.getAttribLocation(program, "placed");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 0, 0);
  // Dots that overlap add up, to white and no further.
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  const canvasAt = gl.getUniformLocation(program, "canvas");
  const sizeAt = gl.getUniformLocation(program, "size");

  return (dots, size) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(canvasAt, canvas.width, canvas.height);
    gl.uniform1f(sizeAt, size);
    gl.bufferData(gl.ARRAY_BUFFER, dots, gl.DYNAMIC_DRAW);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.POINTS, 0, dots.length / 3);
  };
}
