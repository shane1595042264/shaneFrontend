"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import Link from "@/components/transition-link";
import { useAuth } from "@/lib/auth-context";
import { useHydrated } from "@/lib/use-hydrated";
import { useTransitionRouter as useRouter } from "@/lib/view-transition";
import { hasViewFilter, reciteHref, viewNoun, type ViewFilter } from "@/lib/knowledge-filter";
import { FOCUS_RING, FOCUS_RING_OFFSET } from "./focus-ring";

/**
 * Why Recite is not offered for the list on screen, if it isn't:
 *  - "not-yours": none of it is yours.
 *  - "nothing-to-recite": none of yours has anything to recite.
 *  - "all-memorized": a "not memorized at X" list with none of yours left in
 *    it, while you do have cards in this view memorized at X. You are done at
 *    X, which is news to celebrate, not a block.
 *  - "checking": the same list while the browser is still finding out which
 *    of the last two it is.
 * null when it is offered, and also before hydration and for signed-out
 * visitors, who get the recite page's own sign-in screen instead.
 */
export type ReciteBlock = null | "not-yours" | "nothing-to-recite" | "all-memorized" | "checking";

const BLOCK_REASON: Record<"not-yours" | "nothing-to-recite", string> = {
  "not-yours": "Nothing here is yours to recite.",
  "nothing-to-recite": "Nothing here has a definition to recite yet.",
};

/** The count line. Both links point at it, so a screen reader hears "Recite these, 7 dance cards". */
const SCOPE_ID = "knowledge-deck-scope";

/**
 * The bar's quiet pill ("Pick one at random"), shared by the empty states
 * under it so every way on from the list looks like one set.
 */
export const QUIET_PILL = `inline-flex h-11 shrink-0 items-center justify-center rounded-full px-3 text-sm text-gray-300 ring-1 ring-inset ring-white/10 transition-[background-color,color,opacity,transform] hover:bg-white/[0.06] hover:text-white active:scale-[0.98] sm:h-10 sm:px-4 ${FOCUS_RING}`;

/**
 * What a "not memorized at X" view with none of your cards left in it says:
 * you are done at X. The view's own place clause is left out, since the
 * sentence names the place ("All your dance cards are memorized at Mirra",
 * not "...not memorized at Mirra are memorized at Mirra"). `yours` is how
 * many of yours in the view are memorized there, when known.
 */
export function allMemorizedLine(view: ViewFilter, yours?: number): string {
  const noun = (plural: boolean) => viewNoun({ ...view, location: "", locationMode: "" }, plural);
  return yours === 1
    ? `Your only ${noun(false)} is memorized at ${view.location}.`
    : `All your ${noun(true)} are memorized at ${view.location}.`;
}

type Pill = "random" | "recite";

/** A click the browser keeps for itself: a new tab or a new window. */
function isModifiedClick(e: MouseEvent) {
  return e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
}

/**
 * The bar directly above the cards: how many there are, and the ways to act
 * on exactly those (owner request). Recite used to sit beside the note
 * composer, where it read as acting on the note being typed; it acts on the
 * cards, so it sits with them. Edit moved here from the end of the filter row
 * for the same reason, and because there it wrapped onto a line of its own
 * above this bar whenever the filters filled the row.
 *
 * `view` is the filter that produced the list on screen, not the one being
 * typed or loaded, so the words and both hrefs always describe the cards the
 * reader is looking at. A click that lands while a newer list loads (`busy`)
 * is held, with "Loading…" on the pill, and carried out against the new list
 * the moment it lands: the reader asked for the new list, and the old one is
 * about to leave the screen.
 *
 * `pending` covers the one stretch that rule can't: a deep link's first
 * paint. The page is prerendered without its query string, so a
 * ?category=dance link first paints the unfiltered list, and the bar would
 * name and link that list ("21 cards", "Recite") before swapping. Until the
 * URL's own list is on screen the bar holds its place with empty boxes of the
 * same size instead, and says nothing.
 */
