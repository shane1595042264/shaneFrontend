"use client";

export const SPIN_MS = 4500;

// Slice fills, all light enough to carry the near-black label at 4.5:1 or
// better. Adjacent slices never share a colour, including the last and first.
const SLICE_FILLS = ["#60a5fa", "#4ade80", "#facc15", "#f87171", "#c084fc", "#2dd4bf", "#fb923c", "#f472b6"];
const LABEL_FILL = "#0b0d10";
const R = 96;

function sliceFill(i: number, n: number): string {
  // With n = k*8 + 1 the last slice would repeat the first one's colour.
  if (n > 1 && i === n - 1 && (n - 1) % SLICE_FILLS.length === 0) return SLICE_FILLS[3];
  return SLICE_FILLS[i % SLICE_FILLS.length];
}

/** A point on the rim at `deg` clockwise from the top. */
function rim(deg: number, r = R): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [r * Math.sin(rad), -r * Math.cos(rad)];
}

function slicePath(start: number, end: number): string {
  const [x1, y1] = rim(start);
  const [x2, y2] = rim(end);
  const large = end - start > 180 ? 1 : 0;
  return `M0 0 L${x1.toFixed(3)} ${y1.toFixed(3)} A${R} ${R} 0 ${large} 1 ${x2.toFixed(3)} ${y2.toFixed(3)} Z`;
}

function shortLabel(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : s;
}

/**
 * The wheel. Slice i covers [i, i+1) * 360/n degrees clockwise from the top,
 * where the pointer sits; `rotation` turns the whole disc clockwise. The page
 * (app/wheel/page.tsx) picks the winner and the rotation; this only draws.
 * Decorative to assistive tech: the entries list and the live result carry
 * the content.
 */
export function SpinWheel({
  entries,
  rotation,
  spinning,
  winner,
}: {
  entries: string[];
  rotation: number;
  spinning: boolean;
  winner: number | null;
}) {
  const n = entries.length;
  const seg = n > 0 ? 360 / n : 360;
  const fontSize = n <= 8 ? 8 : n <= 16 ? 6.5 : n <= 30 ? 5 : 3.6;
  const maxChars = n <= 8 ? 16 : n <= 16 ? 18 : 22;

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[22rem]" aria-hidden="true">
      {/* Pointer at 12 o'clock, outside the rotating disc. */}
      <svg viewBox="-12 -12 24 24" className="absolute left-1/2 top-0 z-10 h-7 w-7 -translate-x-1/2 -translate-y-1">
        <path d="M-9 -9 L9 -9 L0 10 Z" fill="#f4f5f7" stroke="#07080a" strokeWidth="2" strokeLinejoin="round" />
      </svg>
      <div
        className="h-full w-full"
        style={{
          transform: `rotate(${rotation}deg)`,
          transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.72, 0.1, 1)` : "none",
        }}
      >
        <svg viewBox="-100 -100 200 200" className="h-full w-full">
          <circle r="99" fill="#111318" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
          {n === 0 && <circle r={R} fill="rgba(255,255,255,0.04)" />}
          {n === 1 && <circle r={R} fill={sliceFill(0, 1)} />}
          {n > 1 &&
            entries.map((_, i) => (
              <path
                key={i}
                d={slicePath(i * seg, (i + 1) * seg)}
                fill={sliceFill(i, n)}
                stroke="#07080a"
                strokeWidth="0.6"
                opacity={winner !== null && winner !== i ? 0.45 : 1}
              />
            ))}
          {n > 0 &&
            entries.map((label, i) => {
              const mid = i * seg + seg / 2;
              return (
                <text
                  key={i}
                  transform={`rotate(${mid - 90}) translate(${R - 6} 0)`}
                  textAnchor="end"
                  dominantBaseline="central"
                  fontSize={fontSize}
                  fontWeight={600}
                  fill={LABEL_FILL}
                >
                  {shortLabel(label, maxChars)}
                </text>
              );
            })}
          <circle r="9" fill="#07080a" stroke="rgba(255,255,255,0.3)" strokeWidth="1.2" />
        </svg>
      </div>
    </div>
  );
}
