"use client";

import { useId, type MouseEvent, type ReactNode } from "react";
import { FOCUS_RING, FOCUS_RING_OFFSET } from "@/components/knowledge/focus-ring";

/**
 * The pieces every recite card shares (the typed ReciteCard and the
 * DanceCard), kept apart from recite-session.tsx so a card can import them
 * without importing the session that renders it.
 */

/** How a card left the sitting. */
export type OutcomeKind = "memorized" | "skipped" | "deleted";

export interface ReciteOutcome {
  id: string;
  word: string;
  status: OutcomeKind;
}

export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

/** How long "This card was deleted." stays up before a card deleted elsewhere leaves. */
export const GONE_MS = 1400;

export const faceClass =
  "relative flex min-w-0 flex-col rounded-[1.25rem] border bg-gray-950 p-6 [overflow-wrap:anywhere] shadow-[0_40px_90px_-40px_rgb(0_0_0/0.9)] [backface-visibility:hidden] [grid-area:1/1] md:p-8";

export const buttonClass = `inline-flex h-10 items-center justify-center rounded-full px-4 text-sm transition-[background-color,color,transform] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;
export const quiet = `${buttonClass} text-gray-300 ring-1 ring-inset ring-white/10 hover:bg-white/[0.06] hover:text-white`;
export const primary = `${buttonClass} ${FOCUS_RING_OFFSET} bg-white px-5 font-medium text-black hover:bg-gray-200 disabled:bg-white/10 disabled:text-gray-400`;

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[11px] text-gray-300">
      {children}
    </kbd>
  );
}

/**
 * The two-step delete: a card is only gone after "Delete" is pressed here.
 * Its name is always "Delete <word> for good?", so a screen reader landing on
 * Keep hears what is being decided. `prompt` swaps only the words on screen,
 * for a card whose title is already in view right above.
 */
export function DeleteConfirm({
  word,
  onKeep,
  onDelete,
  deleting,
  className = "",
  prompt,
}: {
  word: string;
  /** The click is passed on, so a card can tell a pointer press (detail > 0) from a key. */
  onKeep: (e: MouseEvent<HTMLButtonElement>) => void;
  onDelete: () => void;
  deleting: boolean;
  className?: string;
  prompt?: string;
}) {
  const promptId = useId();
  const question = `Delete ${word} for good?`;
  return (
    <div
      role="group"
      aria-labelledby={promptId}
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-500/[0.07] px-4 py-3 ring-1 ring-inset ring-red-400/20 ${className}`}
    >
      <p id={promptId} className="text-sm text-red-100">
        {prompt ? (
          <>
            <span aria-hidden="true">{prompt}</span>
            <span className="sr-only">{question}</span>
          </>
        ) : (
          question
        )}
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={onKeep} disabled={deleting} className={quiet}>
          Keep
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={deleting}
          className={`${buttonClass} bg-red-500/90 font-medium text-white hover:bg-red-500`}
        >
          {deleting ? "Deleting…" : "Delete"}
        </button>
      </div>
    </div>
  );
}