export function DeckBar({
  count,
  ownCount,
  view,
  pending,
  busy,
  failed,
  editMode,
  canEdit,
  onToggleEdit,
  block,
  yoursDone,
  onOpenRandom,
}: {
  /** entries.length: the list on screen. */
  count: number;
  /** How many of those are yours. null before hydration and when signed out. */
  ownCount: number | null;
  /** The filter that produced that list (the browser's loadedFilter). */
  view: ViewFilter;
  /**
   * The list on screen may not be the one the page's URL asked for yet: true
   * from the prerender until it is, and never again after.
   */
  pending: boolean;
  /** A newer list is in flight. */
  busy: boolean;
  /** The last load failed, so the list on screen is not the one asked for. */
  failed: boolean;
  editMode: boolean;
  /**
   * Some cards on screen are yours (so only after hydration): edit mode can
   * select nothing else, so Edit shows only then.
   */
  canEdit: boolean;
  onToggleEdit: () => void;
  /** Computed by the browser, and only after hydration. */
  block: ReciteBlock;
  /** With block "all-memorized": how many of yours in the view are memorized at its place. */
  yoursDone?: number;
  /** Opens a uniformly random visible card's detail panel. */
  onOpenRandom: () => void;
}) {
  // /knowledge is prerendered signed out, so nothing below may branch the
  // markup on auth in the hydration render (SHAN-492). The handlers read auth
  // at click time, the way PracticeButton does, and the one label that
  // depends on it waits for `hydrated`.
  const { user, loading } = useAuth();
  const hydrated = useHydrated();
  const router = useRouter();
  const reduce = useReducedMotion() ?? false;
  const [queued, setQueued] = useState<Pill | null>(null);
  // Mounted pending, as every page load is: the real bar fades in over the
  // boxes when it comes, rather than cutting to it.
  const [revealed] = useState(pending);
  const showActions = !editMode && count > 0;

  // Signed out, or nothing here to recite: a random card's panel is still a
  // useful answer to "pick one at random", where the recite page would only
  // dead-end on a sign-in screen or an empty deck. While auth is still
  // settling the link goes through, and the recite page's AuthGate decides.
  const randomOpensPanel = !loading && (!user || block !== null);

  // Signed-out visitors learn what Recite needs before they click it. The
  // recite page signs them in where they land, with no redirect, so the link
  // still goes there and they come out of sign-in on this view's deck.
  const signedOut = hydrated && !loading && !user;
  const reciteLabel = signedOut ? "Sign in to recite" : hasViewFilter(view) ? "Recite these" : "Recite";

  // A held click, carried out once the new list (and, for a "not memorized
  // at X" list, the check behind `block`) has landed, exactly as a click on
  // that list would have been. It is dropped instead when the load failed or
  // the pressed pill is no longer on screen for the new list.
  useEffect(() => {
    if (!queued || busy || block === "checking") return;
    setQueued(null);
    if (failed || editMode || count === 0) return;
    if (queued === "recite") {
      if (block === null) router.push(reciteHref(view));
      return;
    }
    if (block === "all-memorized") return;
    if (randomOpensPanel) onOpenRandom();
    else router.push(reciteHref(view, { random: true }));
  }, [queued, busy, block, failed, editMode, count, view, randomOpensPanel, onOpenRandom, router]);

  function onRandomClick(e: MouseEvent<HTMLAnchorElement>) {
    if (isModifiedClick(e)) return;
    if (busy) {
      e.preventDefault();
      setQueued("random");
      return;
    }
    if (randomOpensPanel) {
      e.preventDefault();
      onOpenRandom();
    }
  }

  function onReciteClick(e: MouseEvent<HTMLAnchorElement>) {
    if (isModifiedClick(e)) return;
    if (busy) {
      e.preventDefault();
      setQueued("recite");
    }
  }

  // The pill being held keeps full strength; the rest dim with the grid
  // while the new list loads.
  const dim = (pill: Pill) => (busy && queued !== pill ? "opacity-50" : "");

  const actionsLayout =
    block === "checking" || block === "all-memorized"
      ? // Text only, so it may shrink and wrap beside a long count line.
        "flex items-center sm:min-w-0"
      : block
        ? "grid grid-cols-1 gap-2 sm:flex sm:shrink-0 sm:items-center"
        : // Two equal columns below 640px: at 375px each is ~160px, and the
          // longer label ("Pick one at random", ~124px at 14px Geist) fits
          // with px-3 once the die is hidden. Below 360px a column can't hold
          // it on one line, so the pills stack instead of wrapping inside.
          "grid grid-cols-2 gap-2 max-[360px]:grid-cols-1 sm:flex sm:shrink-0 sm:items-center";

  if (pending) return <DeckBarPlaceholder still={failed} />;

  return (
    // Below 640px the count shares its line with Edit and the pills get a row
    // of their own; from 640px it is one row, count on the left. The first
    // row is Edit's height even without it, so Edit arriving after hydration
    // moves nothing, and the count's pt-1.5 centres its first line on Edit
    // however many lines a long place name wraps it to.
    <motion.div
      initial={revealed && !reduce ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className="grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(2rem,auto)] items-start gap-3 sm:flex sm:items-center"
    >
      {/* A live region from its first count on, which is not announced
          itself: only a change of list is news. */}
      <p
        id={SCOPE_ID}
        aria-live="polite"
        className="min-w-0 pt-1.5 text-[13px] leading-5 text-gray-400 [overflow-wrap:anywhere] sm:mr-auto sm:pt-0"
      >
        <span className="font-mono tabular-nums text-white">{count}</span>{" "}
        {viewNoun(view, count !== 1)}
        {/* Recite deals only your own cards, so once some on screen are
            someone else's the deck is smaller than the count; this says by
            how much before Recite shows it. */}
        {ownCount !== null && ownCount > 0 && ownCount < count && (
          <>
            <span aria-hidden="true"> · </span>
            <span className="sr-only">, </span>
            <span className="font-mono tabular-nums text-gray-300">{ownCount}</span> yours
          </>
        )}
        {editMode && <span className="ml-3">(click to select, shift-click for range)</span>}
      </p>

      {(editMode || canEdit) && (
        <button
          type="button"
          onClick={onToggleEdit}
          title={editMode ? undefined : "Edit (select multiple)"}
          className={`inline-flex h-8 items-center justify-self-end rounded-full px-3 text-[13px] transition-colors sm:h-10 ${FOCUS_RING} ${
            editMode
              ? "text-white ring-1 ring-inset ring-white/15 hover:bg-white/[0.06] sm:px-4"
              : "text-gray-400 hover:bg-white/[0.06] hover:text-white"
          }`}
        >
          {editMode ? "Done" : "Edit"}
        </button>
      )}

      {showActions && (
        // min-h keeps the row the pills' height while `block` is "checking"
        // and in the all-memorized state, so neither moves the grid.
        <div className={`col-span-2 min-h-11 sm:min-h-10 ${actionsLayout}`}>
          {block === "checking" ? null : block === "all-memorized" ? (
            <AllMemorized>{allMemorizedLine(view, yoursDone)}</AllMemorized>
          ) : (
            <>
              <Link
                href={reciteHref(view, { random: true })}
                onClick={onRandomClick}
                aria-describedby={SCOPE_ID}
                aria-busy={queued === "random" || undefined}
                className={`${QUIET_PILL} ${dim("random")}`}
              >
                <PillLabel held={queued === "random"}>
                  <DieIcon />
                  Pick one at random
                </PillLabel>
              </Link>
              {block ? (
                <p className="text-[13px] text-gray-400 sm:order-first">{BLOCK_REASON[block]}</p>
              ) : (
                <Link
                  href={reciteHref(view)}
                  onClick={onReciteClick}
                  aria-describedby={SCOPE_ID}
                  aria-busy={queued === "recite" || undefined}
                  className={`inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-white px-3 text-sm font-medium text-black transition-[background-color,opacity,transform] hover:bg-gray-200 active:scale-[0.98] sm:h-10 sm:px-5 ${FOCUS_RING} ${FOCUS_RING_OFFSET} ${dim("recite")}`}
                >
                  <PillLabel held={queued === "recite"}>
                    {reciteLabel}
                    <span aria-hidden="true">&rarr;</span>
                  </PillLabel>
                </Link>
              )}
            </>
          )}
        </div>
      )}
    </motion.div>
  );
}

/**
 * The bar's place, held while the list on screen may not be the URL's: the
 * count line and the two pills as empty boxes of their sizes, the same boxes
 * app/knowledge/loading.tsx draws, so a client navigation's skeleton, the
 * prerender and the hydrated page agree. Below 640px they are exactly the
 * bar's size; above it the pills' real widths depend on their labels, which
 * this must not state. `still` drops the pulse once the load has failed, so
 * the boxes don't promise a list that isn't coming.
 */
export function DeckBarPlaceholder({ still = false }: { still?: boolean }) {
  const pulse = still ? "" : "motion-safe:animate-pulse";
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(2rem,auto)] items-center gap-3 sm:flex sm:justify-between"
    >
      <div className={`h-4 w-32 rounded bg-white/[0.05] ${pulse}`} />
      <div className="col-span-2 grid grid-cols-2 gap-2 max-[360px]:grid-cols-1 sm:flex">
        <div className={`h-11 rounded-full bg-white/[0.05] sm:h-10 sm:w-[179px] ${pulse}`} />
        <div className={`h-11 rounded-full bg-white/[0.08] sm:h-10 sm:w-[104px] ${pulse}`} />
      </div>
    </div>
  );
}

