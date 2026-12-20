"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AnimatePresence,
  PresenceContext,
  animate,
  motion,
  useDragControls,
  useMotionValue,
  useReducedMotion,
  type PanInfo,
} from "framer-motion";
import { PLATFORM_LABEL, PlatformBadge } from "@/components/humor/clip-card";
import { FOCUS_RING } from "@/components/knowledge/focus-ring";
import { MemoryMeter } from "@/components/knowledge/memory-meter";
import type { HumorPlatform } from "@/lib/api/humor";
import { parseDanceReference, referenceToggle, youtubeEmbedSrc } from "@/lib/dance-reference";
import { humanizeActionError } from "@/lib/humanize-error";
import {
  KnowledgeEntryNotFoundError,
  deleteEntry,
  isMemorizedAt,
  markDanced,
  markKnowledgeStale,
  unmarkDanced,
  type KnowledgeEntry,
} from "@/lib/knowledge-api";
import { DeleteConfirm, EASE_OUT_EXPO, GONE_MS, faceClass, primary, quiet, type OutcomeKind } from "./ui";

/** A hyphen or a dash, after which a line may break. */
const DASH = /[-\u2010\u2013\u2014]/;

/**
 * The title, with each hyphenated word in a span for holdHyphenatedWords.
 * Split at ordinary spaces only, so a no-break space still joins its words.
 */
function titleWords(title: string): ReactNode {
  if (!DASH.test(title)) return title;
  return title.split(/([ \t\n]+)/).map((part, i) =>
    DASH.test(part) ? (
      <span key={i} data-hyphenated="">
        {part}
      </span>
    ) : (
      part
    )
  );
}

/**
 * Balanced wrapping would break a move's name at its hyphen ("Which-A-" /
 * "Way (locking)"). Each hyphenated word that fits on a line is kept on one
 * (nowrap); a word wider than the line wraps at its hyphens as before, and
 * the words around it still share its lines. Measured in layout pixels, so a
 * card's entrance transform doesn't skew it.
 */
function holdHyphenatedWords(title: HTMLElement) {
  const words = Array.from(title.querySelectorAll<HTMLElement>("[data-hyphenated]"));
  if (words.length === 0) return;
  for (const word of words) word.style.whiteSpace = "nowrap";
  const room = title.clientWidth;
  const wide = words.filter((word) => word.offsetWidth > room);
  for (const word of wide) word.style.whiteSpace = "";
}

/** How long a mark waits, with Undo showing, before the card moves on by itself. */
const COUNTDOWN_MS = 2000;
/** A key this soon after a card arrives was meant for the card before it. */
const KEY_GUARD_MS = 350;
/**
 * Past this many characters a title steps down a size, so the reference and
 * the actions stay on screen: on a laptop, and on a phone, where the actions
 * bar is pinned to the bottom edge. Past VERY_LONG_TITLE it steps down once
 * more on a phone, where a pasted video title would otherwise run five lines.
 */
const LONG_TITLE = 28;
const VERY_LONG_TITLE = 56;
/** Room kept between an opened reference and the screen's top edge or the actions bar. */
const REVEAL_GAP = 16;

const COUNT_IN = ["5", "6", "7", "8"];
// The count-in, in seconds, at a dance tempo: 120 bpm, half a second a beat.
// The "5" waits until the card has risen into place, so it isn't lost in the
// card's own fade-in. The counts fade out over the end of the "8", and
// "Dance it." rises on the "1" that follows, so the instruction lands on the
// downbeat and the whole arrival is over in about two and a half seconds
// (2.55). Nothing waits for it: every button and key works from the first frame.
const COUNT_START = 0.25;
const BEAT = 0.5;
const COUNT_FADE = 0.2;
const CUE_AT = COUNT_START + COUNT_IN.length * BEAT;
const CUE_RISE = 0.3;
/** A count before its beat and after it. On its beat it is full white, and glows. */
const COUNT_DIM = 0.18;
const COUNT_PLAYED = 0.3;
/** Each count lights at once, holds for most of its beat, then dims as the next one comes. */
const COUNT_TIMES = [0, 0.1, 0.75, 1];
const GLOW_OFF = "0px 0px 24px rgba(94, 234, 212, 0)";
const GLOW_ON = "0px 0px 24px rgba(94, 234, 212, 0.55)";

const RESTING = "border-white/[0.09] bg-[linear-gradient(180deg,rgb(255_255_255/0.035),transparent_45%)]";
const MARKED = "border-teal-300/25 bg-[linear-gradient(180deg,rgb(45_212_191/0.07),transparent_50%)]";
/** Thumb-sized on a phone propped against a wall; the usual size from md up. */
const TALL = "h-12 md:h-10";
/** The reference control, whether it opens the reference or is the link itself. */
const PILL = `inline-flex h-9 items-center gap-2 rounded-full px-3 text-[13px] text-gray-300 ring-1 ring-inset ring-white/10 transition-colors hover:bg-white/[0.06] hover:text-white ${FOCUS_RING}`;

interface Mark {
  /** The place's canonical name, as the server stored it. */
  memorizedAt: string;
  /** False when the card was already memorized there: nothing changed, so there is nothing to undo. */
  added: boolean;
}

type Status =
  | { kind: "ready" }
  | { kind: "saving" }
  /**
   * `stopped`: the card waits for Next instead of moving on by itself,
   * because an Undo failed or the reference was opened after the mark.
   */
  | { kind: "marked"; mark: Mark; undoing: boolean; stopped: boolean }
  /** Deleted somewhere else since the deck was dealt: it says so, then leaves the way Delete does. */
  | { kind: "gone" };

