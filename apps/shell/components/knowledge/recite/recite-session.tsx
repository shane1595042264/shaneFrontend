"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  AnimatePresence,
  PresenceContext,
  motion,
  useAnimationControls,
  useDragControls,
  useReducedMotion,
  type PanInfo,
} from "framer-motion";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { FOCUS_RING } from "@/components/knowledge/focus-ring";
import { MemoryMeter } from "@/components/knowledge/memory-meter";
import { parseDanceReference, referenceToggle } from "@/lib/dance-reference";
import { responsiveTableComponents } from "@/lib/markdown-table";
import { humanizeActionError } from "@/lib/humanize-error";
import { useWakeLock } from "@/lib/use-wake-lock";
import {
  KnowledgeEntryNotFoundError,
  deleteEntry,
  isDanceCard,
  markKnowledgeStale,
  submitRecital,
  unmarkDanced,
  type KnowledgeEntry,
  type ReciteHint,
} from "@/lib/knowledge-api";
import { DanceCard } from "./dance-card";
import {
  DeleteConfirm,
  EASE_OUT_EXPO,
  GONE_MS,
  Kbd,
  buttonClass,
  faceClass,
  primary,
  quiet,
  type OutcomeKind,
  type ReciteOutcome,
} from "./ui";

export type { OutcomeKind, ReciteOutcome } from "./ui";

/** What DanceCard reports with a pass: the place it recorded, and whether this press added it. */
export interface PassMark {
  /** The place's canonical name, as the server stored it. */
  memorizedAt: string;
  /** False when the card was already memorized there: nothing changed, so there is nothing to undo. */
  added: boolean;
}

/** A dance mark that can still be taken back after its card has moved on. */
export interface UndoableMark {
  id: string;
  word: string;
  /** The place's canonical name, as the server stored it. */
  memorizedAt: string;
}

/**
 * What the line above the card in play shows: the last mark and its Undo,
 * that the Undo worked, or that the card turned out deleted.
 */
type Slot =
  | { kind: "mark"; mark: UndoableMark; undoing: boolean; failed: boolean }
  | { kind: "undone"; id: string; word: string }
  | { kind: "deleted"; id: string; word: string };

/** Past this many cards the progress strip is one bar; segments would be hairlines. */
const MAX_SEGMENTS = 40;
/** How long "X was deleted." stays above the card, as a dance card's own "This card was deleted." does. */
const SLOT_GONE_MS = 1400;
/**
 * How long "Undone" stays in the line. A little longer than a deletion's:
 * the dancer may be across the room, glancing back to see the Undo took.
 */
const SLOT_UNDONE_MS = 1600;

interface Custom {
  kind: OutcomeKind;
  reduce: boolean;
}

// Each way a card can leave says what happened to it: a memorized card lifts
// away, a skipped one is flicked aside the way a swipe would send it, a deleted
// one shrinks out. The next card rises out of the stack behind it.
const cardVariants = {
  initial: (c: Custom) => (c.reduce ? { opacity: 0 } : { y: 24, scale: 0.96, opacity: 0 }),
  animate: {
    y: 0,
    x: 0,
    scale: 1,
    rotate: 0,
    opacity: 1,
    transition: { type: "spring", stiffness: 300, damping: 32 },
  },
  exit: (c: Custom) =>
    c.reduce
      ? { opacity: 0, transition: { duration: 0.15 } }
      : c.kind === "memorized"
        ? { y: -56, scale: 0.97, opacity: 0, transition: { duration: 0.38, ease: EASE_OUT_EXPO } }
        : c.kind === "deleted"
          ? { scale: 0.9, opacity: 0, transition: { duration: 0.26, ease: EASE_OUT_EXPO } }
          : { x: -180, rotate: -5, opacity: 0, transition: { duration: 0.32, ease: EASE_OUT_EXPO } },
};

/**
 * SHAN-575: one sitting of recite. A stack of cards walked in the order the
 * deck arrived (the server shuffled it), each resolved as memorized, skipped or
 * deleted. Story-style progress across the top so the length of the sitting is
 * always visible, the way a run of notes or instants is.
 *
 * Dance cards are danced, not typed (owner request): a card in the "dance"
 * category comes up as a DanceCard, any other as a ReciteCard, in the order the
 * server dealt them, so a mixed deck interleaves the two.
 *
 * "Pick one at random" is a walk, not a sitting per pick (owner request: the
 * phone is propped up across the room, so every card must follow the last by
 * itself). The app hands the session the rest of the walk, and `walk` puts
 * the walk's own count ("3 of 7") where the progress strip would be.
 *
 * A marked dance card moves on by itself after two seconds, and its own Undo
 * goes with it. So that the countdown is no time limit on taking a mark back
 * (WCAG 2.2.1), the last mark stays undoable from the line above the card in
 * play until the next card is done, and when the sitting ends on it, from the
 * summary (`onDone`'s `undoable`).
 */