/**
 * A pill's label, or "Loading…" in its place while the pill's click is held.
 * Both sit in one grid cell, with the label kept (invisible) underneath, so
 * the pill holds its width and nothing beside it moves.
 */
function PillLabel({ held, children }: { held: boolean; children: ReactNode }) {
  return (
    <span className="grid place-items-center">
      <span className={`inline-flex items-center gap-2 [grid-area:1/1] ${held ? "invisible" : ""}`}>
        {children}
      </span>
      {held && <span className="[grid-area:1/1] motion-safe:animate-pulse">Loading…</span>}
    </span>
  );
}

/**
 * The done state for a "not memorized at X" list, in the teal recite and the
 * cards use for memorized. The dot pops once as it arrives, the same pop the
 * memory meter gives a new place; reduced motion gets it still. "lg" is the
 * empty list's headline, in place of "No entries match".
 */
export function AllMemorized({ size = "sm", children }: { size?: "sm" | "lg"; children: ReactNode }) {
  const reduce = useReducedMotion() ?? false;
  const lg = size === "lg";
  return (
    <motion.p
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className={`flex min-w-0 items-start text-teal-200 [overflow-wrap:anywhere] ${
        lg ? "gap-2.5 text-left text-lg leading-7" : "gap-2 text-[13px] leading-5"
      }`}
    >
      {/* The dot is centred on the first line (mt-[7px] on 20px, mt-[10px]
          on 28px), so a long place name wraps under the text rather than
          beside the dot. */}
      <motion.span
        aria-hidden="true"
        initial={reduce ? false : { scale: 0.4 }}
        animate={{ scale: reduce ? 1 : [0.4, 1.25, 1] }}
        transition={{ duration: 0.45, ease: "easeOut" }}
        className={`shrink-0 rounded-full bg-teal-300 ${lg ? "mt-[10px] h-2 w-2" : "mt-[7px] h-1.5 w-1.5"}`}
      />
      <span className="min-w-0">{children}</span>
    </motion.p>
  );
}

/**
 * A die showing three. Static on purpose: the card that comes up is the
 * payoff, not the button. Hidden below 640px so the label fits its column.
 */
function DieIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="hidden shrink-0 sm:block"
    >
      <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3.25" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="5.25" cy="5.25" r="1.15" fill="currentColor" />
      <circle cx="8" cy="8" r="1.15" fill="currentColor" />
      <circle cx="10.75" cy="10.75" r="1.15" fill="currentColor" />
    </svg>
  );
}
