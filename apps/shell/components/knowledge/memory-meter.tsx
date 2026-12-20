"use client";

import { motion, useReducedMotion } from "framer-motion";
import { LONG_TERM_THRESHOLD } from "@/lib/knowledge-api";

/**
 * Seven ticks, one per place the card has been memorized at (SHAN-339): the
 * whole long-term rule drawn at a glance, where the old "📍 3/7" needed reading.
 * Shared by the grid cards and the recite cards.
 *
 * `popIndex` is the tick a pass or dance mark just filled: it pops once so
 * the new place is felt, not just counted. Reduced motion skips the pop.
 */
export function MemoryMeter({
  count,
  longTerm,
  popIndex,
}: {
  count: number;
  longTerm: boolean;
  popIndex?: number;
}) {
  const reduce = useReducedMotion() ?? false;
  const filled = Math.min(count, LONG_TERM_THRESHOLD);
  const label = longTerm
    ? `Long-term memorized: practiced at ${count} places`
    : `Memorized at ${count} of ${LONG_TERM_THRESHOLD} places needed for long-term`;
  return (
    <span className="flex shrink-0 items-center gap-2" title={label}>
      <span className="sr-only">{label}</span>
      {longTerm && (
        <span aria-hidden="true" className="text-[11px] font-medium text-teal-300">
          Long-term
        </span>
      )}
      <span aria-hidden="true" className="flex gap-[3px]">
        {Array.from({ length: LONG_TERM_THRESHOLD }).map((_, i) => {
          const tone = i < filled ? "bg-teal-300/90" : "bg-white/[0.1]";
          if (i === popIndex && i < filled && !reduce) {
            return (
              <motion.span
                key={`pop-${i}`}
                initial={{ scale: 0.4 }}
                animate={{ scale: [0.4, 1.25, 1] }}
                transition={{ duration: 0.45, ease: "easeOut" }}
                className={`h-1 w-2 rounded-full ${tone}`}
              />
            );
          }
          return <span key={i} className={`h-1 w-2 rounded-full ${tone}`} />;
        })}
      </span>
    </span>
  );
}