export function ReciteSession({
  location,
  cards,
  onDone,
  onPassChange,
  onChangePlace,
  autoPicked = false,
  walk,
}: {
  location: string;
  cards: KnowledgeEntry[];
  /** The sitting is over. `undoable` is its last dance mark when nothing came after it. */
  onDone: (outcomes: ReciteOutcome[], undoable?: UndoableMark) => void;
  /** A card passed or was danced (true), or a dance mark was undone (false). */
  onPassChange?: (id: string, passed: boolean) => void;
  /** The place chip: back to "Where are you?". Whatever was recorded is already saved. */
  onChangePlace?: () => void;
  /** The app chose the place itself (the filter's place, or this device's last three hours): the chip pulses once. */
  autoPicked?: boolean;
  /**
   * A random walk, picked up partway: `reached` of its cards came up before
   * these, out of `total`. Cards deleted on the way are in neither: a deleted
   * card leaves the walk, so the count shrinks instead of skipping a number.
   */
  walk?: { reached: number; total: number };
}) {
  const reduce = useReducedMotion() ?? false;
  const [index, setIndex] = useState(0);
  const [outcomes, setOutcomes] = useState<ReciteOutcome[]>([]);
  const [lastKind, setLastKind] = useState<OutcomeKind>("skipped");
  // Display only (the logic reads `live`): the card in play has passed or been
  // danced, so Enter and the right arrow now mean Next; and a save, undo or
  // delete is on the wire, so End and the place chip wait for it.
  const [passedId, setPassedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // A card found deleted says so for a moment before it leaves; its keys are
  // dead by then, so the hints under it go too.
  const [goneId, setGoneId] = useState<string | null>(null);
  // The card in play has its delete confirm open, where only Escape does
  // anything (Enter presses the focused Keep), so the hints say only that.
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [announce, setAnnounce] = useState("");
  const card = cards[index];
  const dance = !!card && isDanceCard(card);
  const busy = (!!card && busyId === card.id) || undoing;
  const cardBox = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);

  // The phone is propped up while you dance, so the screen must stay on.
  useWakeLock(dance);

  // The cards hold on to onResolve and onPassChange in timers and key
  // listeners (a dance mark's countdown), so both stay the same functions for
  // the whole sitting and read the sitting through this ref instead of a
  // closure. `pendingPassId` is the card in play once it has passed or been
  // danced and before it is resolved: the place is already saved on it.
  const live = useRef({
    cards,
    index: 0,
    outcomes: [] as ReciteOutcome[],
    pendingPassId: null as string | null,
    /** The card in play's dance mark, from its pass: whether it can be undone once the card has moved on. */
    pendingMark: null as (PassMark & { id: string }) | null,
    /** The newest mark, undoable from the line above the card in play until the next card is done. */
    undoable: null as UndoableMark | null,
    /** That Undo is on the wire. */
    undoing: false,
    /** The last card was done while it was: the summary waits for it, so it counts what the server holds. */
    doneWhenSettled: false,
    finished: false,
    onDone,
    onPassChange,
  });
  useLayoutEffect(() => {
    live.current.cards = cards;
    live.current.onDone = onDone;
    live.current.onPassChange = onPassChange;
  });

  // Keyed on the card so a key press landing on the outgoing card while it
  // animates away cannot resolve the next one too.
  const resolve = useCallback((id: string, kind: OutcomeKind) => {
    const s = live.current;
    const current = s.cards[s.index];
    if (s.finished || !current || id !== current.id) return;
    const next = [...s.outcomes, { id: current.id, word: current.word, status: kind }];
    s.outcomes = next;
    // This card's result takes over the line above the card: its own mark if
    // it moved on memorized with a place it added, else nothing. Only the
    // newest result can be taken back from there.
    const mark = s.pendingMark?.id === id ? s.pendingMark : null;
    s.undoable = kind === "memorized" && mark?.added ? { id, word: current.word, memorizedAt: mark.memorizedAt } : null;
    s.pendingMark = null;
    s.pendingPassId = null;
    // After the last card the summary offers the Undo, so the line stays
    // empty while the sitting fades out rather than flashing a second one.
    const last = s.index + 1 >= s.cards.length;
    setSlot(s.undoable && !last ? { kind: "mark", mark: s.undoable, undoing: false, failed: false } : null);
    setPassedId(null);
    setBusyId(null);
    setLastKind(kind);
    setOutcomes(next);
    if (last) {
      s.finished = true;
      if (s.undoing) s.doneWhenSettled = true;
      else s.onDone(next, s.undoable ?? undefined);
    } else {
      s.index += 1;
      setIndex(s.index);
    }
  }, []);

  const passChange = useCallback((id: string, passed: boolean, mark?: PassMark) => {
    const s = live.current;
    if (s.finished) return;
    if (passed) {
      s.pendingPassId = id;
      s.pendingMark = mark ? { id, memorizedAt: mark.memorizedAt, added: mark.added } : null;
    } else if (s.pendingPassId === id) {
      s.pendingPassId = null;
      s.pendingMark = null;
    }
    setPassedId(s.pendingPassId);
    s.onPassChange?.(id, passed);
  }, []);

  // A pass that lands after End would be saved on the card but missing from
  // the summary, so End waits while the card in play is saving.
  const busyChange = useCallback((id: string, isBusy: boolean) => {
    setBusyId((prev) => (isBusy ? id : prev === id ? null : prev));
  }, []);

  const confirmChange = useCallback((id: string, open: boolean) => {
    setConfirmId((prev) => (open ? id : prev === id ? null : prev));
  }, []);

  // End used to report only the cards that had been moved on from, so a pass
  // or a dance mark followed by End instead of Next vanished from the summary
  // although the place was already on the card (owner request: fixed).
  const end = () => {
    const s = live.current;
    if (s.finished || busy || s.undoing) return;
    s.finished = true;
    const current = s.cards[s.index];
    if (current && s.pendingPassId === current.id) {
      // The card in play counts as memorized, and as the newest result its
      // mark is the one the summary can still take back.
      const mark = s.pendingMark?.id === current.id ? s.pendingMark : null;
      s.onDone(
        [...s.outcomes, { id: current.id, word: current.word, status: "memorized" }],
        mark?.added ? { id: current.id, word: current.word, memorizedAt: mark.memorizedAt } : undefined
      );
    } else {
      // Nothing was done after the last mark, so it is still the one to undo.
      s.onDone(s.outcomes, s.undoable ?? undefined);
    }
  };

  /** A card that came up turned out otherwise: an undone mark is not yet after all, or the card is gone. */
  const rewrite = (id: string, status: OutcomeKind) => {
    const s = live.current;
    s.outcomes = s.outcomes.map((o) => (o.id === id ? { ...o, status } : o));
    setOutcomes(s.outcomes);
  };

  // The keys work on the card, so focus goes there when the Undo it was on
  // goes away, rather than falling to <body>.
  const focusCardInPlay = () => {
    cardBox.current
      ?.querySelector<HTMLElement>("article[tabindex='-1'], textarea:not([disabled])")
      ?.focus({ preventScroll: true });
  };

  const undoLast = async () => {
    const s = live.current;
    const target = s.undoable;
    // Once the sitting is over the summary owns the last mark: an Undo landing
    // here then would take the place off the card behind the summary's back.
    if (!target || s.undoing || s.finished) return;
    s.undoing = true;
    setUndoing(true);
    setSlot({ kind: "mark", mark: target, undoing: true, failed: false });
    // The next card can be done while this is on the wire, and its result
    // takes the line over; this one then only updates the sitting.
    const stillShown = () => s.undoable?.id === target.id;
    const clear = (next: Slot | null) => {
      const refocus = document.activeElement === undoButton.current;
      s.undoable = null;
      setSlot(next);
      if (refocus) focusCardInPlay();
    };
    try {
      await unmarkDanced(target.id, target.memorizedAt);
      rewrite(target.id, "skipped");
      s.onPassChange?.(target.id, false);
      // The line says it took, for a moment, rather than just going blank.
      if (stillShown()) clear({ kind: "undone", id: target.id, word: target.word });
      setAnnounce(`Undone. ${target.word} is no longer memorized at ${target.memorizedAt}.`);
    } catch (e) {
      if (e instanceof KnowledgeEntryNotFoundError) {
        markKnowledgeStale();
        rewrite(target.id, "deleted");
        if (stillShown()) clear({ kind: "deleted", id: target.id, word: target.word });
        setAnnounce(`${target.word} was deleted.`);
      } else if (stillShown()) {
        // The place is still on the card, so the mark stands and Undo stays.
        setSlot({ kind: "mark", mark: target, undoing: false, failed: true });
      }
    } finally {
      s.undoing = false;
      setUndoing(false);
      if (s.doneWhenSettled) {
        s.doneWhenSettled = false;
        s.onDone(s.outcomes, s.undoable ?? undefined);
      }
    }
  };

  // An Undo that took, or found the card deleted, says so for a moment, then
  // the line clears. The next card's result replaces it sooner, if it comes.
  useEffect(() => {
    if (slot?.kind !== "undone" && slot?.kind !== "deleted") return;
    const ms = slot.kind === "undone" ? SLOT_UNDONE_MS : SLOT_GONE_MS;
    const timer = window.setTimeout(() => setSlot((v) => (v === slot ? null : v)), ms);
    return () => window.clearTimeout(timer);
  }, [slot]);

  // A dance card's open reference can be taller than a phone screen, so the
  // next card can arrive with the header scrolled away. Bring it back, but only
  // when it is actually out of view.
  const section = useRef<HTMLElement>(null);
  const shownIndex = useRef(index);
  useEffect(() => {
    if (shownIndex.current === index) return;
    shownIndex.current = index;
    const el = section.current;
    if (!el || el.getBoundingClientRect().top >= 0) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
  }, [index]);

  const left = cards.length - index;

  let counter = `${Math.min(index + 1, cards.length)} / ${cards.length}`;
  if (walk) {
    // Only the cards already moved past: when the last card is deleted the
    // count stays put while the sitting closes, rather than shrinking under it.
    const gone = outcomes.slice(0, index).filter((o) => o.status === "deleted").length;
    counter = `${walk.reached + index - gone + 1} of ${walk.total - gone}`;
  }

  return (
    // From md up the Undo line's slot gives the line 8px of air on each side,
    // 16px more than the line itself; the session sits that much higher (its
    // own padding and 8px of the page's), so the card lands where it did and a
    // short laptop window still shows the reference control above the pinned
    // actions bar. DealingSkeleton in recite-app.tsx keeps the same shape.
    <section ref={section} className="pt-2 md:-mt-2 md:pt-0">
      {/* End, the place, the count. At 375px the place truncates so the row never wraps. */}
      <div className="flex items-center justify-between gap-3 text-sm">
        {/* The padding widens the target and gives the focus ring room; the
            negative margins keep the text where it was. */}
        <button
          type="button"
          onClick={end}
          disabled={busy}
          className={`-mx-2 -my-1 shrink-0 rounded-full px-2 py-1 text-gray-400 transition-colors hover:text-white disabled:cursor-wait disabled:opacity-50 disabled:hover:text-gray-400 ${FOCUS_RING}`}
        >
          &larr; End
        </button>
        <PlaceChip place={location} onChange={onChangePlace} pulse={autoPicked} disabled={busy} />
        <p className="shrink-0 font-mono text-xs tabular-nums text-gray-400" aria-live="polite">
          {counter}
        </p>
      </div>

      {/* A walk's identity is its count; a deck's is the strip. */}
      {!walk && <Progress total={cards.length} outcomes={outcomes} current={index} />}

      <UndoLine slot={slot} reduce={reduce} onUndo={() => void undoLast()} buttonRef={undoButton} />

      {/* The line above stands in the gap between the strip and the card, so
          the card itself has no top margin. */}
      <div ref={cardBox} className="relative mx-auto max-w-xl pb-10 md:pb-6">
        {/* The rest of the deck, peeking out from under the card in play. */}
        {left > 2 && (
          <div
            aria-hidden="true"
            className="absolute inset-x-10 bottom-0 top-10 rounded-[1.25rem] border border-white/[0.04] bg-white/[0.012]"
          />
        )}
        {left > 1 && (
          <div
            aria-hidden="true"
            className="absolute inset-x-5 bottom-5 top-5 rounded-[1.25rem] border border-white/[0.06] bg-gray-950/80 md:bottom-3"
          />
        )}
        <AnimatePresence mode="popLayout" initial={false} custom={{ kind: lastKind, reduce }}>
          {card && (
            <motion.div
              key={card.id}
              custom={{ kind: lastKind, reduce }}
              variants={cardVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="relative z-10"
            >
              {dance ? (
                <DanceCard
                  card={card}
                  location={location}
                  onResolve={resolve}
                  onPassChange={passChange}
                  onBusyChange={busyChange}
                  onConfirmChange={confirmChange}
                  onGone={setGoneId}
                />
              ) : (
                // The first card mounts under AnimatePresence initial={false},
                // which would also swallow the meter's pop on a pass; the card
                // gets its own presence, as DanceCard does inside itself.
                <PresenceContext.Provider value={null}>
                  <ReciteCard
                    card={card}
                    location={location}
                    onResolve={resolve}
                    onPassChange={passChange}
                    onBusyChange={busyChange}
                    onConfirmChange={confirmChange}
                    onGone={setGoneId}
                  />
                </PresenceContext.Provider>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {!(card && goneId === card.id) && (
        <KeyHints
          card={card}
          passed={!!card && passedId === card.id}
          confirming={!!card && confirmId === card.id}
        />
      )}

      <p role="status" className="sr-only">
        {announce}
      </p>
    </section>
  );
}

/**
 * The last dance mark and its Undo, centred above the card in play, from the
 * moment its card moves on until the next card is done; then, for a moment,
 * that the Undo took. It stands in a gap kept for it whether or not it shows
 * (40px on a phone, 36px from md up: 8px clear of the strip or the header row
 * above and of the card below), so nothing moves when it comes or goes. The
 * button's padding reaches past the line, so the target is bigger than the
 * line it sits on.
 */
function UndoLine({
  slot,
  reduce,
  onUndo,
  buttonRef,
}: {
  slot: Slot | null;
  reduce: boolean;
  onUndo: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <div className="relative mx-auto h-10 max-w-xl md:h-9">
      {/* One line at a time: the next mark's fades in once the last one's has gone, so the two never overprint. */}
      <AnimatePresence initial={false} mode="wait">
        {slot && (
          <motion.div
            key={slot.kind === "mark" ? `mark-${slot.mark.id}` : `${slot.kind}-${slot.id}`}
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: reduce ? 0 : 0.25, ease: "easeOut" } }}
            exit={{ opacity: 0, transition: { duration: reduce ? 0 : 0.15, ease: "easeIn" } }}
            className="absolute inset-0 flex items-center justify-center text-[13px] leading-5 text-gray-400"
          >
            {slot.kind === "deleted" ? (
              <p className="flex min-w-0 max-w-full gap-1">
                <span className="min-w-0 truncate text-gray-200">{slot.word}</span>
                <span className="shrink-0">was deleted.</span>
              </p>
            ) : slot.kind === "undone" ? (
              // "here", not the place: the chip right above names it, and a
              // long place name would push the line past a phone's edge.
              <p className="flex min-w-0 max-w-full items-center gap-1.5">
                <span className="shrink-0 font-medium text-white">Undone</span>
                <span aria-hidden="true" className="shrink-0">
                  &middot;
                </span>
                <span className="flex min-w-0 gap-1">
                  <span className="min-w-0 truncate text-gray-200" title={slot.word}>
                    {slot.word}
                  </span>
                  <span className="shrink-0">isn&apos;t memorized here</span>
                </span>
              </p>
            ) : (
              <p className="flex min-w-0 max-w-full items-center gap-1.5">
                {slot.failed ? (
                  <span role="alert" className="min-w-0 truncate text-red-300">
                    Couldn&apos;t undo that. Try again.
                  </span>
                ) : (
                  <>
                    <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-teal-300" />
                    <span className="min-w-0 truncate text-gray-200" title={slot.mark.word}>
                      {slot.mark.word}
                    </span>
                    <span className="shrink-0">memorized</span>
                  </>
                )}
                <span aria-hidden="true" className="shrink-0 text-gray-400">
                  &middot;
                </span>
                {/* aria-disabled, not disabled, while it is on the wire: a
                    disabled button drops the keyboard focus. On a phone its
                    padding fills the line's 40px, a thumb-sized target. */}
                <button
                  ref={buttonRef}
                  type="button"
                  onClick={onUndo}
                  aria-disabled={slot.undoing || undefined}
                  aria-label={`Undo: ${slot.mark.word} memorized at ${slot.mark.memorizedAt}`}
                  className={`-mx-2 -my-2.5 shrink-0 rounded-full px-2 py-2.5 font-medium text-white underline decoration-white/30 underline-offset-[3px] transition-colors hover:decoration-white/80 aria-disabled:cursor-wait aria-disabled:text-gray-400 aria-disabled:no-underline md:-my-1 md:py-1 ${FOCUS_RING}`}
                >
                  {slot.undoing ? "Undoing…" : "Undo"}
                </button>
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * "At Mirra · Change" in the session header, and on classic's What step: the
 * place is always visible and one tap from changing, which is what makes
 * skipping "Where are you?" safe. When the app picked the place itself, a ring
 * goes out from the chip once so the choice is noticed. The ring is its own
 * layer: Tailwind's ring-1 is a box-shadow too, and animating the chip's own
 * would erase it.
 */
export function PlaceChip({
  place,
  onChange,
  pulse,
  disabled = false,
}: {
  place: string;
  onChange?: () => void;
  pulse: boolean;
  disabled?: boolean;
}) {
  const reduce = useReducedMotion() ?? false;
  const chip =
    "group relative inline-flex min-w-0 max-w-full items-center gap-2 rounded-full bg-teal-400/[0.08] py-1 pl-2.5 pr-3 text-sm text-teal-200 ring-1 ring-inset ring-teal-300/20 sm:max-w-[60%]";
  const contents = (
    <>
      {pulse && !reduce && (
        <motion.span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full"
          initial={{ boxShadow: "0 0 0 0 rgba(45, 212, 191, 0.45)" }}
          animate={{ boxShadow: "0 0 0 8px rgba(45, 212, 191, 0)" }}
          transition={{ delay: 0.3, duration: 0.9, ease: "easeOut" }}
        />
      )}
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-teal-300" />
      <span className="truncate">At {place}</span>
    </>
  );
  if (!onChange) return <p className={chip}>{contents}</p>;
  return (
    <button
      type="button"
      onClick={onChange}
      disabled={disabled}
      aria-label={`At ${place}. Change place`}
      className={`${chip} transition-colors hover:bg-teal-400/[0.14] disabled:cursor-wait disabled:opacity-60 ${FOCUS_RING}`}
    >
      {contents}
      <span className="shrink-0 text-teal-200/70 group-hover:text-teal-100">Change</span>
    </button>
  );
}

/**
 * The keys for the card in play (md and up): a dance card's differ from a
 * typed one's, and once a dance is marked Enter and the right arrow mean Next.
 * F says what the card's own toggle says ("reference" or "notes"), and is left
 * out where there is nothing to open in place: a link that can't play here and
 * has no notes is shown as the link itself. While the card's delete confirm
 * is open only Escape does anything, so that is all they say.
 */
function KeyHints({
  card,
  passed,
  confirming,
}: {
  card: KnowledgeEntry | undefined;
  passed: boolean;
  confirming: boolean;
}) {
  const dance = !!card && isDanceCard(card);
  const toggle = useMemo(
    () => (card && dance ? referenceToggle(parseDanceReference(card.word, card.definition)) : null),
    [card, dance]
  );
  if (!card) return null;

  return (
    <div className="mt-2 hidden items-center justify-center gap-6 text-xs text-gray-400 md:flex">
      {confirming ? (
        <span>
          <Kbd>Esc</Kbd> keep
        </span>
      ) : dance && passed ? (
        <>
          <span>
            <Kbd>Enter</Kbd> or <Kbd>&rarr;</Kbd> next
          </span>
          {toggle && (
            <span>
              <Kbd>F</Kbd> {toggle}
            </span>
          )}
        </>
      ) : dance ? (
        <>
          <span>
            <Kbd>Enter</Kbd> nailed it
          </span>
          {toggle && (
            <span>
              <Kbd>F</Kbd> {toggle}
            </span>
          )}
          <span>
            <Kbd>&rarr;</Kbd> not yet
          </span>
        </>
      ) : (
        <>
          <span>
            <Kbd>Ctrl</Kbd> <Kbd>Enter</Kbd> check
          </span>
          <span>
            <Kbd>Esc</Kbd> then <Kbd>F</Kbd> flip
          </span>
          <span>
            <Kbd>&rarr;</Kbd> skip
          </span>
        </>
      )}
    </div>
  );
}

function Progress({
  total,
  outcomes,
  current,
}: {
  total: number;
  outcomes: ReciteOutcome[];
  current: number;
}) {
  const tone = (status: OutcomeKind | "current" | "ahead") =>
    status === "memorized"
      ? "bg-teal-300/90"
      : status === "skipped"
        ? "bg-white/35"
        : status === "deleted"
          ? "bg-white/[0.12]"
          : status === "current"
            ? "bg-white/70"
            : "bg-white/[0.08]";

  if (total > MAX_SEGMENTS) {
    const memorized = outcomes.filter((o) => o.status === "memorized").length;
    const rest = outcomes.length - memorized;
    return (
      <div aria-hidden="true" className="mt-4 flex h-[3px] overflow-hidden rounded-full bg-white/[0.08] md:mt-3">
        <div className="bg-teal-300/90 transition-[width] duration-500" style={{ width: `${(memorized / total) * 100}%` }} />
        <div className="bg-white/35 transition-[width] duration-500" style={{ width: `${(rest / total) * 100}%` }} />
      </div>
    );
  }

  return (
    <div aria-hidden="true" className="mt-4 flex gap-1 md:mt-3">
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          className={`h-[3px] flex-1 rounded-full transition-colors duration-500 ${tone(
            outcomes[i]?.status ?? (i === current ? "current" : "ahead")
          )}`}
        />
      ))}
    </div>
  );
}

/** Brackets, semicolons, pipes or arrows: an example that is code reads better in mono. */
function looksLikeCode(text: string): boolean {
  return /[{}();|]|=>|::|\$ /.test(text);
}

/**
 * One card, two faces. The recite face holds the prompt and the box you type
 * into; the answer face holds the definition. They are the two sides of one
 * 3D card, and whichever side is turned away is `inert`, so you can flip to
 * look at the answer whenever you like but cannot be typing while it is in
 * view. The typed text survives the flip.
 */
function ReciteCard({
  card,
  location,
  onResolve,
  onPassChange,
  onBusyChange,
  onConfirmChange,
  onGone,
}: {
  card: KnowledgeEntry;
  location: string;
  onResolve: (id: string, kind: OutcomeKind) => void;
  onPassChange: (id: string, passed: boolean) => void;
  /** A check or a delete is on the wire, or the card is on its way out (the session holds End until it lands). */
  onBusyChange?: (id: string, busy: boolean) => void;
  /** The inline delete confirm opened or closed (the key hints under the card follow it). */
  onConfirmChange?: (id: string, open: boolean) => void;
  /** A check found the card deleted: its keys are dead while it says so. */
  onGone?: (id: string) => void;
}) {
  const reduce = useReducedMotion() ?? false;
  const [answer, setAnswer] = useState("");
  const [flipped, setFlipped] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [hints, setHints] = useState<ReciteHint[]>([]);
  const [miss, setMiss] = useState<string | null>(null);
  const [passed, setPassed] = useState<{ feedback: string; memorizedAt: string } | null>(null);
  const [offline, setOffline] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Deleted somewhere else since the deck was dealt, as a check found: the
  // card says so for a moment, then leaves as Delete would, like a dance card.
  const [gone, setGone] = useState(false);
  // The seven-places meter, refilled from the card the pass returns so the
  // place just earned shows (and pops) without leaving the sitting.
  const [meter, setMeter] = useState<{ count: number; longTerm: boolean; pop?: number }>(() => ({
    count: card.memorizationLocations?.length ?? 0,
    longTerm: card.longTermMemorized,
  }));
  // The confirm takes the place of the buttons under the focus, so focus
  // follows: to Keep when it opens, back to Delete when it closes.
  const [focusTarget, setFocusTarget] = useState<"keep" | "delete" | null>(null);
  const resolved = useRef(false);
  const mountedAt = useRef(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const flipButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const confirmBox = useRef<HTMLDivElement>(null);
  const shake = useAnimationControls();
  const drag = useDragControls();

  const done = useCallback(
    (kind: OutcomeKind) => {
      if (resolved.current) return;
      resolved.current = true;
      onResolve(card.id, kind);
    },
    [card.id, onResolve]
  );

  // Typing first on a keyboard; on a phone, let the reader see the card before
  // the keyboard takes half the screen.
  useEffect(() => {
    mountedAt.current = performance.now();
    if (window.matchMedia("(pointer: fine)").matches) textarea.current?.focus();
  }, []);

  useEffect(() => {
    onBusyChange?.(card.id, checking || deleting || gone);
  }, [card.id, checking, deleting, gone, onBusyChange]);
  useEffect(() => () => onBusyChange?.(card.id, false), [card.id, onBusyChange]);

  useEffect(() => {
    onConfirmChange?.(card.id, confirmDelete);
  }, [card.id, confirmDelete, onConfirmChange]);
  useEffect(() => () => onConfirmChange?.(card.id, false), [card.id, onConfirmChange]);

  useEffect(() => {
    if (!focusTarget) return;
    setFocusTarget(null);
    const el = focusTarget === "keep" ? confirmBox.current?.querySelector("button") : deleteButton.current;
    el?.focus({ preventScroll: true });
  }, [focusTarget]);

  // Focus follows the face that is showing, because the other one is inert.
  const firstFlip = useRef(true);
  useEffect(() => {
    if (firstFlip.current) {
      firstFlip.current = false;
      return;
    }
    if (flipped) (passed ? nextButton.current : flipButton.current)?.focus();
    else textarea.current?.focus();
  }, [flipped, passed]);

  useEffect(() => {
    if (!gone) return;
    const timer = window.setTimeout(() => done("deleted"), GONE_MS);
    return () => window.clearTimeout(timer);
  }, [done, gone]);

  const check = useCallback(async () => {
    const text = answer.trim();
    if (!text || checking || passed || gone || resolved.current) return;
    setChecking(true);
    setError(null);
    try {
      const result = await submitRecital(card.id, { location, answer: text, attempt: attempts + 1 });
      // Nothing moves the card on while it checks, but a card that has left
      // anyway already has its result in the sitting: a late pass must not
      // report it again.
      if (resolved.current) return;
      setAttempts((n) => n + 1);
      setOffline(result.judge === "similarity");
      if (result.correct) {
        setMiss(null);
        setPassed({ feedback: result.feedback, memorizedAt: result.memorizedAt });
        const count = result.entry.memorizationLocations?.length ?? 0;
        setMeter((m) => ({
          count,
          longTerm: result.entry.longTermMemorized,
          pop: count > m.count ? count - 1 : undefined,
        }));
        onPassChange(card.id, true);
        setFlipped(true);
      } else {
        setMiss(result.feedback);
        const hint = result.hint;
        if (hint) setHints((prev) => (prev.some((h) => h.kind === hint.kind) ? prev : [...prev, hint]));
        if (!reduce) void shake.start({ x: [0, -9, 8, -5, 3, 0], transition: { duration: 0.42 } });
      }
    } catch (e) {
      if (resolved.current) return;
      if (e instanceof KnowledgeEntryNotFoundError) {
        markKnowledgeStale();
        setGone(true);
        onGone?.(card.id);
        return;
      }
      setError(humanizeActionError(e, "Couldn't grade that"));
    } finally {
      setChecking(false);
    }
  }, [answer, attempts, card.id, checking, gone, location, onGone, onPassChange, passed, reduce, shake]);

  const askDelete = () => {
    if (checking || gone) return;
    setError(null);
    setConfirmDelete(true);
    setFocusTarget("keep");
  };

  const keep = () => {
    setConfirmDelete(false);
    setFocusTarget("delete");
  };

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await deleteEntry(card.id);
      markKnowledgeStale();
      done("deleted");
    } catch (e) {
      // Already deleted somewhere else: what was asked for is done.
      if (e instanceof KnowledgeEntryNotFoundError) {
        markKnowledgeStale();
        done("deleted");
        return;
      }
      setError(humanizeActionError(e, "Couldn't delete this card"));
      setDeleting(false);
      setConfirmDelete(false);
      setFocusTarget("delete");
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (resolved.current || gone) return;
      // The confirm takes every key but Escape, which keeps the card, as on a
      // dance card (Enter presses whichever of its buttons has the focus).
      if (confirmDelete) {
        if (e.key === "Escape" && !deleting) {
          e.preventDefault();
          setConfirmDelete(false);
          setFocusTarget("delete");
        }
        return;
      }
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT");
      if (typing) {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void check();
        } else if (e.key === "Escape") {
          t.blur();
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === "ArrowRight") {
        // A grade on the wire decides this card, as a dance card's save does:
        // skipped now, a pass landing after it would be saved on the card
        // while the sitting said not yet.
        if (checking) return;
        e.preventDefault();
        done(passed ? "memorized" : "skipped");
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [check, checking, confirmDelete, deleting, done, gone, passed]);

  // A flick to the left sends the card on, like swiping past a story. Only the
  // top of the card is a handle, so selecting text and typing never drag; and
  // never while a grade or a delete is pending, as with Skip.
  const canDrag = !reduce && !checking && !confirmDelete && !deleting && !gone;
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (checking || confirmDelete || deleting || gone) return;
    if (info.offset.x < -110 || info.velocity.x < -650) done(passed ? "memorized" : "skipped");
  };
  const handle = {
    onPointerDown: (e: React.PointerEvent) => {
      if (canDrag) drag.start(e);
    },
    className: `touch-pan-y select-none ${canDrag ? "cursor-grab active:cursor-grabbing" : ""}`,
  };

  const labels = (card.labels ?? []).slice(0, 2);

  return (
    <motion.div
      drag="x"
      dragListener={false}
      dragControls={drag}
      dragSnapToOrigin
      dragElastic={0.5}
      onDragEnd={onDragEnd}
      animate={shake}
      className="[perspective:1800px]"
    >
      <motion.div
        className="grid grid-cols-1 [transform-style:preserve-3d]"
        initial={false}
        animate={{ rotateY: flipped ? 180 : 0 }}
        transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 210, damping: 26 }}
      >
        {/* ---------- recite face ---------- */}
        <div
          inert={flipped}
          aria-hidden={flipped}
          className={`${faceClass} border-white/[0.09] bg-[linear-gradient(180deg,rgb(255_255_255/0.035),transparent_45%)]`}
        >
          <div {...handle}>
            <div className="flex items-center gap-3 text-xs text-gray-400">
              <span className="shrink-0 font-medium capitalize text-gray-300">{card.category}</span>
              {labels.map((l) => (
                <span key={l} className="min-w-0 truncate">
                  #{l}
                </span>
              ))}
              <span className="ml-auto">
                <MemoryMeter count={meter.count} longTerm={meter.longTerm} popIndex={meter.pop} />
              </span>
            </div>
            <h3
              id={`recite-prompt-${card.id}`}
              className="mt-6 break-words text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-white md:text-[40px]"
            >
              {card.word}
            </h3>
            {card.pronunciation && <p className="mt-2 font-mono text-sm text-gray-400">{card.pronunciation}</p>}
          </div>

          <label htmlFor={`recite-answer-${card.id}`} className="sr-only">
            Recite {card.word} from memory
          </label>
          <textarea
            ref={textarea}
            id={`recite-answer-${card.id}`}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => {
              // An Enter held down on the screen before (a summary's focused
              // primary button) would otherwise type blank lines into a fresh card.
              if (
                e.key === "Enter" &&
                !e.metaKey &&
                !e.ctrlKey &&
                (e.repeat || performance.now() - mountedAt.current < 350)
              ) {
                e.preventDefault();
              }
            }}
            maxLength={5000}
            rows={3}
            placeholder="Type it from memory"
            disabled={!!passed}
            readOnly={gone}
            className="mt-8 block max-h-[40vh] min-h-[5.5rem] w-full resize-none border-b border-white/10 bg-transparent pb-3 text-lg leading-relaxed text-white outline-none transition-colors [field-sizing:content] placeholder:text-gray-400 focus:border-white/30"
          />

          <AnimatePresence initial={false}>
            {hints.map((h) => (
              <motion.div
                key={h.kind}
                initial={reduce ? false : { y: 8, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
                className="mt-3 rounded-xl bg-amber-300/[0.06] px-4 py-3 ring-1 ring-inset ring-amber-200/15"
              >
                <p className="text-xs font-medium text-amber-200/90">{h.label}</p>
                <p
                  className={`mt-1 break-words text-[15px] leading-relaxed text-gray-100 ${
                    h.kind === "shape" || (h.kind === "example" && looksLikeCode(h.text))
                      ? "font-mono text-sm tracking-wide"
                      : ""
                  }`}
                >
                  {h.text}
                </p>
              </motion.div>
            ))}
          </AnimatePresence>

          <div aria-live="polite" className="min-h-6 pb-4 pt-4 text-sm leading-relaxed">
            {gone ? (
              <p className="text-gray-300">This card was deleted.</p>
            ) : (
              <>
                {miss && <p className="text-amber-100/90">{miss}</p>}
                {error && <p className="text-red-300">{error}</p>}
                {offline && !error && (
                  <p className="mt-1 font-mono text-[11px] text-gray-400">AI grader unavailable, graded by similarity.</p>
                )}
              </>
            )}
          </div>

          {confirmDelete ? (
            <div ref={confirmBox} className="mt-auto">
              <DeleteConfirm word={card.word} onKeep={keep} onDelete={remove} deleting={deleting} />
            </div>
          ) : (
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
              <button type="button" onClick={() => setFlipped(true)} disabled={gone} className={quiet}>
                Show answer
              </button>
              {/* Not while a grade is on its way: it decides the card, as a dance card's save does. */}
              <button type="button" onClick={() => done("skipped")} disabled={checking || gone} className={quiet}>
                Skip
              </button>
              <button
                ref={deleteButton}
                type="button"
                onClick={askDelete}
                disabled={checking || gone}
                className={`${buttonClass} text-gray-400 hover:bg-red-500/10 hover:text-red-300`}
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => void check()}
                disabled={!answer.trim() || checking || gone}
                className={`${primary} ml-auto`}
              >
                {checking ? "Checking…" : "Check"}
              </button>
            </div>
          )}
        </div>

        {/* ---------- answer face ---------- */}
        <div
          inert={!flipped}
          aria-hidden={!flipped}
          className={`${faceClass} [transform:rotateY(180deg)] ${
            passed
              ? "border-teal-300/25 bg-[linear-gradient(180deg,rgb(45_212_191/0.07),transparent_50%)]"
              : "border-white/[0.09] bg-[linear-gradient(180deg,rgb(255_255_255/0.035),transparent_45%)]"
          }`}
        >
          {/* A pass flips to this face, so the meter is here too: this is where its new tick is seen to pop. */}
          <div {...handle} className={`${handle.className} flex items-center gap-3`}>
            {passed ? (
              <span className="inline-flex items-center gap-2 rounded-full bg-teal-400/10 px-3 py-1 text-xs font-medium text-teal-200 ring-1 ring-inset ring-teal-300/25">
                Memorized at {passed.memorizedAt}
              </span>
            ) : (
              <span className="shrink-0 text-xs text-gray-400">Answer</span>
            )}
            <span className="ml-auto flex min-w-0 items-center gap-3">
              {/* Beside the chip on a phone there is no room for the word, and it is on the other face. */}
              <span className={`min-w-0 truncate text-xs text-gray-400 ${passed ? "hidden sm:block" : ""}`}>
                {card.word}
              </span>
              <MemoryMeter count={meter.count} longTerm={meter.longTerm} popIndex={meter.pop} />
            </span>
          </div>

          <div className="prose prose-invert mt-6 max-w-none break-words text-[17px] leading-relaxed prose-p:my-3 prose-a:text-blue-300 prose-code:text-[0.9em]">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={responsiveTableComponents}>
              {card.definition ?? ""}
            </ReactMarkdown>
          </div>
          {card.exampleSentence && (
            <p
              className={`mt-5 break-words rounded-xl bg-white/[0.04] px-4 py-3 leading-relaxed text-gray-300 ${
                looksLikeCode(card.exampleSentence) ? "font-mono text-sm" : "text-[15px] italic"
              }`}
            >
              {card.exampleSentence}
            </p>
          )}

          {passed && (
            <div className="mt-6 border-t border-white/[0.07] pt-4">
              <p className="text-xs text-gray-400">You wrote</p>
              <p className="mt-1 break-words text-[15px] italic leading-relaxed text-gray-300">{answer.trim()}</p>
              <p className="mt-3 text-sm text-teal-100/90">{passed.feedback}</p>
            </div>
          )}

          <div className="mt-auto flex flex-wrap items-center gap-2 pt-6">
            {passed ? (
              <button ref={nextButton} type="button" onClick={() => done("memorized")} className={`${primary} ml-auto`}>
                Next
              </button>
            ) : (
              <button ref={flipButton} type="button" onClick={() => setFlipped(false)} className={`${primary} ml-auto`}>
                Back to reciting
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