type FocusTarget = "card" | "nail" | "next" | "undo" | "keep" | "delete" | "toggle";

function isEditable(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}

/** The card no longer exists: it was deleted somewhere else since the deck was dealt. */
function isGone(e: unknown): boolean {
  return e instanceof KnowledgeEntryNotFoundError;
}

/**
 * How much of the screen's top the site header covers: its height while it
 * shows over the page, else 0. lib/use-site-header.ts writes it in rem, which
 * parseFloat alone would read as 4 pixels.
 */
function headerCover(): number {
  const root = document.documentElement;
  const value = getComputedStyle(root).getPropertyValue("--site-header-offset").trim();
  const n = parseFloat(value) || 0;
  return value.endsWith("rem") ? n * (parseFloat(getComputedStyle(root).fontSize) || 16) : n;
}

/**
 * Pressed with a mouse rather than a key: a click from the keyboard carries
 * detail 0. Only with a fine pointer, where a keyboard is at hand, the same
 * rule as the card taking focus when it arrives.
 */
function pressedWithPointer(e: { detail: number }): boolean {
  return e.detail > 0 && window.matchMedia("(pointer: fine)").matches;
}

/** What a mark's announcement says first. */
function markedWords(mark: Mark): string {
  return `${mark.added ? "Memorized" : "Already memorized"} at ${mark.memorizedAt}.`;
}

/**
 * A dance card in a recite sitting (owner request). Nobody can type a
 * choreography from memory, so there is no box to type into: the move's name,
 * big enough to read from across the room, "Dance it.", and the reference
 * (most cards are a YouTube Short or an Instagram reel) folded away, because
 * the point is to dance it before looking.
 *
 * "Nailed it" records this place on the card (POST /dance), then waits two
 * seconds with Undo before moving on, so one tap per card is enough and a
 * mis-tap is recoverable. The wait pauses only while Undo is hovered or
 * focused: a desktop pointer rests on the card, so pausing on the card would
 * keep the timer from ever running. Opening the reference after the mark ends
 * the wait for good: you are checking yourself against the video, so the card
 * stays until Next. "Not yet" moves on and writes nothing.
 *
 * Same contract as the typed ReciteCard: `onResolve` once, guarded by the
 * resolved ref, and `onPassChange` so End counts a mark that was never
 * followed by Next. The app renews this device's place from that call too, so
 * the card never touches recite-place itself. A mark comes with the call, so
 * the session can keep it undoable after the card has moved on: two seconds
 * is too short a time limit on Undo for anyone listening to the card.
 */
