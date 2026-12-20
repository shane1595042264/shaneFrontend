"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import Link from "@/components/transition-link";
import {
  PlaceChip,
  ReciteSession,
  type OutcomeKind,
  type ReciteOutcome,
  type UndoableMark,
} from "@/components/knowledge/recite/recite-session";
import { FOCUS_RING, FOCUS_RING_OFFSET } from "@/components/knowledge/focus-ring";
import { useAuth } from "@/lib/auth-context";
import { formatRelativeTime } from "@/lib/format-time";
import { humanizeActionError, isNetworkError } from "@/lib/humanize-error";
import { listLocations } from "@/lib/api/practice";
import { freshPlace, lastPlaceCount, rememberPlace, rememberPlaceCount } from "@/lib/recite-place";
import {
  EMPTY_VIEW,
  hasViewFilter,
  knowledgeHref,
  parseFilter,
  reciteHref,
  toView,
  viewNoun,
  type ViewFilter,
} from "@/lib/knowledge-filter";
import {
  DANCE_CATEGORY,
  KnowledgeEntryNotFoundError,
  LONG_TERM_THRESHOLD,
  canReciteEntry,
  fetchEntry,
  fetchMemorizationLocations,
  fetchReciteDeck,
  isDanceCard,
  isMemorizedAt,
  markKnowledgeStale,
  unmarkDanced,
  type KnowledgeEntry,
  type ReciteDeck,
  type ReciteDeckFilter,
} from "@/lib/knowledge-api";

/**
 * What the URL asked for, read once on mount (owner request: Recite and "Pick
 * one at random" sit with the cards on /knowledge and act on exactly the list
 * shown there, so the recite URL carries /knowledge's own filter params).
 *
 *  - focus: one card, from its detail panel (`entry=<uuid>`). The view only
 *    feeds the back links.
 *  - random: the view's cards in a random order, one after another, the ones
 *    not yet memorized here first (`random=1`).
 *  - deck: the view's cards, straight into a shuffled session.
 *  - classic: the bare URL. Where, then What, then the session, as before;
 *    Where is skipped when this device knows the place.
 */
type Mode =
  | { kind: "classic" }
  | { kind: "deck"; view: ViewFilter }
  | { kind: "random"; view: ViewFilter }
  | { kind: "focus"; id: string; view: ViewFilter };

/**
 * One deal at one place and how it went, so a summary speaks for the whole
 * run and not just its last sitting: a deck ended early and its not-yet cards
 * danced again, or a random walk taken in several goes.
 */
interface Run {
  deck: ReciteDeck;
  /**
   * The cards in the order they come up: the deck as dealt, classic's What
   * pick, or a random walk, which puts the cards not yet memorized here first.
   * Each group keeps the server's random order, so walking the queue picks
   * uniformly at random without repeats.
   */
  queue: KnowledgeEntry[];
  /** How many of `queue` have come up. The walk carries on from here. */
  cursor: number;
  /** How each card that came up went, by id, in the order they came up. A card danced again keeps its newest result. */
  results: ReadonlyMap<string, OutcomeKind>;
}

/** A sitting either walks the run's queue on from its cursor, or takes its not-yet cards again. */
type Sitting = "walk" | "again";

type Phase =
  /** Before the mount effect has read the URL: only the back link's slot. */
  | { kind: "boot" }
  | { kind: "where" }
  /** The place was known without asking; the deck is on its way. */
  | { kind: "dealing"; place: string }
  /** Classic only. */
  | { kind: "what"; deck: ReciteDeck }
  /** Deck or random with nothing to bring up at this place. */
  | { kind: "empty"; deck: ReciteDeck }
  | { kind: "session"; run: Run; cards: KnowledgeEntry[]; sitting: Sitting }
  /**
   * `outcomes` are the last sitting's own: the one-card focus summary reads
   * them. `undo` is the dance mark the sitting ended on, which the summary can
   * still take back.
   */
  | { kind: "done"; run: Run; outcomes: ReciteOutcome[]; undo?: SummaryUndo };

type DonePhase = Extract<Phase, { kind: "done" }>;

/** The summary's Undo: the mark, and how taking it back is going. */
interface SummaryUndo {
  mark: UndoableMark;
  busy: boolean;
  failed: boolean;
}

/**
 * The place "Change place" is moving away from. `done`: everything in the
 * view is memorized there, so Where can say so beside it.
 */
interface Leaving {
  name: string;
  done: boolean;
}

/**
 * Why a card can't come up on its own: it is someone else's, it has nothing
 * to recite, it no longer exists, or it couldn't be loaded (`offline` when
 * the network failed, `failed` when the server did).
 */
type FocusProblem = "not-yours" | "empty" | "gone" | "offline" | "failed";

/**
 * One card, from its panel's Recite or Dance it, or a dance card's Dance it in
 * the grid. "loading" until the card arrives, "error" when it can't come up.
 * `dance`: it is a dance card, or, when it never arrived, the view is.
 */
type Focus =
  | { kind: "none" }
  | { kind: "loading"; id: string }
  | { kind: "ready"; card: KnowledgeEntry }
  | { kind: "error"; id: string; reason: FocusProblem; dance: boolean };

interface Place {
  name: string;
  lastUsedAt: string | null;
}

/** What the dealing skeleton is shaped like: the session for a dance or a typed card, or classic's What step. */
type SkeletonShape = "dance" | "typed" | "what";

const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

const fieldClass =
  "h-12 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 text-[15px] text-white placeholder:text-gray-400 transition-colors focus:border-white/25 focus:bg-white/[0.05] focus:outline-none";
const primaryBase = `inline-flex h-12 max-w-full shrink-0 items-center justify-center rounded-full bg-white px-6 text-sm font-medium text-black transition-[transform,background-color] hover:bg-gray-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-gray-400 ${FOCUS_RING} ${FOCUS_RING_OFFSET}`;
// Primary and quiet share a row, so they share a height: thumb-sized on a
// phone, the site's usual h-10 from md up (the dance card's buttons do the same).
// max-w-full lets a label naming a card truncate instead of widening the page.
const primaryClass = `${primaryBase} md:h-10`;
const quietClass = `inline-flex h-12 max-w-full items-center justify-center rounded-full px-4 text-sm text-gray-300 ring-1 ring-inset ring-white/10 transition-colors hover:bg-white/[0.06] hover:text-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-wait md:h-10 ${FOCUS_RING}`;
/** The Where form's submit stays as tall as the h-12 field beside it. */
const submitClass = primaryBase;
const headingClass =
  "text-3xl font-semibold tracking-[-0.03em] text-white md:text-[44px] md:leading-[1.05]";

/** The most cards one deal brings (MAX_DECK in the backend's recite-routes.ts). */
const MAX_DECK = 500;

/**
 * The height the dealing skeleton reserves for the card on its way, so the
 * card lands where the skeleton stood: a dance card's, or a typed one's,
 * measured with a short title and the reference closed. A dance card is
 * shorter on a short screen, as its cue is (Cue in dance-card.tsx): a phone
 * at most 760px tall, or a wider window at most 800px tall.
 */
const CARD_SKELETON: Record<"dance" | "typed", string> = {
  dance:
    "h-[469px] max-md:[@media(max-height:760px)]:h-[383px] md:h-[554px] md:[@media(max-height:800px)]:h-[445px]",
  typed: "h-[400px] md:h-[346px]",
};

function parseMode(search: string): Mode {
  const filter = parseFilter(search);
  const view = toView(filter);
  if (filter.entry) return { kind: "focus", id: filter.entry, view };
  if (new URLSearchParams(search).get("random") === "1") return { kind: "random", view };
  if (hasViewFilter(view)) return { kind: "deck", view };
  return { kind: "classic" };
}

function modeView(mode: Mode): ViewFilter {
  return mode.kind === "classic" ? EMPTY_VIEW : mode.view;
}

/** The recite URL for a mode, for history.replaceState when the mode changes in place. */
function modeHref(mode: Mode): string {
  if (mode.kind === "classic") return reciteHref(EMPTY_VIEW);
  if (mode.kind === "random") return reciteHref(mode.view, { random: true });
  if (mode.kind === "focus") return reciteHref(mode.view, { entry: mode.id });
  return reciteHref(mode.view);
}