export function DanceCard({
  card,
  location,
  onResolve,
  onPassChange,
  onBusyChange,
  onGone,
  onConfirmChange,
}: {
  card: KnowledgeEntry;
  location: string;
  onResolve: (id: string, kind: OutcomeKind) => void;
  /** `mark` comes with every pass: the place recorded, and whether this press added it. */
  onPassChange: (id: string, passed: boolean, mark?: Mark) => void;
  /** A mark, undo or delete is on the wire (the session holds End until it lands). */
  onBusyChange?: (id: string, busy: boolean) => void;
  /** The card turned out to be deleted: no key does anything while it says so. */
  onGone?: (id: string) => void;
  /** The inline delete confirm opened or closed: only Esc does anything while it is open. */
  onConfirmChange?: (id: string, open: boolean) => void;
}) {
  const reduce = useReducedMotion() ?? false;
  const reference = useMemo(() => parseDanceReference(card.word, card.definition), [card.word, card.definition]);
  const video = reference.youtube;
  // What the reference control opens in place. null with a link means the
  // link can't play here and has nothing to read beside it, so the control is
  // the link itself and F has nothing to open.
  const toggle = referenceToggle(reference);

  const [entry, setEntry] = useState(card);
  const [status, setStatus] = useState<Status>({ kind: "ready" });
  const [markId, setMarkId] = useState(0);
  const [popIndex, setPopIndex] = useState<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  // A 16:9 player runs edge to edge on a phone. It goes wide as it opens and
  // only narrows once the player has faded out, so the video never jumps
  // narrower on its way out.
  const [wide, setWide] = useState(false);
  const [countIn, setCountIn] = useState(true);
  const [held, setHeld] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [stageHeight, setStageHeight] = useState<number | undefined>(undefined);

  const resolved = useRef(false);
  /** A save, undo or delete is on the wire: a second press must not send another. */
  const busy = useRef(false);
  const mountedAt = useRef(0);
  const rootRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stageContent = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const nailRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const revealOnSettle = useRef(false);
  /** The reference was opened while Nailed it was saving: the mark lands without a countdown. */
  const stopOnLand = useRef(false);
  /** The delete confirm was opened with a pointer, so Esc hands focus back to the card, not to Delete. */
  const confirmByPointer = useRef(false);
  /** What the session was last told about the confirm. */
  const confirmShown = useRef(false);
  const holding = useRef({ hover: false, focus: false });
  const timeLeft = useRef(COUNTDOWN_MS);
  const statusRef = useRef(status);
  const openRef = useRef(open);
  const scaleX = useMotionValue(1);
  const drag = useDragControls();

  const done = useCallback(
    (kind: OutcomeKind) => {
      if (resolved.current) return;
      resolved.current = true;
      onResolve(card.id, kind);
    },
    [card.id, onResolve]
  );
  // The timers and the presence callback read these, so they are current from the commit on.
  const doneRef = useRef(done);
  useLayoutEffect(() => {
    doneRef.current = done;
    statusRef.current = status;
    openRef.current = open;
  });

  // Keys work at once on a keyboard. On a phone nothing is focused, so no
  // focus ring lands on the card.
  useEffect(() => {
    mountedAt.current = performance.now();
    if (window.matchMedia("(pointer: fine)").matches) rootRef.current?.focus({ preventScroll: true });
  }, []);

  // Buttons swap under the focus (Nailed it becomes Next, Delete opens the
  // confirm), so focus follows the swap instead of falling to <body>; after a
  // pointer press it goes back to the card itself. Never pulled back from
  // somewhere outside the card the person moved it to.
  useEffect(() => {
    if (!focusTarget) return;
    setFocusTarget(null);
    const root = rootRef.current;
    const active = document.activeElement;
    if (!root || (active && active !== document.body && !root.contains(active))) return;
    const el: HTMLElement | null | undefined =
      focusTarget === "keep"
        ? actionsRef.current?.querySelector("button")
        : { card: rootRef, nail: nailRef, next: nextRef, undo: undoRef, delete: deleteRef, toggle: toggleRef }[
            focusTarget
          ].current;
    el?.focus({ preventScroll: true });
  }, [focusTarget]);

  // The session hides the card's key hints while the delete confirm is open,
  // since only Esc does anything then. Told only when it changes, and told it
  // closed if the card goes while it is open.
  useEffect(() => {
    if (confirmShown.current === confirmDelete) return;
    confirmShown.current = confirmDelete;
    onConfirmChange?.(card.id, confirmDelete);
  }, [card.id, confirmDelete, onConfirmChange]);
  useEffect(
    () => () => {
      if (!confirmShown.current) return;
      confirmShown.current = false;
      onConfirmChange?.(card.id, false);
    },
    [card.id, onConfirmChange]
  );

  // ---- The countdown after a mark --------------------------------------
  //
  // One timer decides when the card moves on; the bar only draws it, so the
  // card still advances under reduced motion, where a caption stands in for
  // the bar.
  const counting = status.kind === "marked" && !status.undoing && !status.stopped;

  useEffect(() => {
    if (!counting || held) return;
    const ms = timeLeft.current;
    const startedAt = performance.now();
    const timer = window.setTimeout(() => {
      const s = statusRef.current;
      if (s.kind === "marked" && !s.undoing && !s.stopped) doneRef.current("memorized");
    }, ms);
    const bar = reduce ? null : animate(scaleX, 0, { duration: ms / 1000, ease: "linear" });
    // Paused (Undo hovered or focused) or stopped: keep what was left, so a
    // resume runs out the remaining time rather than starting over.
    return () => {
      window.clearTimeout(timer);
      bar?.stop();
      timeLeft.current = Math.max(0, ms - (performance.now() - startedAt));
    };
  }, [counting, held, markId, reduce, scaleX]);

  const hold = (part: "hover" | "focus", on: boolean) => {
    holding.current[part] = on;
    setHeld(holding.current.hover || holding.current.focus);
  };
  const releaseHolds = () => {
    holding.current = { hover: false, focus: false };
    setHeld(false);
  };

  // A card deleted elsewhere shows why it is going for a moment, then goes.
  useEffect(() => {
    if (status.kind !== "gone") return;
    const timer = window.setTimeout(() => doneRef.current("deleted"), GONE_MS);
    return () => window.clearTimeout(timer);
  }, [status.kind]);

  // ---- The actions bar ----------------------------------------------------
  //
  // The bar is sticky at every size, which only shows once the card is taller
  // than the screen: a long title on a laptop, or an open Short anywhere. It
  // draws its glass only while it is actually stuck, so a card that fits
  // looks flat. The sentinel marks the bar's own place in the card, which
  // stays put when the bar sticks: below the screen's bottom edge means stuck.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([e]) => {
        const root = e?.rootBounds;
        setStuck(!!e && !!root && e.intersectionRatio < 1 && e.boundingClientRect.bottom > root.bottom);
      },
      { threshold: 1 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // ---- The stage: the cue, or the player --------------------------------
  //
  // The stage eases between the cue's height and the player's. A measured
  // height rather than framer's `layout`: a layout animation scales the box,
  // which would squash the iframe and leave the rows below it jumping ahead
  // of the stage while it grows.
  useEffect(() => {
    const el = stageContent.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // Layout sizes, not getBoundingClientRect: the session scales the card up
    // as it rises in, and a size measured mid-scale would stick.
    const observer = new ResizeObserver(([entry]) => {
      setStageHeight(entry?.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // An opened reference can land under the fold, or under the actions bar
  // once it sticks. Scroll just enough to show it above the bar, never so far
  // that its top leaves the screen (a Short with notes is taller than a
  // phone), and not at all when it is already in view. The status line rides
  // in the bar, so no scroll position can cut it in half.
  //
  // Nor does it stop with the title cut through its letters by the top edge,
  // as the smallest scroll did to a Short on a short laptop screen: it goes
  // on until the title is wholly above the screen, the stage's top at the
  // highest point (or as near as the page can scroll). Going on only ever
  // moves the player and its buttons further into view. If the page can't
  // scroll far enough to clear the title, the smallest scroll stands: the
  // player and its buttons come first.
  //
  // A scroll down slides the site header away (lib/use-site-header.ts), so
  // the top of the screen is the edge then; a scroll up leaves it as it is.
  const reveal = () => {
    const stage = stageRef.current;
    const row = rowRef.current;
    const bar = actionsRef.current;
    if (!stage || !row || !bar) return;
    const top = (video ? stage : row).getBoundingClientRect().top;
    const bottom = Math.max(row.getBoundingClientRect().bottom, panelRef.current?.getBoundingClientRect().bottom ?? 0);
    const lowest = window.innerHeight - bar.offsetHeight - REVEAL_GAP;
    const down = Math.max(0, bottom - lowest);
    let by: number;
    if (down > 0 && top - down >= REVEAL_GAP) by = down;
    else if (down > 0 && top > REVEAL_GAP) by = top - REVEAL_GAP;
    else by = Math.min(0, top - headerCover() - REVEAL_GAP);
    const title = titleRef.current?.getBoundingClientRect();
    if (by > 0 && title && title.top < by && title.bottom > by) {
      const further = Math.min(
        stage.getBoundingClientRect().top - REVEAL_GAP,
        document.documentElement.scrollHeight - window.innerHeight - window.scrollY
      );
      if (further >= title.bottom) by = further;
    }
    if (Math.abs(by) < 2) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollBy({ top: by, behavior: still ? "auto" : "smooth" });
  };
  const onStageSettled = () => {
    if (!revealOnSettle.current || !video) return;
    revealOnSettle.current = false;
    reveal();
  };
  useEffect(() => {
    if (!open || video) return;
    const frame = requestAnimationFrame(() => {
      if (!revealOnSettle.current) return;
      revealOnSettle.current = false;
      reveal();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, video]);

  /**
   * Opens or closes the reference. `pointer`: the toggle was clicked, and
   * focus goes back to the card rather than staying on the toggle, where the
   * next Enter would press it again instead of meaning Nailed it, as the hints
   * say. From the keyboard focus stays put, unless closing unmounts the link
   * it was on (in the row or the panel): then it lands on the toggle.
   */
  const setReference = (next: boolean, pointer = false) => {
    if (!toggle || next === open) return;
    // The count-in plays once per card, not every time the cue comes back.
    setCountIn(false);
    revealOnSettle.current = next;
    if (next) {
      if (video && !video.vertical) setWide(true);
      // Opened after Nailed it, the reference is a check against the video:
      // the countdown would pull the player away mid-load, so the card waits
      // for Next instead, and closing the reference doesn't restart it.
      if (status.kind === "marked" && !status.stopped) {
        setStatus({ ...status, stopped: true });
        setAnnounce(`${markedWords(status.mark)} The card waits for Next.`);
      } else if (status.kind === "saving") stopOnLand.current = true;
    }
    if (pointer) {
      setFocusTarget("card");
    } else if (!next) {
      const active = document.activeElement;
      if (active && active !== toggleRef.current && (rowRef.current?.contains(active) || panelRef.current?.contains(active))) {
        setFocusTarget("toggle");
      }
    }
    setOpen(next);
  };
  /** A link to the reference clicked with a pointer: back to the card too, so Enter is Nailed it on return. */
  const linkClicked = (e: { detail: number }) => {
    if (pressedWithPointer(e)) setFocusTarget("card");
  };

  // ---- What the buttons do ----------------------------------------------

  /** Deleted somewhere else since the deck was dealt: say so, then leave as Delete would. */
  const gone = () => {
    markKnowledgeStale();
    releaseHolds();
    setConfirmDelete(false);
    setError(null);
    setStatus({ kind: "gone" });
    setAnnounce("This card was deleted.");
    onGone?.(card.id);
  };

  const nail = async () => {
    if (busy.current || status.kind !== "ready" || resolved.current) return;
    busy.current = true;
    stopOnLand.current = false;
    setStatus({ kind: "saving" });
    setError(null);
    try {
      const result = await markDanced(card.id, location);
      if (resolved.current) return;
      const stopped = stopOnLand.current;
      const mark: Mark = { memorizedAt: result.memorizedAt, added: result.added };
      setEntry(result.entry);
      // The tick the new place just filled; past seven, every tick is already full.
      setPopIndex(result.added ? (result.entry.memorizationLocations ?? []).length - 1 : undefined);
      // A fresh two seconds, and a full bar from its first frame (a mark made
      // again after an Undo would otherwise flash the old bar's length).
      timeLeft.current = COUNTDOWN_MS;
      scaleX.set(1);
      releaseHolds();
      setMarkId((n) => n + 1);
      setStatus({ kind: "marked", mark, undoing: false, stopped });
      // The bar can't be heard, and under reduced motion it isn't drawn, so
      // the wait is said out loud. Saying it takes longer than the wait, so
      // it also says the way back outlives the card: the session keeps the
      // last mark undoable until the next card is answered.
      const where = markedWords(mark);
      setAnnounce(
        stopped
          ? `${where} The card waits for Next.`
          : `${where} Next card in 2 seconds.${mark.added ? " You can undo it until you answer the next card." : ""}`
      );
      setFocusTarget("next");
      onPassChange(card.id, true, mark);
    } catch (e) {
      if (resolved.current) return;
      if (isGone(e)) return gone();
      setStatus({ kind: "ready" });
      setError(humanizeActionError(e, "Couldn't save that. Try again."));
      setFocusTarget("nail");
    } finally {
      busy.current = false;
    }
  };

  const undo = async () => {
    if (busy.current || status.kind !== "marked" || !status.mark.added || status.undoing || resolved.current) return;
    busy.current = true;
    const { mark } = status;
    setStatus({ ...status, undoing: true });
    setError(null);
    try {
      const updated = await unmarkDanced(card.id, mark.memorizedAt);
      if (resolved.current) return;
      setEntry(updated);
      setPopIndex(undefined);
      releaseHolds();
      setStatus({ kind: "ready" });
      setAnnounce("Undone.");
      // Back where the mis-tap started, ready to choose again.
      setFocusTarget("nail");
      onPassChange(card.id, false);
    } catch (e) {
      if (resolved.current) return;
      if (isGone(e)) return gone();
      // The place is still on the card, so it counts as memorized; it just
      // stops moving on by itself while the person decides what to do.
      setStatus({ kind: "marked", mark, undoing: false, stopped: true });
      setError("Couldn't undo that. Try again.");
      setAnnounce(`${markedWords(mark)} The card waits for Next.`);
      setFocusTarget("undo");
    } finally {
      busy.current = false;
    }
  };

  const next = () => {
    if (status.kind === "marked" && !status.undoing) done("memorized");
  };

  const notYet = () => {
    if (status.kind === "ready") done("skipped");
  };

  const askDelete = (e: { detail: number }) => {
    if (status.kind !== "ready") return;
    confirmByPointer.current = pressedWithPointer(e);
    setError(null);
    setConfirmDelete(true);
    setFocusTarget("keep");
  };

  /**
   * Closes the confirm. From the keyboard focus goes back to Delete, the
   * usual way out of a confirm; after a pointer it goes to the card, so the
   * next Enter is Nailed it, as the hints say, and doesn't open the confirm
   * again.
   */
  const keep = (pointer: boolean) => {
    setConfirmDelete(false);
    setFocusTarget(pointer ? "card" : "delete");
  };

  const remove = async () => {
    if (busy.current || deleting || resolved.current) return;
    busy.current = true;
    setDeleting(true);
    setError(null);
    try {
      await deleteEntry(card.id);
      markKnowledgeStale();
      done("deleted");
    } catch (e) {
      // Already deleted somewhere else: what was asked for is done.
      if (isGone(e)) {
        markKnowledgeStale();
        done("deleted");
        return;
      }
      setError(humanizeActionError(e, "Couldn't delete this card"));
      setDeleting(false);
      setConfirmDelete(false);
      setFocusTarget("delete");
    } finally {
      busy.current = false;
    }
  };

  // ---- Keys ---------------------------------------------------------------
  //
  // One listener for the card's life, reading this render's state through a
  // ref, the way ReciteCard listens on document.
  const onKey = (e: KeyboardEvent) => {
    if (resolved.current || e.defaultPrevented || e.isComposing) return;
    const target = e.target instanceof Element ? e.target : null;
    if (isEditable(target)) return;
    if (e.repeat) {
      // A held Enter must not mark this card and then press the Next button
      // that takes focus, or carry on into the card after it.
      if (e.key === "Enter") e.preventDefault();
      return;
    }
    if (performance.now() - mountedAt.current < KEY_GUARD_MS) return;
    if (confirmDelete) {
      if (e.key === "Escape" && !deleting) {
        e.preventDefault();
        // Opened with a pointer, it was never the keyboard's: back to the card.
        keep(confirmByPointer.current);
      }
      return;
    }
    if (e.altKey) return;
    if (e.key === "Enter") {
      const chord = e.metaKey || e.ctrlKey;
      // A focused button or link handles a bare Enter itself; doing it here
      // too would press it twice.
      if (e.shiftKey || (!chord && target?.closest("button, a[href], summary, [role='button']"))) return;
      e.preventDefault();
      if (status.kind === "ready") void nail();
      else next();
      return;
    }
    if (e.metaKey || e.ctrlKey) return;
    if (e.key === "f" || e.key === "F") {
      if (!toggle) return;
      e.preventDefault();
      setReference(!open);
    } else if (e.key === "ArrowRight" && !e.shiftKey) {
      if (status.kind === "saving" || status.kind === "gone" || (status.kind === "marked" && status.undoing)) return;
      e.preventDefault();
      if (status.kind === "ready") notYet();
      else next();
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setReference(false);
    }
  };
  const keyHandler = useRef(onKey);
  useLayoutEffect(() => {
    keyHandler.current = onKey;
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyHandler.current(e);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  // A flick to the left means "Not yet", the way ReciteCard's means skip. Only
  // the top of the card is a handle, and never once a mark is saving or made.
  const canDrag = !reduce && status.kind === "ready" && !confirmDelete && !deleting;
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (status.kind !== "ready" || confirmDelete || deleting) return;
    if (info.offset.x < -110 || info.velocity.x < -650) done("skipped");
  };

  // ---- Render -------------------------------------------------------------

  const marked = status.kind === "marked";
  const saving = status.kind === "saving";
  const leaving = status.kind === "gone";
  const inFlight = saving || (status.kind === "marked" && status.undoing) || deleting || leaving;
  useEffect(() => {
    onBusyChange?.(card.id, inFlight);
  }, [card.id, inFlight, onBusyChange]);
  useEffect(() => () => onBusyChange?.(card.id, false), [card.id, onBusyChange]);
  const undoing = status.kind === "marked" && status.undoing;
  const alreadyHere = isMemorizedAt(entry, location);
  const labels = (card.labels ?? []).slice(0, 2);
  const titleId = `dance-title-${card.id}`;
  const stageId = `dance-stage-${card.id}`;
  const panelId = `dance-reference-${card.id}`;
  const external = !!reference.url && !video;
  const titleLength = card.word.trim().length;
  const titleSize =
    titleLength > VERY_LONG_TITLE
      ? "text-[24px] md:text-[40px]"
      : titleLength > LONG_TITLE
        ? "text-[28px] md:text-[40px]"
        : "text-[34px] md:text-[52px]";
  const shortVideo = !!video?.vertical;

  // Hold the title's hyphenated words before the card paints, and again when
  // the title's width changes (a turned phone, a breakpoint, a scrollbar) or a
  // late web font lands. The resize work waits a frame: changing the title's
  // height inside the observer's own callback would loop it.
  useLayoutEffect(() => {
    const title = titleRef.current;
    if (!title) return;
    holdHyphenatedWords(title);
    let live = true;
    let width = title.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (title.clientWidth === width) return;
      width = title.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => holdHyphenatedWords(title));
    });
    observer.observe(title);
    void document.fonts?.ready.then(() => {
      if (live) holdHyphenatedWords(title);
    });
    return () => {
      live = false;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [card.word, titleSize]);

  return (
    // The session's AnimatePresence starts with initial={false}, and framer
    // hands that down to every motion component in the first card, which
    // would swallow this card's own entrances (the meter's pop, the count-in).
    // The card's exit belongs to the session's wrapper, outside this provider.
    <PresenceContext.Provider value={null}>
      <motion.div
        drag="x"
        dragListener={false}
        dragControls={drag}
        dragSnapToOrigin
        dragElastic={0.5}
        onDragEnd={onDragEnd}
      >
        {/* pb: the actions bar carries the card's bottom padding, less what it
            keeps under its buttons when it sticks. */}
        <article
          ref={rootRef}
          tabIndex={-1}
          aria-labelledby={titleId}
          className={`${faceClass} pb-3 outline-none transition-colors duration-300 md:pb-5 ${marked ? MARKED : RESTING}`}
        >
          <div
            onPointerDown={(e) => {
              if (canDrag) drag.start(e);
            }}
            className={`touch-pan-y select-none ${canDrag ? "cursor-grab active:cursor-grabbing" : ""}`}
          >
            <div className="flex min-w-0 items-center gap-3 text-xs text-gray-400">
              <span className="shrink-0 font-medium capitalize text-gray-300">{card.category}</span>
              {labels.map((l, i) => (
                // One label on a phone: two clipped side by side read as broken.
                <span key={l} className={`min-w-0 truncate ${i > 0 ? "hidden sm:inline" : ""}`}>
                  #{l}
                </span>
              ))}
              <span className="ml-auto flex shrink-0 items-center gap-1.5">
                {/* Up here, away from Not yet and Nailed it: the outcome row is
                    hit with sweaty hands after a run, and a destructive button
                    between the two is one slip away. */}
                {(status.kind === "ready" || saving) && (
                  <button
                    ref={deleteRef}
                    type="button"
                    aria-label={`Delete ${card.word}`}
                    // A press here must never start the header's drag.
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={askDelete}
                    disabled={saving}
                    className={`-my-1.5 cursor-default rounded-full px-2 py-1.5 transition-colors hover:bg-red-500/10 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING} ${
                      confirmDelete ? "bg-red-500/10 text-red-300" : ""
                    }`}
                  >
                    Delete
                  </button>
                )}
                <MemoryMeter
                  count={(entry.memorizationLocations ?? []).length}
                  longTerm={entry.longTermMemorized}
                  popIndex={popIndex}
                />
              </span>
            </div>
            <h3
              ref={titleRef}
              id={titleId}
              className={`mt-6 text-balance break-words font-semibold leading-[1.05] tracking-[-0.03em] text-white ${titleSize}`}
            >
              {titleWords(card.word)}
            </h3>
          </div>

          {/* Below sm a 16:9 player bleeds to the card's edges with no frame:
              inside the stage's padding it played at two thirds of a phone's
              width. A Short is bounded by height, so it keeps the frame. */}
          <motion.div
            ref={stageRef}
            id={stageId}
            initial={false}
            animate={stageHeight === undefined ? undefined : { height: stageHeight }}
            transition={reduce ? { duration: 0 } : { duration: 0.45, ease: EASE_OUT_EXPO }}
            onAnimationComplete={onStageSettled}
            className={`relative mt-6 overflow-hidden bg-white/[0.02] ring-inset ring-white/[0.06] ${
              wide ? "-mx-6 sm:mx-0 sm:rounded-2xl sm:ring-1" : "rounded-2xl ring-1"
            }`}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(70%_90%_at_50%_0%,rgb(255_255_255/0.07),transparent_70%)]"
            />
            <p className="sr-only">Dance it from memory, start to finish.</p>
            <div ref={stageContent} className="relative">
              <AnimatePresence
                mode="wait"
                onExitComplete={() => {
                  if (!openRef.current) setWide(false);
                }}
              >
                {open && video ? (
                  <motion.div
                    key="player"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.25 }}
                    className={shortVideo ? "p-3" : "sm:p-3"}
                  >
                    {/* Mounted only while open: closing the reference stops the video. */}
                    <div
                      className={
                        shortVideo
                          ? "mx-auto aspect-[9/16] w-[min(100%,calc(min(60vh,560px)*0.5625))]"
                          : "aspect-video w-full"
                      }
                    >
                      <iframe
                        src={youtubeEmbedSrc(video)}
                        title={`Reference video for ${card.word}`}
                        // Fullscreen comes from allowFullScreen, as in YouTube's
                        // own embed code; naming it in allow too makes Chrome warn.
                        allow="autoplay; encrypted-media; picture-in-picture"
                        allowFullScreen
                        referrerPolicy="strict-origin-when-cross-origin"
                        className={`h-full w-full ${shortVideo ? "rounded-xl" : "sm:rounded-xl"}`}
                      />
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="cue"
                    initial={countIn ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    <Cue countIn={countIn && !reduce} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>

          <div ref={rowRef} className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            {toggle ? (
              <button
                ref={toggleRef}
                type="button"
                aria-expanded={open}
                aria-controls={video ? `${stageId} ${panelId}` : panelId}
                onClick={(e) => setReference(!open, pressedWithPointer(e))}
                className={PILL}
              >
                {reference.platform && (
                  <span aria-hidden="true" className="inline-flex">
                    <PlatformBadge platform={reference.platform} />
                  </span>
                )}
                {open ? "Hide" : "Show"} {toggle}
                {reference.platform && <span className="sr-only">, {PLATFORM_LABEL[reference.platform]}</span>}
              </button>
            ) : reference.url ? (
              // Nothing to open in place (a reel, with no notes beside it), so
              // the control is the link: a panel holding only a second pill
              // was one more tap for the same link.
              <a href={reference.url} target="_blank" rel="noopener noreferrer" onClick={linkClicked} className={PILL}>
                <WatchLabel platform={reference.platform} />
              </a>
            ) : (
              <p className="text-[13px] text-gray-400">No reference video on this card.</p>
            )}
            {open && video && reference.url && (
              // "Open" alone at 375px: the badge beside it already says YouTube,
              // and the whole phrase does not fit on one row with it there. The
              // padding is for the focus ring, pulled back out so the words
              // still end at the card's edge.
              <a
                href={reference.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={linkClicked}
                className={`-mr-2 ml-auto shrink-0 rounded-full px-2 py-2 text-[13px] text-gray-400 transition-colors hover:text-white ${FOCUS_RING}`}
              >
                Open<span className="sr-only sm:not-sr-only"> on YouTube</span>
                <span aria-hidden="true"> &#8599;</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
          </div>

          <div id={panelId} ref={panelRef}>
            {open && (external || reference.notes) && (
              <motion.div
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
              >
                {external && reference.url && (
                  <a
                    href={reference.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={linkClicked}
                    className={`mt-3 inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm text-gray-300 ring-1 ring-inset ring-white/10 transition-colors hover:bg-white/[0.06] hover:text-white ${FOCUS_RING}`}
                  >
                    <WatchLabel platform={reference.platform} />
                  </a>
                )}
                {reference.notes && (
                  <p className="mt-4 whitespace-pre-line text-[15px] leading-relaxed text-gray-300">
                    {reference.notes}
                  </p>
                )}
              </motion.div>
            )}
          </div>

          {/* The status line rides in the bar with the buttons it explains, so
              it is on screen whenever they are and no scroll can slice it.
              Same box in both looks, so the glass never nudges a button.
              Tighter below md, where the bar is pinned over a phone's short
              screen: only as tight as the countdown, and the caption that
              stands in for it under reduced motion, still clear the buttons. */}
          <div
            ref={actionsRef}
            className={`sticky bottom-0 z-10 -mx-6 mt-3 border-t px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 transition-[background-color,border-color] duration-200 motion-reduce:transition-none md:-mx-8 md:px-8 md:pb-3 md:pt-3 ${
              stuck
                ? "border-white/[0.06] bg-gray-950/90 backdrop-blur"
                : "border-transparent bg-transparent backdrop-blur-none"
            }`}
          >
            {/* The ready line and the marked chip are one line of one height
                (a long place truncates in both, its full name on hover), and
                the countdown hangs below it, so nothing under it moves when a
                mark lands and Next sits where Nailed it was. Hidden while the
                delete confirm is open, which says all there is to say then. */}
            {!confirmDelete && (
              <div className="relative flex min-h-6 flex-col justify-center text-xs leading-5 md:min-h-7 md:text-[13px]">
                {status.kind === "marked" ? (
                  // flex: as an inline box the chip would sit on a text line and
                  // stand a few pixels taller than the line it replaces.
                  <motion.p
                    key={markId}
                    initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
                    className="flex min-w-0"
                  >
                    <span className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-full bg-teal-400/[0.08] px-3 py-0.5 text-teal-200 ring-1 ring-inset ring-teal-300/20 md:py-1">
                      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-teal-300" />
                      {/* One line: a long place truncates (it comes last) rather than wrapping the pill into a lozenge. */}
                      <span className="min-w-0 truncate">
                        {status.mark.added ? "Memorized" : "Already memorized"} at{" "}
                        <span title={status.mark.memorizedAt}>{status.mark.memorizedAt}</span>
                      </span>
                    </span>
                  </motion.p>
                ) : leaving ? (
                  <p className="text-gray-300">This card was deleted.</p>
                ) : (
                  <p className={`truncate ${alreadyHere ? "text-teal-200/80" : "text-gray-400"}`}>
                    {alreadyHere ? "Already memorized at" : "Nailed it marks it memorized at"}{" "}
                    <span title={location}>{location}.</span>
                  </p>
                )}
                <AnimatePresence>
                  {status.kind === "marked" && !status.stopped && !reduce && (
                    <motion.div
                      key={markId}
                      aria-hidden="true"
                      style={{ scaleX }}
                      exit={{ opacity: 0, transition: { duration: 0.2 } }}
                      className="pointer-events-none absolute inset-x-0 top-full mt-2 h-0.5 origin-left rounded-full bg-teal-300/60 md:mt-[13px]"
                    />
                  )}
                </AnimatePresence>
                {/* Reduced motion draws no bar, so the wait is written down instead. */}
                {counting && reduce && (
                  <p className="absolute inset-x-0 top-full mt-0.5 text-[11px] leading-[14px] text-gray-400 md:mt-1.5 md:text-xs md:leading-4">
                    Next card in 2 seconds
                  </p>
                )}
              </div>
            )}
            {error && (
              <p role="alert" className="mt-3 text-sm text-red-300">
                {error}
              </p>
            )}
            <div className={confirmDelete ? "" : "mt-[18px] md:mt-7"}>
              {confirmDelete ? (
                <DeleteConfirm
                  word={card.word}
                  prompt="Delete this card for good?"
                  onKeep={(e) => keep(pressedWithPointer(e))}
                  onDelete={() => void remove()}
                  deleting={deleting}
                  className="w-full"
                />
              ) : status.kind === "marked" ? (
                <div className="flex items-center justify-between gap-2">
                  {status.mark.added && (
                    <button
                      ref={undoRef}
                      type="button"
                      onClick={() => void undo()}
                      disabled={undoing}
                      onPointerEnter={() => hold("hover", true)}
                      onPointerLeave={() => hold("hover", false)}
                      onFocus={() => hold("focus", true)}
                      onBlur={() => hold("focus", false)}
                      className={`${quiet} ${TALL}`}
                    >
                      {undoing ? "Undoing…" : "Undo"}
                    </button>
                  )}
                  {/* gap, not a space: a flex item drops the trailing space of "Next ". */}
                  <button
                    ref={nextRef}
                    type="button"
                    onClick={next}
                    disabled={undoing}
                    className={`${primary} ml-auto gap-1.5 ${TALL}`}
                  >
                    Next<span aria-hidden="true">&rarr;</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={notYet}
                    disabled={saving || leaving}
                    className={`${quiet} ${TALL}`}
                  >
                    Not yet
                  </button>
                  <button
                    ref={nailRef}
                    type="button"
                    onClick={() => void nail()}
                    disabled={saving || leaving}
                    className={`${primary} ${TALL}`}
                  >
                    {saving ? "Saving…" : "Nailed it"}
                  </button>
                </div>
              )}
            </div>
          </div>
          {/* The bar's own place in the card: it stays put while the bar sticks. */}
          <div ref={sentinelRef} aria-hidden="true" className="pointer-events-none -mt-px h-px" />

          <p role="status" className="sr-only">
            {announce}
          </p>
        </article>
      </motion.div>
    </PresenceContext.Provider>
  );
}

/**
 * "5 6 7 8", then the instruction: the count a teacher gives before the music,
 * played once when the card arrives, big enough to read from across the room.
 * All four counts are there from the first frame, dim, and each lights up on
 * its beat, so nothing shifts; they fade out before "Dance it." comes in, so
 * the two never stack. Under reduced motion, or when the cue comes back after
 * the reference was open, the words are simply there.
 *
 * Shorter below md, so a phone's pinned actions bar leaves the reference
 * control in view under it. A short screen gets only the room the count and
 * "Dance it." need, without the line under it, so the reference control still
 * clears the bar when the card arrives: a phone at most 760px tall (most
 * phones in Safari with its toolbars showing), or a wider window at most
 * 800px tall (a 1440x900 laptop's browser, an iPad held sideways).
 */
function Cue({ countIn }: { countIn: boolean }) {
  return (
    <div className="relative grid min-h-[160px] place-items-center px-6 py-10 text-center max-md:[@media(max-height:760px)]:min-h-0 max-md:[@media(max-height:760px)]:py-4 md:min-h-[200px] md:[@media(max-height:800px)]:min-h-0 md:[@media(max-height:800px)]:py-5">
      {countIn && (
        <motion.p
          aria-hidden="true"
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ delay: CUE_AT - COUNT_FADE, duration: COUNT_FADE, ease: "easeOut" }}
          className="flex gap-5 text-[40px] font-semibold leading-none tabular-nums text-white [grid-area:1/1] md:gap-7 md:text-[48px]"
        >
          {COUNT_IN.map((n, i) => (
            <motion.span
              key={n}
              initial={{ opacity: COUNT_DIM, scale: 1, textShadow: GLOW_OFF }}
              animate={{
                opacity: [COUNT_DIM, 1, 1, COUNT_PLAYED],
                scale: [1, 1.14, 1, 1],
                textShadow: [GLOW_OFF, GLOW_ON, GLOW_ON, GLOW_OFF],
              }}
              transition={{ delay: COUNT_START + i * BEAT, duration: BEAT, times: COUNT_TIMES, ease: "easeOut" }}
              className="inline-block"
            >
              {n}
            </motion.span>
          ))}
        </motion.p>
      )}
      {/* aria-hidden: the stage's sr-only line says the same thing from the first render. */}
      <motion.div
        aria-hidden="true"
        initial={countIn ? { opacity: 0, y: 8 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: CUE_AT, duration: CUE_RISE, ease: EASE_OUT_EXPO }}
        className="[grid-area:1/1]"
      >
        <p className="text-[28px] font-semibold tracking-[-0.03em] text-white md:text-[34px]">Dance it.</p>
        <p className="mt-2 text-sm text-gray-400 max-md:[@media(max-height:760px)]:hidden md:[@media(max-height:800px)]:hidden">
          From memory, start to finish.
        </p>
      </motion.div>
    </div>
  );
}

/**
 * The words on a link to the reference: "Watch" beside the platform's badge,
 * which already names the platform (a screen reader hears it once, from the
 * hidden words), or "Open link" for a link from anywhere else.
 */
function WatchLabel({ platform }: { platform: HumorPlatform | null }) {
  return (
    <>
      {platform && platform !== "other" ? (
        <>
          <span aria-hidden="true" className="inline-flex">
            <PlatformBadge platform={platform} />
          </span>
          <span>
            Watch<span className="sr-only"> on {PLATFORM_LABEL[platform]}</span>
          </span>
        </>
      ) : (
        "Open link"
      )}
      <span aria-hidden="true">&#8599;</span>
      <span className="sr-only"> (opens in a new tab)</span>
    </>
  );
}