function samePlace(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * "Not memorized at Mirra" on /knowledge means the reader is at Mirra: that is
 * the list of what still needs practice there, so it is where recite happens.
 */
function viewPlace(view: ViewFilter): string | null {
  return view.locationMode === "not" && view.location ? view.location : null;
}

function placeIsFromView(view: ViewFilter, place: string): boolean {
  const from = viewPlace(view);
  return !!from && samePlace(from, place);
}

/**
 * A "memorized at X" view recited at X. The deck leaves out what is memorized
 * at the place, which here is every card in the view, so it always deals
 * nothing.
 */
function heldHere(view: ViewFilter, place: string): boolean {
  return view.locationMode === "" && !!view.location && samePlace(view.location, place);
}

/**
 * The view as recite words it. A location clause naming the place is left out,
 * in either mode, because the sentence around it already says where ("All 5
 * dance cards are memorized at Mirra", not "...not memorized at Mirra are
 * memorized at Mirra"). "Not memorized at X" goes even before a place is
 * known: X is where recite happens, or picking another place drops it.
 */
function deckNoun(view: ViewFilter, plural: boolean, place?: string): string {
  const named = view.locationMode === "not" || (!!place && heldHere(view, place));
  return viewNoun(named ? { ...view, location: "", locationMode: "" } : view, plural);
}

/** A view of dance cards only, so its screens say dance rather than recite (owner request). */
function isDanceView(view: ViewFilter): boolean {
  return isDanceCard({ category: view.category });
}

/**
 * What a deal asks the server for. A "not memorized at X" view sends no
 * location of its own: the deck already leaves out what is memorized at the
 * place. A random walk also deals the cards memorized here (they come after
 * the rest), so it never dead-ends while the view has cards, unless the place
 * came from the view itself, where those cards are exactly what the view hid.
 */
function deckFilter(mode: Mode, place: string): ReciteDeckFilter {
  if (mode.kind === "classic" || mode.kind === "focus") return {};
  const { view } = mode;
  return {
    categories: view.category ? [view.category] : undefined,
    search: view.q || undefined,
    memorizedAt: view.locationMode === "" && view.location ? view.location : undefined,
    includeMemorized: mode.kind === "random" && !placeIsFromView(view, place),
  };
}

/** A stable split: not memorized at the place first, then the rest, each in the order dealt. */
function notHereFirst(cards: KnowledgeEntry[], place: string): KnowledgeEntry[] {
  return [...cards.filter((c) => !isMemorizedAt(c, place)), ...cards.filter((c) => isMemorizedAt(c, place))];
}

/** The focus card as the server now holds it after a pass at, or an undo from, `place`. */
function withPlace(card: KnowledgeEntry, place: string, held: boolean): KnowledgeEntry {
  const key = place.trim().toLowerCase();
  const rest = (card.memorizationLocations ?? []).filter((l) => l.trim().toLowerCase() !== key);
  const memorizationLocations = held ? [...rest, place] : rest;
  return {
    ...card,
    memorizationLocations,
    longTermMemorized: memorizationLocations.length >= LONG_TERM_THRESHOLD,
  };
}

/** A fresh run of `queue`, straight into its first sitting. */
function startRun(deck: ReciteDeck, queue: KnowledgeEntry[]): Phase {
  return { kind: "session", run: { deck, queue, cursor: 0, results: new Map() }, cards: queue, sitting: "walk" };
}

/** The run once a sitting is over: each card's newest result, and a walk moved on past what came up. */
function afterSitting(run: Run, sitting: Sitting, outcomes: ReciteOutcome[]): Run {
  const results = new Map(run.results);
  for (const o of outcomes) results.set(o.id, o.status);
  const cursor = sitting === "walk" ? Math.min(run.queue.length, run.cursor + outcomes.length) : run.cursor;
  return { ...run, results, cursor };
}

/**
 * A summary once a card's result turns out otherwise: the mark it ended on
 * was undone (not yet after all), or the card was found deleted. The run and
 * the sitting's own outcomes both change, so either summary recounts.
 */
function withResult(done: DonePhase, id: string, status: OutcomeKind): DonePhase {
  const results = new Map(done.run.results);
  if (results.has(id)) results.set(id, status);
  return {
    ...done,
    run: { ...done.run, results },
    outcomes: done.outcomes.map((o) => (o.id === id ? { ...o, status } : o)),
    undo: undefined,
  };
}

function deletedIn(run: Run): number {
  let n = 0;
  for (const status of run.results.values()) if (status === "deleted") n += 1;
  return n;
}

/**
 * Where a random walk stands, for the session's "3 of 7". A deleted card has
 * left the walk, so it counts neither as come up nor in the total; it came up
 * before it was deleted, so all of them sit before the cursor.
 */
function walkPosition(run: Run): { reached: number; total: number } {
  const deleted = deletedIn(run);
  return { reached: run.cursor - deleted, total: run.queue.length - deleted };
}

/** Fisher-Yates: a random walk's not-yet cards come round again in a new order too. */
function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The place a step is at, if it has one. */
function phasePlace(phase: Phase): string | null {
  switch (phase.kind) {
    case "dealing":
      return phase.place;
    case "what":
    case "empty":
      return phase.deck.location.name;
    case "session":
    case "done":
      return phase.run.deck.location.name;
    default:
      return null;
  }
}

/**
 * A held Enter repeats. Its first press already acted, so a repeat must not
 * also press the button that took focus on the screen it led to.
 */
function holdGuard(e: KeyboardEvent<HTMLElement>) {
  if (e.key === "Enter" && e.repeat) e.preventDefault();
}

/**
 * Puts the keyboard on a screen's main button after `delay` ms, so Enter
 * carries on. A fine pointer only: on a phone it would just ring the button.
 * Never taken from a field the reader is already typing in.
 */
function useFocusMain(ref: RefObject<HTMLElement | null>, active: boolean, delay: number) {
  useEffect(() => {
    if (!active || !window.matchMedia("(pointer: fine)").matches) return;
    const t = window.setTimeout(() => {
      const current = document.activeElement;
      if (current instanceof HTMLElement && current.matches("input, textarea, select, [contenteditable='true']")) return;
      ref.current?.focus({ preventScroll: true });
    }, delay);
    return () => window.clearTimeout(t);
  }, [active, delay, ref]);
}

/**
 * A summary's Undo button goes once its mark is taken back, and the focus
 * would go with it, to the page. The main button takes it back instead, so
 * the keyboard carries on from the top.
 */
function useRefocusAfterUndo(undo: SummaryUndo | undefined, main: RefObject<HTMLElement | null>) {
  const has = !!undo;
  const had = useRef(has);
  useEffect(() => {
    if (had.current && !has) {
      const current = document.activeElement;
      if (!current || current === document.body) main.current?.focus({ preventScroll: true });
    }
    had.current = has;
  }, [has, main]);
}

/**
 * SHAN-575: /knowledge/recite.
 *
 * Where are you, then what should come up, then the cards, then how it went.
 * The location is asked first because it decides the deck: a card is offered
 * only if it is not yet memorized at the place you are standing, which is the
 * SHAN-339 technique (seven distinct places makes a card long-term). Saying a
 * place the app has not seen creates it, server-side, in the same call that
 * fetches its deck.
 *
 * The question is skipped when the app already knows the place (owner
 * request): the "not memorized at X" filter names it, or this device recited
 * there in the last three hours (lib/recite-place.ts). Recite and "Pick one at
 * random" from /knowledge then go straight to a card, and the bare page
 * straight to What. The place chip keeps that guess visible and one tap from
 * changing. When it does ask, the place used last is one obvious tap at the
 * top.
 */
export function ReciteApp() {
  const reduce = useReducedMotion() ?? false;
  const { user } = useAuth();
  // AuthGate renders this only once a user is signed in.
  const userId = user?.id ?? "";
  const [mode, setMode] = useState<Mode>({ kind: "classic" });
  const [phase, setPhase] = useState<Phase>({ kind: "boot" });
  const [focus, setFocus] = useState<Focus>({ kind: "none" });
  const [loadingPlace, setLoadingPlace] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoPicked, setAutoPicked] = useState(false);
  // The place "Change place" is moving away from: asking "Still at X?" about
  // it would offer back the one answer just turned down, so Where lists it
  // last instead, still one tap away in case the change was a mistake.
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  // Said once a summary's Undo lands, for a screen reader: the summary changes in place.
  const [announce, setAnnounce] = useState("");
  // Only the latest deal or card fetch may land: an older one finishing late
  // (a slow network, or StrictMode running the mount effect twice) is dropped.
  const seq = useRef(0);

  const view = modeView(mode);
  const focusCard = focus.kind === "ready" ? focus.card : null;
  // Dance cards only, so the words say dance: the view's category, or the card in focus.
  const dancesOnly = mode.kind === "focus" ? !!focusCard && isDanceCard(focusCard) : isDanceView(view);

  const knownPlace = (v: ViewFilter) => viewPlace(v) ?? (userId ? freshPlace(userId) : null);

  /**
   * Fetches the deck for `place` and opens what the mode opens with it. The
   * deck call is also what saves a new place, so it runs for a single card
   * too. `auto` means the app picked the place: the skeleton of the next step
   * shows meanwhile and the place chip pulses once. Otherwise the button that
   * asked shows its own loading state.
   */
  const deal = async (place: string, m: Mode, opts: { auto?: boolean; card?: KnowledgeEntry } = {}) => {
    const mine = ++seq.current;
    const auto = opts.auto ?? false;
    setError(null);
    if (auto) setPhase({ kind: "dealing", place });
    else setLoadingPlace(place);
    try {
      const deck = await fetchReciteDeck(place, deckFilter(m, place));
      if (mine !== seq.current) return;
      const here = deck.location.name;
      // The window slides: every deck, pass and dance mark renews the place.
      if (userId) rememberPlace(userId, here);
      setMode(m);
      setAutoPicked(auto);
      setLeaving(null);
      if (m.kind === "classic") {
        setPhase({ kind: "what", deck });
      } else if (m.kind === "focus") {
        // The card comes up whether or not it is memorized here.
        const card = opts.card ?? focusCard;
        setPhase(card ? startRun(deck, [card]) : { kind: "where" });
      } else {
        const queue = m.kind === "random" ? notHereFirst(deck.cards, here) : deck.cards;
        setPhase(queue.length ? startRun(deck, queue) : { kind: "empty", deck });
      }
    } catch (e) {
      if (mine !== seq.current) return;
      setMode(m);
      setError(humanizeActionError(e, "Couldn't load your cards"));
      setPhase({ kind: "where" });
    } finally {
      if (mine === seq.current) setLoadingPlace(null);
    }
  };

  const loadFocus = (m: Extract<Mode, { kind: "focus" }>) => {
    const mine = ++seq.current;
    const place = knownPlace(m.view);
    setFocus({ kind: "loading", id: m.id });
    // Straight to the card when the place is known, so its skeleton is the
    // session's; otherwise the card's own skeleton until the picker can say
    // which card it is asking about.
    setPhase(place ? { kind: "dealing", place } : { kind: "where" });
    const fail = (reason: FocusProblem, dance: boolean) => {
      setFocus({ kind: "error", id: m.id, reason, dance });
      setPhase({ kind: "where" });
    };
    fetchEntry(m.id).then(
      ({ entry }) => {
        if (mine !== seq.current) return;
        if (entry.createdBy !== null && entry.createdBy !== userId) return fail("not-yours", isDanceCard(entry));
        if (!canReciteEntry(entry)) return fail("empty", isDanceCard(entry));
        setFocus({ kind: "ready", card: entry });
        if (place) void deal(place, m, { auto: true, card: entry });
        else setPhase({ kind: "where" });
      },
      (e: unknown) => {
        if (mine !== seq.current) return;
        const reason = e instanceof KnowledgeEntryNotFoundError ? "gone" : isNetworkError(e) ? "offline" : "failed";
        fail(reason, isDanceView(m.view));
      }
    );
  };

  /** Starts a mode from scratch: on mount, and from FocusError (a random walk instead, or the card again). */
  const boot = (m: Mode) => {
    setMode(m);
    setError(null);
    setAutoPicked(false);
    setLoadingPlace(null);
    setLeaving(null);
    setFocus({ kind: "none" });
    if (m.kind === "focus") return loadFocus(m);
    // Classic too: it opens on What, whose place chip still changes the place
    // in one tap, so the bare page and a filtered one agree.
    const place = knownPlace(modeView(m));
    if (place) return void deal(place, m, { auto: true });
    seq.current++;
    setPhase({ kind: "where" });
  };

  // Read from location in an effect, not useSearchParams, the way the lesson
  // player reads ?lesson=: no Suspense boundary and no hydration branch. Read
  // once: a later mode change rewrites the URL with replaceState itself,
  // because a <Link> to this same route keeps this component's state and
  // would change nothing.
  useEffect(() => {
    boot(parseMode(window.location.search));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Switches mode at the place already in use, keeping the URL in step. */
  const switchTo = (m: Mode, place: string) => {
    window.history.replaceState(null, "", modeHref(m));
    void deal(place, m);
  };

  const pickPlace = (name: string) => {
    let m = mode;
    // A new place replaces "not memorized at X": that filter only ever meant
    // where the reader was. Dropping it keeps the copy, the back link and a
    // reload in step with the place actually picked.
    if (m.kind !== "classic" && viewPlace(m.view) && !placeIsFromView(m.view, name)) {
      m = { ...m, view: { ...m.view, location: "", locationMode: "" } };
      window.history.replaceState(null, "", modeHref(m));
    }
    void deal(name, m);
  };

  /**
   * Moves to a step without a fetch. A deal still in flight from the screen
   * being left ("Shuffle the rest here", then "Change place" before it lands)
   * must not land on top of it afterwards.
   */
  const settle = (next: Phase) => {
    seq.current++;
    setLoadingPlace(null);
    setPhase(next);
  };

  /** Back to Where. `done`: the step being left had everything in the view memorized at its place. */
  const changePlace = (done = false) => {
    setError(null);
    setAutoPicked(false);
    const place = phasePlace(phase);
    setLeaving(place ? { name: place, done } : null);
    settle({ kind: "where" });
  };

  const notePass = (id: string, passed: boolean, place: string) => {
    if (passed && userId) rememberPlace(userId, place);
    // Keeps "Already memorized here" right if the same card goes round again.
    setFocus((f) =>
      f.kind === "ready" && f.card.id === id ? { kind: "ready", card: withPlace(f.card, place, passed) } : f
    );
  };

  /**
   * The summary's Undo: takes the place back off the card the sitting ended
   * on, then recounts in place. A card deleted meanwhile counts as deleted.
   */
  const undoFromSummary = async () => {
    if (phase.kind !== "done" || !phase.undo || phase.undo.busy) return;
    const { mark } = phase.undo;
    const place = phase.run.deck.location.name;
    const mine = (p: Phase): p is DonePhase => p.kind === "done" && p.undo?.mark.id === mark.id;
    setPhase((p) => (mine(p) ? { ...p, undo: { mark, busy: true, failed: false } } : p));
    try {
      await unmarkDanced(mark.id, mark.memorizedAt);
      setPhase((p) => (mine(p) ? withResult(p, mark.id, "skipped") : p));
      notePass(mark.id, false, place);
      setAnnounce(`Undone. ${mark.word} is no longer memorized at ${mark.memorizedAt}.`);
    } catch (e) {
      if (e instanceof KnowledgeEntryNotFoundError) {
        markKnowledgeStale();
        setPhase((p) => (mine(p) ? withResult(p, mark.id, "deleted") : p));
        setAnnounce(`${mark.word} was deleted.`);
      } else {
        setPhase((p) => (mine(p) ? { ...p, undo: { mark, busy: false, failed: true } } : p));
      }
    }
  };

  /**
   * FocusError's way on: a random walk of the same view, which deals only
   * your own cards, so never the one that couldn't come up. After a dance
   * card it keeps to dance cards, so a Dance it tapped in the whole list
   * still ends in dancing. After someone else's card it keeps only the
   * category: the search or place that found that card can match none of
   * yours, and the button promises one of yours.
   */
  const pickAtRandom = (reason: FocusProblem, dance: boolean) => {
    const category = dance ? DANCE_CATEGORY : view.category;
    const v = reason === "not-yours" ? { ...EMPTY_VIEW, category } : { ...view, category };
    const m: Mode = { kind: "random", view: v };
    window.history.replaceState(null, "", modeHref(m));
    boot(m);
  };

  // A card deleted here, or found deleted, has no panel to go back to. Nor
  // does someone else's card offer anything to do in its panel: its Dance it
  // was in the list. Either way the way back is the view it came from.
  const focusGone =
    mode.kind === "focus" &&
    ((focus.kind === "error" && focus.reason === "gone") ||
      (phase.kind === "done" && phase.outcomes[0]?.status === "deleted"));
  const notYours = focus.kind === "error" && focus.reason === "not-yours";
  const back =
    mode.kind === "focus" && !focusGone && !notYours
      ? { href: knowledgeHref(view, mode.id), label: focusCard ? focusCard.word : "Knowledge" }
      : { href: knowledgeHref(view), label: "Knowledge" };

  const skeleton: SkeletonShape =
    mode.kind === "classic"
      ? "what"
      : (focusCard ? isDanceCard(focusCard) : isDanceView(view))
        ? "dance"
        : "typed";

  /** The step in play. Each one animates in and out as a whole (see the AnimatePresence below). */
  const content = (): ReactNode => {
    switch (phase.kind) {
      case "boot":
        return null;
      case "dealing":
        return <DealingSkeleton shape={skeleton} walk={mode.kind === "random"} />;
      case "where":
        if (focus.kind === "error") {
          const { reason, dance } = focus;
          return (
            <FocusError
              reason={reason}
              dance={dance}
              backHref={back.href}
              onRandom={() => pickAtRandom(reason, dance)}
              onRetry={() => boot(mode)}
            />
          );
        }
        if (focus.kind === "loading") {
          return (
            <div className="pt-8 md:pt-12" aria-busy="true">
              <span className="sr-only">Loading the card</span>
              <div className="h-11 w-2/3 animate-pulse rounded-xl bg-white/[0.04]" />
              <div className="mt-4 h-5 w-1/2 animate-pulse rounded-lg bg-white/[0.04]" />
            </div>
          );
        }
        return (
          <WherePicker
            userId={userId}
            onPick={pickPlace}
            loadingPlace={loadingPlace}
            error={error}
            focusCard={focusCard}
            subtitle={whereSubtitle(mode, focusCard)}
            dances={dancesOnly}
            leaving={leaving}
          />
        );
      case "what": {
        const { deck } = phase;
        return (
          <WhatPicker
            deck={deck}
            autoPicked={autoPicked}
            onChangePlace={(done) => changePlace(done)}
            onStart={(cards) => {
              // The chip pulsed here already; the session's needn't again.
              setAutoPicked(false);
              settle(startRun(deck, cards));
            }}
          />
        );
      }
      case "empty": {
        const place = phase.deck.location.name;
        return (
          <EmptyDeck
            deck={phase.deck}
            view={view}
            dances={dancesOnly}
            offerRandom={mode.kind === "deck" && !placeIsFromView(view, place)}
            busy={loadingPlace !== null}
            // Every card in the view is memorized at this place: Where says so beside it.
            onElsewhere={() => changePlace(true)}
            onRandom={() => switchTo({ kind: "random", view }, place)}
          />
        );
      }
      case "session": {
        const { run, cards, sitting } = phase;
        const place = run.deck.location.name;
        return (
          <ReciteSession
            location={place}
            cards={cards}
            autoPicked={autoPicked}
            walk={mode.kind === "random" && sitting === "walk" ? walkPosition(run) : undefined}
            onChangePlace={() => changePlace()}
            onPassChange={(id, passed) => notePass(id, passed, place)}
            onDone={(outcomes, undoable) => {
              setAutoPicked(false);
              setPhase((p) =>
                p.kind === "session"
                  ? {
                      kind: "done",
                      run: afterSitting(p.run, p.sitting, outcomes),
                      outcomes,
                      undo: undoable ? { mark: undoable, busy: false, failed: false } : undefined,
                    }
                  : p
              );
            }}
          />
        );
      }
      case "done": {
        const { run, outcomes, undo } = phase;
        const place = run.deck.location.name;
        const onUndo = () => void undoFromSummary();
        if (mode.kind === "focus" && focusCard) {
          return (
            <FocusSummary
              card={focusCard}
              view={view}
              location={place}
              outcome={outcomes[0]}
              undo={undo}
              onUndo={onUndo}
              onRetry={() => settle({ kind: "session", run, cards: [focusCard], sitting: "again" })}
              onChangePlace={() => changePlace()}
            />
          );
        }
        const random = mode.kind === "random";
        return (
          <Summary
            run={run}
            view={view}
            // A focus run always has its card; "deck" only satisfies the type.
            kind={mode.kind === "focus" ? "deck" : mode.kind}
            busy={loadingPlace !== null || !!undo?.busy}
            undo={undo}
            onUndo={onUndo}
            onAgain={(cards) =>
              settle({ kind: "session", run, cards: random ? shuffled(cards) : cards, sitting: "again" })
            }
            onContinue={() => settle({ kind: "session", run, cards: run.queue.slice(run.cursor), sitting: "walk" })}
            onDeal={() => void deal(place, mode)}
            onChangePlace={(done) => changePlace(done)}
          />
        );
      }
    }
  };

  const step = phase.kind;
  // The session has its own way out (End), and so does a skeleton shaped like
  // it: with the back link above it, the session would land 20px higher.
  const showBack = step !== "session" && !(step === "dealing" && skeleton !== "what");

  // A long Where list, or a card with its reference open on a phone, can
  // leave the page scrolled when the step changes, and the next step would
  // begin above the screen. Every step starts at the top of the page, so go
  // back there while the new one is still invisible. "instant", because
  // "auto" defers to CSS scroll-behavior.
  const stepsRef = useRef<HTMLDivElement>(null);
  const toStepTop = () => {
    if ((stepsRef.current?.getBoundingClientRect().top ?? 0) < 0) window.scrollTo({ top: 0, behavior: "instant" });
  };

  return (
    <div ref={stepsRef} className="mx-auto max-w-3xl">
      {step === "boot" && <div aria-hidden="true" className="h-5 w-24 animate-pulse rounded bg-white/[0.05]" />}
      {/* Boot renders no step at all: an empty keyed one would hold the first real step back for its whole exit. */}
      <AnimatePresence mode="wait" initial={false} onExitComplete={toStepTop}>
        {step !== "boot" && (
          <motion.div
            key={step}
            initial={reduce ? false : { y: 14, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduce ? { opacity: 0 } : { y: -10, opacity: 0 }}
            transition={{ duration: 0.32, ease: EASE_OUT_EXPO }}
          >
            {/* The back link leaves with its step: outside, it vanished the
                moment a session began and the outgoing step jumped up. */}
            {showBack && (
              <Link
                href={back.href}
                className={`-mx-2 -my-1 inline-flex max-w-full rounded-full px-2 py-1 text-sm text-gray-400 transition-colors hover:text-white ${FOCUS_RING}`}
              >
                <span className="min-w-0 truncate">&larr; {back.label}</span>
              </Link>
            )}
            {content()}
          </motion.div>
        )}
      </AnimatePresence>
      <p role="status" className="sr-only">
        {announce}
      </p>
    </div>
  );
}

/** What "Where are you?" says under its heading, for the mode that asked. */
function whereSubtitle(mode: Mode, focusCard: KnowledgeEntry | null): ReactNode {
  if (mode.kind === "focus" && focusCard) {
    return isDanceCard(focusCard) ? (
      <>
        Dancing <span className="text-white">{focusCard.word}</span>. Nailing it marks it memorized at the place
        you pick.
      </>
    ) : (
      <>
        Practicing <span className="text-white">{focusCard.word}</span>. A pass marks it memorized at the place
        you pick.
      </>
    );
  }
  if (mode.kind === "deck") {
    // The button under it says "Dance here" for a dance deck, so this says dance too.
    return (
      <>
        {isDanceView(mode.view) ? "Dancing through" : "Reciting"} your{" "}
        <span className="text-white">{deckNoun(mode.view, true)}</span>. Only the ones you haven&apos;t memorized at
        this place come up.
      </>
    );
  }
  if (mode.kind === "random") {
    return (
      <>
        Picking your <span className="text-white">{deckNoun(mode.view, true)}</span> at random, one after
        another. The ones you haven&apos;t memorized here come first.
      </>
    );
  }
  return <>Recite only brings up cards you haven&apos;t memorized at this place yet.</>;
}

/**
 * The next step's shape while the deck is fetched for a place the app picked
 * itself: the session (End, place chip, count, the strip unless a random walk
 * counts instead, and a card as tall as the kind on its way), or classic's
 * What step.
 */
function DealingSkeleton({ shape, walk }: { shape: SkeletonShape; walk: boolean }) {
  if (shape === "what") {
    return (
      <div className="pt-8 md:pt-12" aria-busy="true">
        <span className="sr-only">Dealing your cards</span>
        <div aria-hidden="true">
          <div className="h-7 w-44 animate-pulse rounded-full bg-teal-400/[0.06]" />
          <div className="mt-8 h-9 w-80 max-w-full animate-pulse rounded-xl bg-white/[0.05] md:h-11" />
          <div className="mt-4 h-5 w-[28rem] max-w-full animate-pulse rounded-lg bg-white/[0.04]" />
          <div className="mt-8 flex flex-wrap gap-2">
            {["w-32", "w-28", "w-24", "w-28"].map((w, i) => (
              <div key={i} className={`h-10 ${w} animate-pulse rounded-full bg-white/[0.04]`} />
            ))}
          </div>
          <div className="mt-10 h-12 w-40 animate-pulse rounded-full bg-white/[0.06] md:h-10" />
        </div>
      </div>
    );
  }
  // The session's own spacing (ReciteSession): it sits higher from md up, and
  // the card's top margin stands for the Undo line's slot above it.
  return (
    <div className="pt-2 md:-mt-2 md:pt-0" aria-busy="true">
      <span className="sr-only">Dealing your cards</span>
      <div aria-hidden="true" className="flex items-center justify-between gap-3">
        <div className="h-4 w-12 animate-pulse rounded bg-white/[0.05]" />
        <div className="h-7 w-36 animate-pulse rounded-full bg-teal-400/[0.06]" />
        <div className={`h-3 animate-pulse rounded bg-white/[0.05] ${walk ? "w-12" : "w-10"}`} />
      </div>
      {/* A random walk counts instead of a strip, so its skeleton has none either. */}
      {!walk && <div aria-hidden="true" className="mt-4 h-[3px] animate-pulse rounded-full bg-white/[0.05] md:mt-3" />}
      <div
        aria-hidden="true"
        className={`mx-auto mt-10 max-w-xl animate-pulse rounded-[1.25rem] border border-white/[0.06] bg-white/[0.025] md:mt-9 ${CARD_SKELETON[shape]}`}
      />
    </div>
  );
}

/**
 * The most rows of places Where's placeholder holds: past that, a short drop
 * beats a tall empty block. Rows, not places: two places share a row from sm up.
 */
const MAX_SKELETON_ROWS = 8;

function WherePicker({
  userId,
  onPick,
  loadingPlace,
  error,
  focusCard,
  subtitle,
  dances,
  leaving,
}: {
  userId: string;
  onPick: (name: string) => void;
  loadingPlace: string | null;
  error: string | null;
  focusCard: KnowledgeEntry | null;
  subtitle: ReactNode;
  /** Dance cards only: the button says what happens next, dancing. */
  dances: boolean;
  /** The place being changed away from, if any. */
  leaving: Leaving | null;
}) {
  const memorizedAt = new Set(
    (focusCard?.memorizationLocations ?? []).map((l) => l.trim().toLowerCase())
  );
  const [places, setPlaces] = useState<Place[] | null>(null);
  // How many places this device saw here last time, read once: the
  // placeholder holds about their room while the list loads.
  const [expected] = useState(() => (userId ? lastPlaceCount(userId) : null));
  const [draft, setDraft] = useState("");
  const lastRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    // Two lists, merged: the places you have practiced or recited at (most
    // recent first), then any place a card was marked at by hand that never
    // went through practice. Either failing just shortens the list.
    Promise.allSettled([listLocations(), fetchMemorizationLocations()]).then(([saved, onCards]) => {
      if (cancelled) return;
      const merged: Place[] = [];
      const seen = new Set<string>();
      const add = (name: string, lastUsedAt: string | null) => {
        const key = name.trim().toLowerCase().replace(/\s+/g, " ");
        if (!key || seen.has(key)) return;
        seen.add(key);
        merged.push({ name: name.trim(), lastUsedAt });
      };
      if (saved.status === "fulfilled") for (const l of saved.value) add(l.name, l.lastUsedAt);
      if (onCards.status === "fulfilled") for (const n of onCards.value) add(n, null);
      // Only a full answer says how long the list is.
      if (userId && saved.status === "fulfilled" && onCards.status === "fulfilled") {
        rememberPlaceCount(userId, merged.length);
      }
      setPlaces(merged);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // A sitting more than three hours after the last still asks (the place
  // decides what gets recorded), but most of the time it is the same place as
  // last time: that one is a single obvious tap, or Enter, at the top. Not
  // when changing away from it.
  const last = useMemo(() => {
    let best: (Place & { lastUsedAt: string }) | null = null;
    for (const p of places ?? []) {
      if (p.lastUsedAt && (!best || Date.parse(p.lastUsedAt) > Date.parse(best.lastUsedAt))) {
        best = { ...p, lastUsedAt: p.lastUsedAt };
      }
    }
    return best && !(leaving && samePlace(best.name, leaving.name)) ? best : null;
  }, [places, leaving]);
  // The place being left goes last: never the first thing offered, but still
  // one tap away when the change was a mistake. Listed even if the lists
  // failed to load.
  const left = leaving
    ? ((places ?? []).find((p) => samePlace(p.name, leaving.name)) ?? { name: leaving.name, lastUsedAt: null })
    : null;
  const others = [
    ...(places ?? []).filter((p) => p.name !== last?.name && p !== left),
    ...(left && places !== null ? [left] : []),
  ];
  useFocusMain(lastRef, !!last, 0);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = draft.trim();
    if (name && !loadingPlace) onPick(name);
  };

  const held = (p: Place) => memorizedAt.has(p.name.trim().toLowerCase());
  const status = (p: Place) =>
    loadingPlace === p.name
      ? "Loading…"
      : p === left && leaving?.done
        ? "All memorized here"
        : held(p)
          ? "Already memorized here"
          : p === left
            ? "Just here"
            : p.lastUsedAt
              ? `Last here ${formatRelativeTime(p.lastUsedAt)}`
              : "Marked on your cards";
  // The question is "still there?", so its answer always says when that was.
  const lastStatus = (p: Place & { lastUsedAt: string }) =>
    loadingPlace === p.name
      ? "Loading…"
      : `Last here ${formatRelativeTime(p.lastUsedAt)}${held(p) ? " · already memorized here" : ""}`;

  // The placeholder's shape: the last count this device saw, or the usual
  // shape (the "Still at" row, the label, four places) on a first visit.
  // Changing away from a place drops the "Still at" row, as the list will.
  const skeletonTiles =
    expected === null ? 4 : Math.min(MAX_SKELETON_ROWS * 2, leaving ? expected : Math.max(0, expected - 1));
  const skeletonHero = !leaving && (expected === null || expected > 0);
  // The field reads the same while the list loads and after it lands, unless
  // there turn out to be no places at all.
  const noPlaces = places === null ? expected === 0 : !last && others.length === 0;

  return (
    <section className="pt-8 md:pt-12">
      <h2 className={headingClass}>Where are you?</h2>
      <p className="mt-3 max-w-[60ch] text-[15px] leading-relaxed text-gray-400">{subtitle}</p>

      {/* One column on a phone, minmax(0, 1fr) wide: an auto track would grow
          to fit a long place name and push the page sideways, where the
          truncate below is meant to cut it short. */}
      {places === null ? (
        // Each block is as tall as what it stands for (a one-line "Still at"
        // row, the label, a place), so the field under it stays put.
        <div aria-hidden="true">
          {skeletonHero && <div className="mt-10 h-[82.5px] animate-pulse rounded-2xl bg-white/[0.05] md:h-[94.5px]" />}
          {skeletonHero && skeletonTiles > 0 && (
            <div className="mt-8 flex h-4 items-center">
              <div className="h-3 w-24 animate-pulse rounded bg-white/[0.04]" />
            </div>
          )}
          {skeletonTiles > 0 && (
            <div className={`${skeletonHero ? "mt-3" : "mt-10"} grid grid-cols-1 gap-2 sm:grid-cols-2`}>
              {Array.from({ length: skeletonTiles }).map((_, i) => (
                // One place per row on a phone, so it holds half as many places.
                <div
                  key={i}
                  className={`h-[71px] animate-pulse rounded-xl bg-white/[0.04] ${i >= MAX_SKELETON_ROWS ? "max-sm:hidden" : ""}`}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {last && (
            <button
              ref={lastRef}
              type="button"
              onClick={() => onPick(last.name)}
              onKeyDown={holdGuard}
              disabled={loadingPlace !== null}
              className={`spot group mt-10 flex w-full min-w-0 items-center justify-between gap-4 rounded-2xl border border-teal-300/25 bg-teal-400/[0.07] px-5 py-4 text-left transition-[border-color,background-color,transform] hover:border-teal-300/40 hover:bg-teal-400/[0.1] active:scale-[0.99] disabled:cursor-wait md:px-6 md:py-5 ${FOCUS_RING}`}
            >
              <span className="min-w-0">
                {/* Balanced, so a two-line place doesn't leave its last word alone ("Studio / 1?"). */}
                <span className="line-clamp-2 text-balance break-words text-xl font-semibold tracking-[-0.02em] text-white md:text-2xl">
                  Still at {last.name}?
                </span>
                <span className="mt-1 block font-mono text-[11px] text-teal-200/80">{lastStatus(last)}</span>
              </span>
              <span
                aria-hidden="true"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-black transition-transform duration-300 group-hover:translate-x-0.5"
              >
                &rarr;
              </span>
            </button>
          )}
          {others.length > 0 && (
            <>
              {last && <p className="mt-8 font-mono text-xs text-gray-400">Somewhere else</p>}
              <ul className={`${last ? "mt-3" : "mt-10"} grid grid-cols-1 gap-2 sm:grid-cols-2`}>
                {others.map((p) => {
                  const allHere = p === left && !!leaving?.done && loadingPlace !== p.name;
                  return (
                    <li key={p.name} className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onPick(p.name)}
                        disabled={loadingPlace !== null}
                        className={`spot group flex w-full items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.025] px-4 py-3.5 text-left transition-[border-color,background-color,transform] hover:border-white/15 hover:bg-white/[0.045] active:scale-[0.99] disabled:cursor-wait ${FOCUS_RING}`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] font-medium text-white">{p.name}</span>
                          {/* Everything memorized there reads in the place's teal, as on the summary that said so. */}
                          <span
                            className={`mt-0.5 block font-mono text-[11px] ${allHere ? "text-teal-200/80" : "text-gray-400"}`}
                          >
                            {status(p)}
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className="text-gray-400 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:text-white"
                        >
                          &rarr;
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}

      <form onSubmit={submit} className="mt-6 flex flex-col gap-2 sm:flex-row">
        <label htmlFor="recite-new-place" className="sr-only">
          Somewhere new
        </label>
        <input
          id="recite-new-place"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={120}
          autoComplete="off"
          placeholder={noPlaces ? "Name the place you're in" : "Somewhere new"}
          className={fieldClass}
        />
        <button type="submit" disabled={!draft.trim() || loadingPlace !== null} className={submitClass}>
          {loadingPlace && loadingPlace === draft.trim() ? "Loading…" : dances ? "Dance here" : "Recite here"}
        </button>
      </form>
      <p className="mt-2 text-xs text-gray-400">A new place is saved for next time.</p>

      {error && (
        <p role="alert" className="mt-4 text-sm text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}

function WhatPicker({
  deck,
  autoPicked,
  onChangePlace,
  onStart,
}: {
  deck: ReciteDeck;
  /** The place came from this device's last three hours: its chip pulses once, as a session's does. */
  autoPicked: boolean;
  /** `done`: every card is memorized at this place. */
  onChangePlace: (done?: boolean) => void;
  onStart: (cards: KnowledgeEntry[]) => void;
}) {
  // Empty means everything, which is what most sittings want.
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const categories = useMemo(
    () => [...deck.categories].sort((a, b) => b.remaining - a.remaining || a.category.localeCompare(b.category)),
    [deck.categories]
  );
  const remaining = deck.categories.reduce((n, c) => n + c.remaining, 0);
  const total = deck.categories.reduce((n, c) => n + c.total, 0);
  const cards = picked.size === 0 ? deck.cards : deck.cards.filter((c) => picked.has(c.category));
  // Dance cards are danced, never typed (owner request): when everything in
  // question is dance, the words say dance.
  const ownsOnlyDances = deck.categories.length > 0 && deck.categories.every(isDanceCard);
  const startsDancing = cards.length > 0 && cards.every(isDanceCard);

  const toggle = (category: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });

  const chip = (active: boolean) =>
    `inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm capitalize transition-[background-color,color,transform] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING} ${
      active
        ? "bg-white/[0.08] text-white ring-1 ring-inset ring-white/15"
        : "text-gray-400 ring-1 ring-inset ring-white/[0.08] hover:bg-white/[0.04] hover:text-white"
    }`;

  return (
    <section className="pt-8 md:pt-12">
      <PlaceChip place={deck.location.name} onChange={() => onChangePlace()} pulse={autoPicked} />

      {remaining === 0 ? (
        <div className="mt-8">
          <h2 className={headingClass}>
            {total === 0 ? "No cards to recite yet." : `All ${total} memorized here.`}
          </h2>
          <p className="mt-3 max-w-[46ch] text-[15px] leading-relaxed text-gray-400">
            {total === 0
              ? "Add a card with a definition on the Knowledge page, then come back."
              : `Every card you own is memorized at this place. ${
                  ownsOnlyDances ? "Dance" : "Recite"
                } somewhere else to keep building.`}
          </p>
          <div className="mt-8 flex flex-wrap gap-2">
            <button type="button" onClick={() => onChangePlace(total > 0)} className={primaryClass}>
              Pick another place
            </button>
          </div>
        </div>
      ) : (
        <>
          <h2 className={`mt-8 ${headingClass}`}>What should come up?</h2>
          <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-gray-400">
            <span className="text-white tabular-nums">{remaining}</span> of {total} cards aren&apos;t
            memorized here yet. Pick categories, or take everything.
          </p>

          <div className="mt-8 flex flex-wrap gap-2" role="group" aria-label="Categories">
            <button
              type="button"
              aria-pressed={picked.size === 0}
              onClick={() => setPicked(new Set())}
              className={chip(picked.size === 0)}
            >
              Everything
              <span className="font-mono text-xs tabular-nums text-gray-400">{remaining}</span>
            </button>
            {categories.map((c) => (
              <button
                key={c.category}
                type="button"
                aria-pressed={picked.has(c.category)}
                disabled={c.remaining === 0}
                onClick={() => toggle(c.category)}
                className={chip(picked.has(c.category))}
              >
                {c.category}
                <span className="font-mono text-xs normal-case tabular-nums text-gray-400">
                  {c.remaining === 0 ? "done" : c.remaining}
                </span>
              </button>
            ))}
          </div>

          <div className="mt-10 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => onStart(cards)}
              disabled={cards.length === 0}
              className={primaryClass}
            >
              {startsDancing ? "Start dancing" : "Start reciting"}
            </button>
            <p className="text-sm text-gray-400">
              <span className="tabular-nums text-white">{cards.length}</span> card{cards.length === 1 ? "" : "s"},
              shuffled
            </p>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * The teal light that comes up behind "everything here is memorized", the
 * place's own colour: on the summary that ends a sitting, and on arriving at
 * a place already done, so the news looks the same either way (and as on
 * /knowledge's DoneHere). It fades out well inside its box: lit to the
 * column's edge it showed a straight line there, and hanging past the column
 * would scroll a phone sideways. Its section is `isolate`, so -z-10 keeps it
 * behind the text.
 */
function DoneGlow() {
  const reduce = useReducedMotion() ?? false;
  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-80 bg-[radial-gradient(48%_55%_at_36%_45%,rgb(45_212_191/0.13),transparent_70%)]"
      initial={reduce ? false : { opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, transition: { duration: reduce ? 0 : 0.4 } }}
      transition={{ duration: 1.2, ease: EASE_OUT_EXPO }}
    />
  );
}

/**
 * With the glow, the button to the next place rings once, so the way on is
 * noticed. Its button needs `relative`. Nothing under reduced motion.
 */
function DoneRing() {
  const reduce = useReducedMotion() ?? false;
  if (reduce) return null;
  return (
    <motion.span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 rounded-full"
      initial={{ boxShadow: "0 0 0 0 rgba(45, 212, 191, 0.5)" }}
      animate={{ boxShadow: "0 0 0 10px rgba(45, 212, 191, 0)" }}
      transition={{ delay: 0.7, duration: 1, ease: "easeOut" }}
    />
  );
}

/**
 * A deck or random pick with nothing to bring up at this place. `matched`
 * tells the reasons apart: nothing in the view at all, everything in it
 * already memorized here, or a "memorized at X" view recited at X, which can
 * only ever be the second. Everything memorized here is the same news as the
 * summary's when a sitting finishes a place, so it looks the same: the place
 * in teal, the glow, the ring on the way on.
 */
function EmptyDeck({
  deck,
  view,
  dances,
  offerRandom,
  busy,
  onElsewhere,
  onRandom,
}: {
  deck: ReciteDeck;
  view: ViewFilter;
  dances: boolean;
  offerRandom: boolean;
  busy: boolean;
  onElsewhere: () => void;
  onRandom: () => void;
}) {
  const place = deck.location.name;
  const { matched } = deck;
  const held = heldHere(view, place);
  const allDone = matched > 0;
  const noun = (plural: boolean) => deckNoun(view, plural, place);
  // "already" for a view of the cards memorized here, which can only ever come back empty here.
  const memorized = held ? "already memorized" : "memorized";
  const at = <span className="text-teal-200">{place}</span>;
  return (
    <section className={`pt-8 md:pt-12${allDone ? " relative isolate" : ""}`}>
      {allDone && <DoneGlow />}
      <h2 className={headingClass}>
        {matched === 0 ? (
          dances ? `You have no ${deckNoun(view, true)}.` : `No ${deckNoun(view, true)} to recite.`
        ) : matched === 1 ? (
          <>
            {held ? `That ${noun(false)} is` : `Your only ${noun(false)} is`} {memorized} at {at}.
          </>
        ) : (
          <>
            {matched === 2 ? `Both ${noun(true)}` : `All ${matched} ${noun(true)}`} are {memorized} at {at}.
          </>
        )}
      </h2>
      <p className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-gray-400">
        {matched === 0
          ? dances
            ? "Only your own dance cards come up here."
            : "Recite only brings up your own cards that have something to recite."
          : held
            ? "Pick another place to keep building."
            : // A non-breaking hyphen: at 375px "long-" ended one line and "term." began the next.
              "Each new place moves a card closer to long\u2011term."}
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-2">
        {matched === 0 ? (
          <Link href={knowledgeHref(view)} className={primaryClass}>
            Back to Knowledge
          </Link>
        ) : (
          <>
            <button type="button" onClick={onElsewhere} disabled={busy} className={`${primaryClass} relative`}>
              <DoneRing />
              {dances ? "Dance somewhere else" : "Recite somewhere else"}
            </button>
            {offerRandom && (
              <button type="button" onClick={onRandom} disabled={busy} className={quietClass}>
                {busy ? "Loading…" : "Pick one at random"}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** How a summary's chips slide when an Undo reorders them: at once, with no stagger. */
const CHIP_SLIDE = { type: "spring", stiffness: 500, damping: 40 } as const;

/** One way on from a summary: a button, or a link off the page. */
interface SummaryAction {
  id: string;
  label: ReactNode;
  title?: string;
  ariaLabel?: string;
  onClick?: () => void;
  href?: string;
  /** Its own request is on the wire: it says so, and keeps the focus while it waits. */
  pending?: boolean;
  pendingLabel?: string;
}

/**
 * How a run went: what got memorized here, what came up and isn't yet (both
 * named, so "again" says which), how many are left, and the next step first.
 * It counts the whole run, not just the last sitting, so a deck picked up
 * again or a random walk taken in several goes adds up. The first button
 * takes focus shortly after the summary appears, so Enter carries on.
 *
 * A deck holds every card in the view that isn't memorized here yet (up to
 * 500). Once all of those are memorized, dealing here again would come back
 * empty, so the summary says the place is done and points at another one.
 *
 * When the sitting ended on a dance mark, a quiet Undo follows the first
 * button, and taking the mark back recounts the summary in place.
 */
function Summary({
  run,
  view,
  kind,
  busy,
  undo,
  onUndo,
  onAgain,
  onContinue,
  onDeal,
  onChangePlace,
}: {
  run: Run;
  view: ViewFilter;
  /** A random walk carries on from where it stopped; a deck shuffles the rest; classic picks again. */
  kind: "deck" | "random" | "classic";
  busy: boolean;
  undo: SummaryUndo | undefined;
  onUndo: () => void;
  /** These cards once more: the ones that came up and weren't nailed or passed. */
  onAgain: (cards: KnowledgeEntry[]) => void;
  /** The run's own order, from the first card that hasn't come up. */
  onContinue: () => void;
  /** A fresh deal here: the rest of the deck, classic's What step, or a random walk shuffled anew. */
  onDeal: () => void;
  /** `done`: every card in the view is memorized at this place. */
  onChangePlace: (done: boolean) => void;
}) {
  const reduce = useReducedMotion() ?? false;
  const [asked, setAsked] = useState<string | null>(null);
  const first = useRef<HTMLElement | null>(null);
  const setFirst = (el: HTMLElement | null) => {
    first.current = el;
  };
  useRefocusAfterUndo(undo, first);

  const random = kind === "random";
  const place = run.deck.location.name;
  const statusOf = (c: KnowledgeEntry) => run.results.get(c.id);
  const memorized = run.queue.filter((c) => statusOf(c) === "memorized");
  const notYet = run.queue.filter((c) => statusOf(c) === "skipped");
  const deleted = deletedIn(run);
  const seen = run.results.size;
  const unreached = run.queue.length - run.cursor;
  // A run of nothing but dance cards talks about dances (owner request); a
  // mixed one keeps the generic words rather than branching every line.
  const dances = run.queue.length > 0 && run.queue.every(isDanceCard);
  // Except for what wasn't nailed: a dance card's button says "Not yet", not
  // Skip, so once any dance is in the run those count as "not yet" too.
  const notYetWords = run.queue.some(isDanceCard);
  const n = memorized.length;
  const k = notYet.length;
  // What a fresh deal here would bring: the deck's cards not yet memorized or
  // deleted. A random walk deals memorized cards too, so it is never done.
  const rest = random
    ? []
    : run.deck.cards.filter((c) => {
        const s = statusOf(c);
        return s !== "memorized" && s !== "deleted";
      });
  // The server deals at most MAX_DECK cards, so a full deck may have more behind it.
  const more = !random && run.deck.cards.length >= MAX_DECK;
  const nothingLeft = !random && seen > 0 && rest.length === 0 && !more;
  // Deletions can empty the view itself, and then there is nothing to celebrate.
  const allDone = nothingLeft && run.deck.matched - deleted > 0;

  useFocusMain(first, true, 400);

  // One dance: "it", since the chip right above names it (a long title cut
  // short mid-label read as broken). The tooltip and the name a screen reader
  // hears still say which; the name starts with the words on the button, so
  // a voice command that reads them out finds it.
  const again: SummaryAction =
    dances && k === 1
      ? {
          id: "again",
          title: `Dance ${notYet[0].word} again`,
          ariaLabel: `Dance it again: ${notYet[0].word}`,
          label: "Dance it again",
          onClick: () => onAgain(notYet),
        }
      : {
          id: "again",
          label: dances
            ? `Dance those ${k} again`
            : notYetWords
              ? `Go again with the ${k} not yet`
              : `Go again with ${k} skipped`,
          onClick: () => onAgain(notYet),
        };
  const change: SummaryAction = { id: "change", label: "Change place", onClick: () => onChangePlace(false) };
  const backToKnowledge: SummaryAction = { id: "back", label: "Back to Knowledge", href: knowledgeHref(view) };
  // A fresh deal here brings every card in the view not memorized here, the
  // not-yet ones too, so the button counts them. A deck at the server's cap
  // may have more behind it, so that one doesn't count.
  const dealLabel =
    kind === "classic"
      ? "Pick more here"
      : more
        ? "Shuffle what's left here"
        : rest.length === 1
          ? dances
            ? "Dance the last one here"
            : "Recite the last one here"
          : rest.length === 2
            ? "Shuffle the 2 left here"
            : `Shuffle all ${rest.length} left here`;

  // First is primary. Never two buttons for one thing: with every card left
  // being a not-yet one, "again" is the only way to go again.
  const actions: SummaryAction[] = [];
  if (seen === 0) {
    actions.push({ id: "continue", label: "Start again", onClick: onContinue }, change);
  } else if (random) {
    const left = run.queue.length - deleted;
    if (unreached > 0) actions.push({ id: "continue", label: "Keep picking at random", onClick: onContinue });
    else if (left > k) actions.push({ id: "deal", label: "Start over", onClick: onDeal });
    if (k > 0) actions.push(again);
    if (left === 0) actions.push(backToKnowledge);
    actions.push(change);
  } else if (nothingLeft) {
    if (allDone) {
      actions.push({
        id: "change",
        label: dances ? "Dance somewhere else" : "Change place",
        onClick: () => onChangePlace(true),
      });
    } else {
      actions.push(backToKnowledge, change);
    }
  } else {
    if (k > 0) actions.push(again);
    // The rest is always the not-yet cards plus anything else: equal sizes mean the same cards.
    if (rest.length > k || more) actions.push({ id: "deal", label: dealLabel, onClick: onDeal });
    actions.push(change);
  }
  // Right after the primary, which keeps first place and the keyboard.
  if (undo) {
    actions.splice(1, 0, {
      id: "undo",
      title: `Undo ${undo.mark.word}`,
      ariaLabel: `Undo: ${undo.mark.word} memorized at ${undo.mark.memorizedAt}`,
      label: <UndoLabel word={undo.mark.word} />,
      onClick: onUndo,
      pending: undo.busy,
      pendingLabel: "Undoing…",
    });
  }

  // A deleted card has left the run, so it is not among what came up: what
  // came up and what is left add up to the count the session showed. "Left",
  // not "not reached": a card ended on unanswered was on screen, but it is
  // still to do.
  const cameUp = seen - deleted;
  const counts = [
    cameUp === 0
      ? null
      : dances
        ? `${cameUp} ${cameUp === 1 ? "dance" : "dances"} came up`
        : `${cameUp} card${cameUp === 1 ? "" : "s"} seen`,
    k > 0 ? (notYetWords ? `${k} not yet` : `${k} skipped`) : null,
    unreached > 0 ? `${unreached} left` : null,
    deleted > 0 ? `${deleted} deleted` : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <section className="relative isolate pt-8 md:pt-12">
      {/* The whole place done: the glow comes up behind the news and the
          next place's button rings once. An Undo that takes the last mark
          back dims it again. */}
      <AnimatePresence>{allDone && <DoneGlow key="glow" />}</AnimatePresence>
      {!allDone && <p className="font-mono text-xs text-gray-400">At {place}</p>}
      <h2 className={`${allDone ? "" : "mt-3 "}${headingClass}`}>
        {seen === 0 ? (
          dances ? (
            "Ended before the first dance."
          ) : (
            "Ended before the first card."
          )
        ) : allDone ? (
          <>
            Every {deckNoun(view, false, place)} is memorized at <span className="text-teal-200">{place}</span>.
          </>
        ) : n === 0 ? (
          "Nothing new memorized this time."
        ) : dances ? (
          `${n} ${n === 1 ? "dance" : "dances"} memorized here.`
        ) : (
          `${n} memorized here.`
        )}
      </h2>
      <p className="mt-3 max-w-[60ch] text-[15px] leading-relaxed text-gray-400">
        {seen === 0 ? "Nothing was recorded." : `${counts}.`}
        {allDone && <> Each new place moves a card closer to long{"\u2011"}term.</>}
      </p>

      {seen > 0 && n + k > 0 && (
        <ul aria-label={dances ? "Dances that came up" : "Cards that came up"} className="mt-8 flex flex-wrap gap-2">
          {[...memorized, ...notYet].map((c, i) => {
            const held = i < n;
            return (
              <motion.li
                key={c.id}
                // An undone mark moves its card from memorized to not yet: the
                // chips slide into their new places rather than jump.
                layout={reduce ? false : "position"}
                initial={reduce ? false : held ? { opacity: 0, y: 6, scale: 0.9 } : { opacity: 0 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{
                  delay: 0.12 + Math.min(i, 12) * 0.05,
                  ...(held ? { type: "spring", stiffness: 420, damping: 26 } : { duration: 0.3 }),
                  layout: CHIP_SLIDE,
                }}
                className={`inline-flex min-w-0 max-w-full items-center gap-2 rounded-full py-1.5 pl-3 pr-3.5 text-sm ring-1 ring-inset ${
                  held ? "bg-teal-400/[0.08] text-teal-100 ring-teal-300/20" : "text-gray-400 ring-white/10"
                }`}
              >
                {/* Filled for memorized here, hollow for not yet: the colour isn't the only tell. */}
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${held ? "bg-teal-300" : "ring-1 ring-inset ring-gray-400"}`}
                />
                <span className="min-w-0 truncate">{c.word}</span>
                <span className="sr-only">{held ? ", memorized here" : notYetWords ? ", not yet" : ", skipped"}</span>
              </motion.li>
            );
          })}
        </ul>
      )}

      <div className="mt-10 flex flex-wrap items-center gap-2">
        {actions.map((a, i) => {
          const className = `${i === 0 ? primaryClass : quietClass}${allDone && i === 0 ? " relative" : ""}`;
          // An action with a request of its own keeps its focus while anything
          // is on the wire (aria-disabled): disabling the focused button would
          // drop the keyboard to the page.
          const own = a.pendingLabel !== undefined;
          if (a.href) {
            return (
              <Link
                key={a.id}
                ref={i === 0 ? setFirst : undefined}
                href={a.href}
                onKeyDown={i === 0 ? holdGuard : undefined}
                className={className}
              >
                {a.label}
              </Link>
            );
          }
          return (
            <button
              key={a.id}
              ref={i === 0 ? setFirst : undefined}
              type="button"
              title={a.title}
              aria-label={a.pending ? undefined : a.ariaLabel}
              onClick={() => {
                if (own && busy) return;
                setAsked(a.id);
                a.onClick?.();
              }}
              onKeyDown={i === 0 ? holdGuard : undefined}
              disabled={own ? undefined : busy}
              aria-disabled={own && busy ? true : undefined}
              className={className}
            >
              {allDone && i === 0 && <DoneRing />}
              {a.pending ? a.pendingLabel : busy && asked === a.id ? "Loading…" : a.label}
            </button>
          );
        })}
      </div>
      {undo?.failed && <UndoFailed />}
    </section>
  );
}

function UndoFailed() {
  return (
    <p role="alert" className="mt-4 text-sm text-red-300">
      Couldn&apos;t undo that. Try again.
    </p>
  );
}

/** The summary's Undo label: the card's name cut short rather than the row widened. */
function UndoLabel({ word }: { word: string }) {
  return (
    <>
      <span className="shrink-0">Undo&nbsp;</span>
      <span className="min-w-0 max-w-[24ch] truncate">{word}</span>
    </>
  );
}

/**
 * A card that can't come up, why, and the way on: another card at random, so
 * the sitting goes on, or back to Knowledge. A card that failed to load is
 * tried again instead.
 */
function FocusError({
  reason,
  dance,
  backHref,
  onRandom,
  onRetry,
}: {
  reason: FocusProblem;
  /** A dance card, so the words say dance. */
  dance: boolean;
  backHref: string;
  onRandom: () => void;
  onRetry: () => void;
}) {
  const words: Record<FocusProblem, { heading: string; detail: string }> = {
    "not-yours": {
      heading: "That's someone else's card.",
      detail: dance ? "Only your own cards can be danced." : "Only your own cards can be recited.",
    },
    // Only a typed card can be empty: a dance card needs no definition.
    empty: { heading: "Can't recite this card.", detail: "It has no definition yet." },
    gone: { heading: "That card no longer exists.", detail: "It may have been deleted." },
    offline: { heading: "Couldn't load that card.", detail: "Check your connection, then try again." },
    failed: { heading: "Couldn't load that card.", detail: "Try again in a moment." },
  };
  const { heading, detail } = words[reason];
  return (
    <section className="pt-8 md:pt-12">
      <h2 className={headingClass}>{heading}</h2>
      <p role="alert" className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-gray-400">
        {detail}
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-2">
        {/* The way on is a button, not a Link: a Link to this same route keeps the page's state, so it did nothing. */}
        {reason === "offline" || reason === "failed" ? (
          <button type="button" onClick={onRetry} className={primaryClass}>
            Try again
          </button>
        ) : (
          <button type="button" onClick={onRandom} className={primaryClass}>
            {reason === "not-yours" ? "Pick one of yours at random" : "Pick one at random"}
          </button>
        )}
        <Link href={backHref} className={quietClass}>
          Back to Knowledge
        </Link>
      </div>
    </section>
  );
}

/**
 * How a single-card practice went, with the way back to that card. A mark
 * made here can still be taken back: a quiet Undo after the main button, and
 * the summary turns to "not memorized here yet" once it lands.
 */
function FocusSummary({
  card,
  view,
  location,
  outcome,
  undo,
  onUndo,
  onRetry,
  onChangePlace,
}: {
  card: KnowledgeEntry;
  view: ViewFilter;
  location: string;
  outcome: ReciteOutcome | undefined;
  undo: SummaryUndo | undefined;
  onUndo: () => void;
  onRetry: () => void;
  onChangePlace: () => void;
}) {
  const status = outcome?.status;
  const undoing = !!undo?.busy;
  // The first button takes the keyboard, as on the deck summary, so Enter tries again.
  const main = useRef<HTMLElement | null>(null);
  const setMain = (el: HTMLElement | null) => {
    main.current = el;
  };
  useFocusMain(main, true, 400);
  useRefocusAfterUndo(undo, main);
  const deleted = status === "deleted";
  return (
    <section className="pt-8 md:pt-12">
      {/* A deleted card is memorized nowhere, so no place heads its news. */}
      {!deleted && <p className="font-mono text-xs text-gray-400">At {location}</p>}
      <h2 className={`${deleted ? "" : "mt-3 "}${headingClass}`}>
        {status === "memorized" ? (
          <>{card.word} is memorized here.</>
        ) : deleted ? (
          <>{card.word} was deleted.</>
        ) : isMemorizedAt(card, location) ? (
          // Not yet writes nothing, so a card memorized here before still is.
          <>{card.word} is still memorized here.</>
        ) : (
          <>{card.word} isn&apos;t memorized here yet.</>
        )}
      </h2>
      <div className="mt-10 flex flex-wrap items-center gap-2">
        {deleted ? (
          <Link ref={setMain} href={knowledgeHref(view)} onKeyDown={holdGuard} className={primaryClass}>
            Back to Knowledge
          </Link>
        ) : (
          <>
            {status !== "memorized" && (
              <button ref={setMain} type="button" onClick={onRetry} onKeyDown={holdGuard} className={primaryClass}>
                Try again
              </button>
            )}
            <Link
              ref={status === "memorized" ? setMain : undefined}
              href={knowledgeHref(view, card.id)}
              onKeyDown={status === "memorized" ? holdGuard : undefined}
              className={status === "memorized" ? primaryClass : quietClass}
            >
              Back to the card
            </Link>
            {undo && (
              // aria-disabled, not disabled, while it waits: it has the
              // keyboard, and a disabled button would drop it to the page.
              <button
                type="button"
                title={`Undo ${undo.mark.word}`}
                aria-label={undoing ? undefined : `Undo: ${undo.mark.word} memorized at ${undo.mark.memorizedAt}`}
                aria-disabled={undoing || undefined}
                onClick={() => {
                  if (!undoing) onUndo();
                }}
                className={quietClass}
              >
                {undoing ? "Undoing…" : <UndoLabel word={undo.mark.word} />}
              </button>
            )}
            <button type="button" onClick={onChangePlace} disabled={undoing} className={quietClass}>
              Change place
            </button>
          </>
        )}
      </div>
      {undo?.failed && <UndoFailed />}
    </section>
  );
}
