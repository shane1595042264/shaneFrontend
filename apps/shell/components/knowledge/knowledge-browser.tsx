"use client";

import { useEffect, useLayoutEffect, useState, useCallback, useRef, useMemo } from "react";
import { motion, useReducedMotion } from "framer-motion";
import Link from "@/components/transition-link";
import {
  fetchAllEntries,
  fetchLabels,
  fetchLanguages,
  fetchCategories,
  fetchMemorizationLocations,
  submitNote,
  createEntry,
  deleteEntry,
  bulkDeleteEntries,
  canReciteEntry,
  isDanceCard,
  takeKnowledgeStale,
  type KnowledgeEntry,
} from "@/lib/knowledge-api";
import {
  EMPTY_FILTER,
  EMPTY_VIEW,
  MAX_SEARCH_LEN,
  parseFilter,
  reciteHref,
  sameView,
  type Filter,
  type LocationMode,
  type ViewFilter,
} from "@/lib/knowledge-filter";
import { useAuth } from "@/lib/auth-context";
import { useHydrated } from "@/lib/use-hydrated";
import { NoteInput, type QuickAddInput } from "@/components/knowledge/note-input";
import { CategoryTabs } from "@/components/knowledge/category-tabs";
import {
  AllMemorized,
  DeckBar,
  DeckBarPlaceholder,
  QUIET_PILL,
  allMemorizedLine,
  type ReciteBlock,
} from "@/components/knowledge/deck-bar";
import { FOCUS_RING, FOCUS_RING_OFFSET } from "@/components/knowledge/focus-ring";
import { EntryCard } from "@/components/knowledge/entry-card";
import { EntryDetail } from "@/components/knowledge/entry-detail";
import { LoadError } from "@/components/load-error";
import { humanizeActionError } from "@/lib/humanize-error";
import { PracticeButton } from "@/components/practice/practice-button";
import { ProgressChip } from "@/components/practice/progress-chip";
import { listPracticeableItems, type PracticeableItem } from "@/lib/api/practice";

/**
 * SHAN-499: the filter state lives in the URL so a filtered view can be
 * shared, bookmarked and backed out of. The parsing rules (caps, the uuid
 * check) live in lib/knowledge-filter.ts, shared with /knowledge/recite so a
 * round trip between the two pages loses nothing.
 *
 * Read from `window.location` rather than `useSearchParams()`, for the same
 * reason blog-index.tsx (SHAN-493) and courses/catalog.tsx (SHAN-498) do:
 * `useSearchParams()` in a client component forces the nearest Suspense
 * boundary to render its fallback during prerender. The native history API
 * leaves the prerender alone.
 */
function readFilter(): Filter {
  if (typeof window === "undefined") return EMPTY_FILTER;
  return parseFilter(window.location.search);
}

/** Rewrites the view params in place, leaving any others alone. */
function writeFilter(filter: Filter, mode: "push" | "replace") {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of [
    ["category", filter.category],
    ["location", filter.location],
    ["locationMode", filter.locationMode],
    ["q", filter.q.trim()],
    ["entry", filter.entry],
  ] as const) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const qs = params.toString();
  const url = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  // Re-picking the active tab (or clearing an already-clear filter) would
  // otherwise stack identical entries and make Back look broken.
  if (url === `${window.location.pathname}${window.location.search}`) return;
  if (mode === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

export function KnowledgeBrowser({
  initialEntries,
  initialCategories,
  initialLocations,
}: {
  initialEntries: KnowledgeEntry[] | null;
  /**
   * The filter row's options, prerendered with the list so the category pills
   * and the place pair are in the first paint rather than popping in (and
   * pushing the cards down) once the browser has fetched them. null when the
   * server's fetch failed: the row then fills in after mount, as before.
   */
  initialCategories: string[] | null;
  initialLocations: string[] | null;
}) {
  const { user, loading: authLoading } = useAuth();
  // SHAN-509: the page is server-rendered now, so the delete X on each card and
  // the Edit button's enabled state are prerendered as signed-out — the server
  // cannot know who is asking. Gating on `useAuth().user` alone would render
  // them during this component's own hydration pass and throw React #418
  // (SHAN-492); `useHydrated` is false until the commit after that.
  const hydrated = useHydrated();
  const currentUserId = hydrated ? user?.id ?? null : null;

  const [entries, setEntries] = useState<KnowledgeEntry[]>(initialEntries ?? []);
  const [categories, setCategories] = useState<string[]>(initialCategories ?? []);
  const [languages, setLanguages] = useState<string[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [locations, setLocations] = useState<string[]>(initialLocations ?? []);

  // SHAN-509: the filters deliberately do NOT seed from the URL any more.
  // SHAN-499 could read `window.location` straight into state because the first
  // paint was the skeleton on both sides of hydration, so no markup depended on
  // it. Now that the server renders the real list, the search box's value, the
  // active CategoryTabs pill, the location <select> and the EntryDetail panel
  // all depend on a query string the server never saw. The URL is applied in a
  // layout effect below instead, one commit later.
  const [selectedCategory, setSelectedCategory] = useState("");
  // SHAN-485: browse by the memorization locations recorded under SHAN-339.
  const [selectedLocation, setSelectedLocation] = useState("");
  const [locationMode, setLocationMode] = useState<LocationMode>("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  // The filter that produced `entries`, as opposed to the one being typed or
  // still loading. The DeckBar describes and links to the list actually on
  // screen, so it reads this. It starts empty, as the list the server seeds is
  // the unfiltered one; a deep link's filter lands with its own load.
  const [loadedFilter, setLoadedFilter] = useState<ViewFilter>(EMPTY_VIEW);
  // The first paint is that unfiltered seed whatever the URL says, so a deep
  // link (?category=dance, a bookmark, recite's "← Knowledge") shows a list it
  // did not ask for until its own lands. `settled` turns true once the list on
  // screen is the URL's and auth has said whose cards are whose; until then
  // the DeckBar holds its place rather than name and link the wrong list
  // ("21 cards", "Recite"). One way: later filter changes keep the bar's own
  // busy state. `urlRead` keeps the hydration render, whose filters are still
  // the empty ones, from passing for a deep link's settled list.
  const [urlRead, setUrlRead] = useState(false);
  const [settled, setSettled] = useState(false);
  const [adding, setAdding] = useState(false);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [metaError, setMetaError] = useState(false);
  const [loading, setLoading] = useState(initialEntries === null);
  const [notification, setNotification] = useState<{
    message: string;
    type: "error" | "success";
  } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const [editMode, setEditMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const lastClickedIndexRef = useRef<number | null>(null);

  const [practiceMap, setPracticeMap] = useState<Map<string, PracticeableItem>>(new Map());
  // SHAN-644: a failed load used to be swallowed, which dropped every card's
  // strike and Solidified chip and read as a deck nobody had practiced.
  const [practiceError, setPracticeError] = useState(false);
  const [practiceAttempt, setPracticeAttempt] = useState(0);
  useEffect(() => {
    if (!user) {
      setPracticeMap(new Map());
      setPracticeError(false);
      return;
    }
    let cancelled = false;
    setPracticeError(false);
    listPracticeableItems(null, true)
      .then((arr) => {
        if (!cancelled) setPracticeMap(new Map(arr.map((it) => [it.itemId, it])));
      })
      .catch(() => {
        if (!cancelled) setPracticeError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [user, practiceAttempt]);

  const abortRef = useRef<AbortController | null>(null);
  const hasLoaded = useRef(initialEntries !== null);
  // Suppresses only the FIRST run of the load effect, and only when the server
  // already seeded the same unfiltered list the mount fetch would have asked
  // for. Every later run — a tab click, a search, the URL applied below — must
  // still fetch.
  const skipInitialLoad = useRef(initialEntries !== null);
  // True while the open entry owns a history entry this session pushed. A cold
  // load of a shared ?entry= link does not, which is what closeEntry keys off.
  const pushedEntryRef = useRef(false);
  // The place half of the location filter, which "Pick another place" opens.
  const placeSelectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Applies a filter that did not come from typing — a click, a clear button or
  // Back. `debouncedSearch` is set directly rather than left to the effect
  // above so the grid reloads at once instead of after another 300ms.
  const applyFilter = useCallback((next: Filter) => {
    setSelectedCategory(next.category);
    setSelectedLocation(next.location);
    setLocationMode(next.locationMode);
    setSearch(next.q);
    setDebouncedSearch(next.q);
    setSelectedEntryId(next.entry || null);
    // Once the entry is gone from the URL, the history entry we pushed for it
    // has been popped too, so closing must not try to pop it a second time.
    if (!next.entry) pushedEntryRef.current = false;
  }, []);

  // Same, plus a history entry. Every filter control except the search input
  // goes through this: each one is a destination worth a Back entry.
  const commitFilter = useCallback(
    (next: Filter) => {
      applyFilter(next);
      writeFilter(next, "push");
    },
    [applyFilter]
  );

  // Opening an entry is a destination: it gets its own history entry, so the
  // panel can be linked to and Back closes it.
  const openEntry = useCallback(
    (id: string) => {
      commitFilter({
        category: selectedCategory,
        location: selectedLocation,
        locationMode,
        q: search,
        entry: id,
      });
      pushedEntryRef.current = true;
    },
    [commitFilter, selectedCategory, selectedLocation, locationMode, search]
  );

  // Closing pops the entry we pushed so the close button and Back agree and no
  // dead history entries stack up. A cold ?entry= load has nothing of ours to
  // pop - going back there would bounce the visitor off the site - so the param
  // is stripped in place instead, keeping the filters.
  const closeEntry = useCallback(() => {
    if (pushedEntryRef.current) {
      pushedEntryRef.current = false;
      window.history.back();
      return;
    }
    const next: Filter = {
      category: selectedCategory,
      location: selectedLocation,
      locationMode,
      q: search,
      entry: "",
    };
    applyFilter(next);
    writeFilter(next, "replace");
  }, [applyFilter, selectedCategory, selectedLocation, locationMode, search]);

  // The open entry turned out to be gone (deleted, or a stale shared link).
  // The panel keeps showing its not-found message, but the param is dropped so
  // a reload or a re-share does not resurrect the dead id.
  const dropEntryParam = useCallback(() => {
    writeFilter(
      {
        category: selectedCategory,
        location: selectedLocation,
        locationMode,
        q: search,
        entry: "",
      },
      "replace"
    );
  }, [selectedCategory, selectedLocation, locationMode, search]);

  // SHAN-509: the deep link the visitor actually arrived on, applied one commit
  // after hydration so the first client render still matches the unfiltered
  // list the server prerendered. A plain /knowledge load applies EMPTY_FILTER,
  // which sets every filter to the value it already holds, so React bails out
  // and no extra request goes out. A ?category= link re-runs the load effect
  // below exactly once — the mount fetch it would otherwise have raced was
  // already skipped by `skipInitialLoad`. A layout effect, so a client
  // navigation here (recite's "← Knowledge") applies it before its first
  // paint, rather than lighting the "All" tab for a frame.
  useLayoutEffect(() => {
    applyFilter(readFilter());
    setUrlRead(true);
  }, [applyFilter]);

  // Back/Forward across the entries pushed by commitFilter.
  useEffect(() => {
    const onPopState = () => applyFilter(readFilter());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [applyFilter]);

  const loadEntries = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    // Trimmed the way the URL, the DeckBar and the recite deck trim it, so
    // "combo " (a pause mid-typing) lists exactly what Recite would deal.
    const search = debouncedSearch.trim();
    try {
      const data = await fetchAllEntries({
        category: selectedCategory || undefined,
        search: search || undefined,
        location: (locationMode === "" && selectedLocation) || undefined,
        excludeLocation: (locationMode === "not" && selectedLocation) || undefined,
        signal: controller.signal,
      });
      setEntries(data);
      setLoadedFilter({
        category: selectedCategory,
        q: search,
        location: selectedLocation,
        locationMode,
      });
      setInitError(null);
      hasLoaded.current = true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setInitError("Failed to load entries. Backend may be down.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [selectedCategory, debouncedSearch, selectedLocation, locationMode]);

  useEffect(() => {
    if (skipInitialLoad.current) {
      skipInitialLoad.current = false;
      // Unless a recite sitting wrote to the cards since: the ISR seed and
      // Next's client router cache (which reuses a static page for about five
      // minutes) would both still show the old memory meters (owner request).
      if (!takeKnowledgeStale()) return;
    }
    loadEntries();
  }, [loadEntries]);

  // SHAN-624: a failed options fetch used to be swallowed, which left the tabs
  // at a lone "All" and hid the location filter, reading as "no categories".
  // Each list that did load still applies; the notice stays until a load where
  // all four succeed.
  const loadMeta = useCallback(async () => {
    const results = await Promise.allSettled([
      fetchCategories().then(setCategories),
      fetchLanguages().then(setLanguages),
      fetchLabels().then(setLabels),
      fetchMemorizationLocations().then(setLocations),
    ]);
    setMetaError(results.some((r) => r.status === "rejected"));
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  // Re-loading entries (filter change, deletions) invalidates the saved anchor
  // for shift-range selection: indices into the array shifted, so a "select
  // everything between last and new" would span the wrong rows.
  useEffect(() => {
    lastClickedIndexRef.current = null;
  }, [entries]);

  function showNotification(message: string, type: "error" | "success") {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4000);
  }

  // Current user can delete an entry if they created it, or if it's a legacy
  // entry (createdBy IS NULL — predates the column). Backend enforces this too;
  // the UI hint here just avoids dangling X buttons that would 403.
  const canDeleteEntry = useCallback(
    (entry: KnowledgeEntry) => {
      if (!currentUserId) return false;
      return entry.createdBy === null || entry.createdBy === currentUserId;
    },
    [currentUserId]
  );

  const deletableSelectedIds = useMemo(() => {
    const out: string[] = [];
    for (const e of entries) {
      if (selectedIds.has(e.id) && canDeleteEntry(e)) out.push(e.id);
    }
    return out;
  }, [entries, selectedIds, canDeleteEntry]);

  // Keep the active location selectable even if the last card carrying it just
  // lost that location — otherwise the <select> would silently blank out while
  // the filter was still applied.
  const locationOptions = useMemo(() => {
    if (!selectedLocation) return locations;
    if (locations.some((l) => l.toLowerCase() === selectedLocation.toLowerCase())) {
      return locations;
    }
    return [...locations, selectedLocation];
  }, [locations, selectedLocation]);

  // Your cards on screen: yours, or legacy ones with no creator, the same
  // rule as delete. They are what edit mode can select and all that Recite
  // deals. Empty before hydration and for signed-out visitors.
  const ownEntries = useMemo(
    () => entries.filter(canDeleteEntry),
    [entries, canDeleteEntry]
  );

  // A "not memorized at X" list with none of your cards in it usually means
  // you have memorized all of them at X: when it is empty, that is the usual
  // way a sitting ends. Before the page says so, this asks for the same
  // view's cards memorized at X: only if some are yours is "All your dance
  // cards are memorized at X" true, and for someone with no cards here at all
  // "Nothing here is yours to recite" (or "No entries match") stays the
  // answer. Re-asked whenever the list reloads, since an edit can change it.
  const doneCheck = useMemo(() => {
    const { category, q, location, locationMode } = loadedFilter;
    if (!currentUserId || ownEntries.length > 0) return null;
    if (locationMode !== "not" || !location) return null;
    return { key: JSON.stringify([currentUserId, category, q, location]), category, q, location };
  }, [currentUserId, ownEntries.length, loadedFilter]);
  const [doneAt, setDoneAt] = useState<{ key: string; done: boolean; yours: number } | null>(null);

  useEffect(() => {
    if (!doneCheck) return;
    const controller = new AbortController();
    const { key, category, q, location } = doneCheck;
    fetchAllEntries({
      category: category || undefined,
      search: q || undefined,
      location,
      signal: controller.signal,
    })
      .then((atPlace) => {
        const yours = atPlace.filter(canDeleteEntry).length;
        setDoneAt({ key, done: yours > 0, yours });
      })
      .catch(() => {
        // Unknown counts as not done: the page then says what it said before
        // this check existed, rather than celebrating something unverified.
        if (!controller.signal.aborted) setDoneAt({ key, done: false, yours: 0 });
      });
    return () => controller.abort();
  }, [doneCheck, canDeleteEntry]);

  // Why the DeckBar can't offer Recite for this list, if it can't. Recite only
  // deals your own cards that have something to recite, so a list with none
  // of those would open an empty deck. Unknown before hydration and for
  // signed-out visitors (currentUserId is null for both), which keeps the
  // prerendered bar identical to the first client render (SHAN-492).
  const reciteBlock = useMemo<ReciteBlock>(() => {
    if (!currentUserId) return null;
    if (ownEntries.length === 0) {
      if (!doneCheck) return "not-yours";
      // Same key: the answer for this view, possibly being re-asked after a
      // reload. Kept rather than blanked, so the bar does not flicker.
      if (doneAt?.key !== doneCheck.key) return "checking";
      return doneAt.done ? "all-memorized" : "not-yours";
    }
    return ownEntries.some(canReciteEntry) ? null : "nothing-to-recite";
  }, [currentUserId, ownEntries, doneCheck, doneAt]);

  // "Pick one at random" for a visitor who can't recite this list: open one
  // of the visible cards, uniformly, in the same panel a click would.
  function openRandomVisible() {
    const pick = entries[Math.floor(Math.random() * entries.length)];
    if (pick) openEntry(pick.id);
  }

  function exitEditMode() {
    setEditMode(false);
    setSelectedIds(new Set());
    lastClickedIndexRef.current = null;
  }

  function toggleSelectAt(index: number, shiftKey: boolean) {
    const entry = entries[index];
    if (!entry) return;
    if (!canDeleteEntry(entry)) {
      // Quiet no-op: row is visible but the user can't delete it, so selecting
      // it would be misleading. Don't move the anchor either.
      return;
    }

    const next = new Set(selectedIds);
    const anchor = lastClickedIndexRef.current;
    if (shiftKey && anchor !== null) {
      const [lo, hi] = anchor < index ? [anchor, index] : [index, anchor];
      // The clicked row decides whether the range becomes selected or deselected.
      const shouldSelect = !next.has(entry.id);
      for (let i = lo; i <= hi; i++) {
        const e = entries[i];
        if (!e || !canDeleteEntry(e)) continue;
        if (shouldSelect) next.add(e.id);
        else next.delete(e.id);
      }
    } else {
      if (next.has(entry.id)) next.delete(entry.id);
      else next.add(entry.id);
    }
    lastClickedIndexRef.current = index;
    setSelectedIds(next);
  }

  function selectAllVisible() {
    const next = new Set(selectedIds);
    for (const e of ownEntries) next.add(e.id);
    setSelectedIds(next);
  }

  function clearSelection() {
    setSelectedIds(new Set());
    lastClickedIndexRef.current = null;
  }

  // Both add handlers resolve whether the save landed, so NoteInput keeps the
  // draft on a failure (SHAN-647). loadEntries/loadMeta report their own
  // errors, so a failed refresh cannot turn a landed save into `false`.
  async function handleSubmitNote(text: string): Promise<boolean> {
    setAdding(true);
    try {
      const { entry } = await submitNote(text);
      await loadEntries();
      loadMeta();
      showNotification(
        `Added "${entry.word}" to ${entry.category}`,
        "success"
      );
      return true;
    } catch (err: any) {
      showNotification(humanizeActionError(err, "Failed to add note"), "error");
      return false;
    } finally {
      setAdding(false);
    }
  }

  async function handleQuickAdd(input: QuickAddInput): Promise<boolean> {
    setAdding(true);
    try {
      const entry = await createEntry({
        word: input.word,
        language: input.language,
        category: input.category,
        // Only send a definition if the user typed one — an empty string would
        // overwrite nothing, but keeping it undefined is cleaner.
        definition: input.definition || undefined,
        // The whole point of quick-add: never run the text through AI.
        autoEnrich: false,
      });
      await loadEntries();
      loadMeta();
      showNotification(`Added "${entry.word}" to ${entry.category}`, "success");
      return true;
    } catch (err: any) {
      showNotification(humanizeActionError(err, "Failed to add card"), "error");
      return false;
    } finally {
      setAdding(false);
    }
  }

  async function handleDeleteEntry(id: string) {
    setDeletingId(id);
    try {
      await deleteEntry(id);
      await loadEntries();
      loadMeta();
      if (selectedEntryId === id) closeEntry();
    } catch (err: any) {
      showNotification(humanizeActionError(err, "Failed to delete entry"), "error");
    } finally {
      setDeletingId(null);
      setDeleteConfirmId(null);
    }
  }

  async function handleBulkDelete() {
    if (deletableSelectedIds.length === 0) return;
    setBulkDeleting(true);
    try {
      const result = await bulkDeleteEntries(deletableSelectedIds);
      await loadEntries();
      loadMeta();
      const parts = [`Deleted ${result.deleted.length}`];
      if (result.denied.length > 0) parts.push(`${result.denied.length} not yours`);
      if (result.notFound.length > 0) parts.push(`${result.notFound.length} missing`);
      showNotification(parts.join(", "), "success");
      setBulkConfirmOpen(false);
      exitEditMode();
    } catch (err: any) {
      showNotification(humanizeActionError(err, "Failed to delete entries"), "error");
    } finally {
      setBulkDeleting(false);
    }
  }

  // The URL's own list is on screen: equal to what the filter controls ask
  // for, with no load in flight to replace it (a recite sitting's stale flag
  // reloads even the unfiltered seed).
  if (
    !settled &&
    urlRead &&
    !loading &&
    !authLoading &&
    sameView(loadedFilter, {
      category: selectedCategory,
      q: debouncedSearch.trim(),
      location: selectedLocation,
      locationMode,
    })
  ) {
    setSettled(true);
  }

  if (loading && !hasLoaded.current) {
    return <KnowledgeSkeleton />;
  }

  const selectedCount = selectedIds.size;
  const deletableSelectedCount = deletableSelectedIds.length;

  // Base for every filter control below: each spreads this and overrides its
  // own dimension, so changing one filter carries the other two into the URL
  // instead of dropping them. Carries the raw `search`, not the debounced copy,
  // so clicking a tab mid-type keeps what is already in the box.
  const currentFilter: Filter = {
    category: selectedCategory,
    location: selectedLocation,
    locationMode,
    q: search,
    entry: selectedEntryId ?? "",
  };
  // The view as the URL has it, which Recite's back links return to: the raw
  // `search`, as in the URL, not the debounced copy.
  const urlView: ViewFilter = {
    category: selectedCategory,
    q: search,
    location: selectedLocation,
    locationMode,
  };

  // An empty "not memorized at X" list waits for the done check before it
  // says anything: success and "No entries match" would otherwise flash one
  // after the other. Auth still loading counts as waiting, since it decides
  // whose cards count. Only a client load can make this list (the prerender
  // is the unfiltered one), so the branch never touches hydration.
  const notHereView = loadedFilter.locationMode === "not" && !!loadedFilter.location;
  const emptyKind: "checking" | "done" | "nomatch" =
    reciteBlock === "all-memorized"
      ? "done"
      : notHereView && (reciteBlock === "checking" || authLoading)
        ? "checking"
        : "nomatch";
  const otherPlaces = locationOptions.some(
    (l) => l.trim().toLowerCase() !== loadedFilter.location.trim().toLowerCase()
  );

  // Done at X: the place filter's own select, cleared and opened, is the way
  // to the next place's list (and from there, Recite goes straight to a card
  // there). After React has cleared it, so the list opens on the new value;
  // the click's activation lasts long enough for showPicker. Where it can't
  // open a select (Safari), focus is the next best thing.
  function pickAnotherPlace() {
    commitFilter({ ...currentFilter, location: "" });
    requestAnimationFrame(() => {
      const select = placeSelectRef.current;
      if (!select) return;
      select.focus();
      if (typeof select.showPicker === "function") {
        try {
          select.showPicker();
        } catch {
          // No activation left, or not allowed here: focus stays.
        }
      }
    });
  }

  return (
    <div className="space-y-6 pb-24">
      {notification && (
        <div
          role={notification.type === "error" ? "alert" : "status"}
          aria-live={notification.type === "error" ? "assertive" : "polite"}
          className={`flex items-center justify-between px-4 py-3 rounded text-sm transition-opacity ${
            notification.type === "error"
              ? "bg-red-500/10 border border-red-500/20 text-red-300"
              : "bg-green-500/10 border border-green-500/20 text-green-300"
          }`}
        >
          {notification.message}
          <button
            onClick={() => setNotification(null)}
            aria-label="Dismiss notification"
            className="ml-3 text-xs opacity-60 hover:opacity-100"
          >
            &times;
          </button>
        </div>
      )}

      {initError && (
        <div className="px-4 py-3 rounded bg-red-500/10 border border-red-500/20">
          <LoadError
            message={initError}
            onRetry={loadEntries}
            stale={entries.length > 0}
          />
        </div>
      )}

      {/* Recite lives in the DeckBar above the cards: it acts on the cards,
          so it sits with them (owner request). The bar renders the same for
          everyone; auth is decided on click. */}
      <NoteInput
        onSubmit={handleSubmitNote}
        onQuickAdd={handleQuickAdd}
        loading={adding}
        categories={categories}
      />

      <div className="flex flex-wrap items-center gap-3">
        <CategoryTabs
          categories={categories}
          selected={selectedCategory}
          onSelect={(category) => commitFilter({ ...currentFilter, category })}
        />
        <input
          type="text"
          aria-label="Search knowledge"
          placeholder="Search..."
          value={search}
          maxLength={MAX_SEARCH_LEN}
          onChange={(e) => {
            const q = e.target.value;
            setSearch(q);
            // replaceState, not push: one history entry per keystroke would
            // bury the page the reader arrived from. debouncedSearch is left
            // to the debounce effect so typing still coalesces into one fetch.
            writeFilter({ ...currentFilter, q }, "replace");
          }}
          className="h-8 w-44 rounded-lg border border-white/[0.08] bg-white/[0.025] px-3 text-[13px] text-white placeholder:text-gray-400 transition-colors focus:border-white/25 focus:outline-none"
        />
        {locationOptions.length > 0 && (
          // min-w-0 on the pair and the place select: a long place name can
          // make the pair wider than a phone, and the place select gives way
          // (its text clips, as it already does at 12rem) instead of running
          // off the edge.
          <div className="flex min-w-0 max-w-full items-center gap-2">
            <select
              aria-label="Location filter mode"
              value={locationMode}
              onChange={(e) =>
                commitFilter({
                  ...currentFilter,
                  locationMode: e.target.value === "not" ? "not" : "",
                })
              }
              className="h-8 shrink-0 rounded-lg border border-white/[0.08] bg-white/[0.025] px-2.5 text-[13px] text-gray-300 focus:border-white/25 focus:outline-none"
            >
              <option value="">Memorized at</option>
              <option value="not">Not memorized at</option>
            </select>
            <select
              ref={placeSelectRef}
              aria-label="Filter by memorization location"
              value={selectedLocation}
              onChange={(e) =>
                commitFilter({ ...currentFilter, location: e.target.value })
              }
              className={`h-8 min-w-0 max-w-[12rem] rounded-lg border bg-white/[0.025] px-2.5 text-[13px] focus:border-white/25 focus:outline-none ${
                selectedLocation
                  ? locationMode === "not"
                    ? "border-amber-500/40 text-amber-300"
                    : "border-emerald-500/40 text-emerald-300"
                  : "border-white/[0.08] text-gray-400"
              }`}
            >
              <option value="">
                {locationMode === "not" ? "Pick a location" : "All locations"}
              </option>
              {locationOptions.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {metaError && (
        <LoadError message="Couldn't load the filter options." onRetry={loadMeta} />
      )}

      {practiceError && (
        <LoadError
          message="Couldn't load your practice progress."
          onRetry={() => setPracticeAttempt((n) => n + 1)}
          stale={practiceMap.size > 0}
        />
      )}

      <section aria-label="Cards" className="space-y-4">
        <DeckBar
          count={entries.length}
          ownCount={currentUserId ? ownEntries.length : null}
          view={loadedFilter}
          pending={!settled}
          busy={loading}
          failed={initError !== null}
          editMode={editMode}
          canEdit={ownEntries.length > 0}
          onToggleEdit={() => (editMode ? exitEditMode() : setEditMode(true))}
          block={reciteBlock}
          yoursDone={doneAt?.yours}
          onOpenRandom={openRandomVisible}
        />

        {entries.length === 0 && !initError ? (
          emptyKind === "nomatch" ? (
            <EmptyState
              search={debouncedSearch}
              category={selectedCategory}
              location={selectedLocation}
              excludeLocation={locationMode === "not"}
              onClearSearch={() => commitFilter({ ...currentFilter, q: "" })}
              onClearCategory={() => commitFilter({ ...currentFilter, category: "" })}
              onClearLocation={() => commitFilter({ ...currentFilter, location: "" })}
              onClearAll={() => commitFilter(EMPTY_FILTER)}
            />
          ) : (
            // Polite, so the check's answer is read out when it comes; the
            // count line above has already said the list is empty.
            <div aria-live="polite">
              {emptyKind === "checking" ? (
                // Success is the likely answer, so its place is held by an
                // unseen copy of it: its arrival then moves nothing.
                // Invisible, so not focusable or read out.
                <div aria-hidden="true" className="invisible">
                  <DoneHere
                    line={allMemorizedLine(loadedFilter)}
                    onShowAll={() => {}}
                    onPickPlace={otherPlaces ? () => {} : undefined}
                  />
                </div>
              ) : (
                <DoneHere
                  line={allMemorizedLine(loadedFilter, doneAt?.yours)}
                  onShowAll={() => commitFilter({ ...currentFilter, location: "", locationMode: "" })}
                  onPickPlace={otherPlaces ? pickAnotherPlace : undefined}
                />
              )}
            </div>
          )
        ) : (
          <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 transition-opacity ${loading ? "opacity-50" : ""}`}>
            {entries.map((entry, idx) => (
              <EntryCard
                key={entry.id}
                entry={entry}
                index={idx}
                onClick={(e) => openEntry(e.id)}
                onDelete={(id) => setDeleteConfirmId(id)}
                deleting={deletingId === entry.id}
                canDelete={canDeleteEntry(entry)}
                editMode={editMode}
                selected={selectedIds.has(entry.id)}
                onToggleSelect={toggleSelectAt}
                // A chip names a place this card IS memorized at, so it always
                // browses that way; in "not" mode it would hide the card clicked.
                onSelectLocation={(location) =>
                  commitFilter({ ...currentFilter, location, locationMode: "" })
                }
                actions={
                  <>
                    {/* Dancing is what a dance card is for (owner request), so
                        it leads, as in the card's panel. Like the panel, it
                        shows only on your own dance cards once the page knows
                        who you are: on anyone else's, recite could only say
                        the card isn't yours. Until then, and signed out, every
                        dance card has it: the prerendered page can't know who
                        is asking (SHAN-492/509), and signed out it leads to
                        sign-in. Nothing holds its place: Practice moves over
                        once, and only on other people's cards. Not
                        prefetched: a dance grid would otherwise fetch the
                        recite page once per card. */}
                    {isDanceCard(entry) && (!currentUserId || canDeleteEntry(entry)) && (
                      <Link
                        href={reciteHref(urlView, { entry: entry.id })}
                        prefetch={false}
                        className={DANCE_IT_PILL}
                      >
                        Dance it<span className="sr-only">: {entry.word}</span>
                      </Link>
                    )}
                    <PracticeButton itemId={entry.id} itemName={entry.word} />
                    {practiceMap.get(entry.id) && (
                      <ProgressChip
                        itemId={entry.id}
                        totalStrikes={practiceMap.get(entry.id)!.totalStrikes}
                        loadedLocations={practiceMap.get(entry.id)!.loadedLocations}
                        isSolidified={practiceMap.get(entry.id)!.isSolidified}
                      />
                    )}
                  </>
                }
              />
            ))}
          </div>
        )}
      </section>

      {selectedEntryId && !editMode && (
        <EntryDetail
          entryId={selectedEntryId}
          allEntries={entries}
          currentUserId={currentUserId}
          // The view behind the panel, so Recite's back links return to it.
          view={urlView}
          categories={categories}
          onClose={closeEntry}
          onNotFound={dropEntryParam}
          onEntryUpdated={() => {
            loadEntries();
            loadMeta();
          }}
        />
      )}

      {deleteConfirmId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={() => setDeleteConfirmId(null)}
        >
          <div
            className="bg-gray-900 border border-white/10 rounded-lg p-6 max-w-sm w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-white mb-2">
              Delete entry?
            </h3>
            <p className="text-sm text-gray-400 mb-6">
              This will permanently remove the entry and all its connections.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="px-4 py-2 text-sm bg-white/5 hover:bg-white/10 text-gray-400 rounded transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDeleteEntry(deleteConfirmId)}
                disabled={!!deletingId}
                className="px-4 py-2 text-sm bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white rounded transition-colors"
              >
                {deletingId ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {editMode && (
        <div className="fixed bottom-0 left-0 right-0 z-40 bg-gray-900/95 backdrop-blur border-t border-white/10 px-4 py-3">
          <div className="max-w-screen-xl mx-auto flex items-center justify-between gap-4">
            <div className="text-sm text-gray-300">
              {selectedCount} selected
              {selectedCount > deletableSelectedCount && (
                <span className="ml-2 text-xs text-amber-400">
                  ({selectedCount - deletableSelectedCount} not yours)
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={selectAllVisible}
                disabled={ownEntries.length === 0}
                className="px-3 py-1.5 text-xs bg-white/5 hover:bg-white/10 disabled:opacity-40 border border-white/10 rounded text-gray-300 transition-colors"
              >
                Select all
              </button>
              <button
                onClick={clearSelection}
                disabled={selectedCount === 0}
                className="px-3 py-1.5 text-xs bg-white/5 hover:bg-white/10 disabled:opacity-40 border border-white/10 rounded text-gray-300 transition-colors"
              >
                Clear
              </button>
              <button
                onClick={() => setBulkConfirmOpen(true)}
                disabled={deletableSelectedCount === 0}
                className="px-3 py-1.5 text-xs bg-red-600 hover:bg-red-500 disabled:bg-gray-700 disabled:cursor-not-allowed text-white rounded transition-colors"
              >
                Delete {deletableSelectedCount > 0 ? deletableSelectedCount : ""}
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={() => !bulkDeleting && setBulkConfirmOpen(false)}
        >
          <div
            className="bg-gray-900 border border-white/10 rounded-lg p-6 max-w-sm w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-white mb-2">
              Delete {deletableSelectedCount} entr
              {deletableSelectedCount === 1 ? "y" : "ies"}?
            </h3>
            <p className="text-sm text-gray-400 mb-6">
              This permanently removes the selected entries and all their
              connections. This can&apos;t be undone.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setBulkConfirmOpen(false)}
                disabled={bulkDeleting}
                className="px-4 py-2 text-sm bg-white/5 hover:bg-white/10 disabled:opacity-40 text-gray-400 rounded transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleBulkDelete}
                disabled={bulkDeleting}
                className="px-4 py-2 text-sm bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white rounded transition-colors"
              >
                {bulkDeleting ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A dance card's way to recite in the grid: the panel's white primary, at the
 * size of the grid's other card actions (h-7, like Practice).
 */
const DANCE_IT_PILL = `inline-flex h-7 items-center rounded-full bg-white px-3 text-xs font-medium text-black transition-[background-color,transform] hover:bg-gray-200 active:scale-[0.98] ${FOCUS_RING} ${FOCUS_RING_OFFSET}`;

const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

/**
 * An empty "not memorized at X" list whose cards are yours and all memorized
 * at X: the end of a sitting, said as one, not as a failed search. A teal
 * light comes up behind it, as on recite's own all-memorized summary, and
 * the ways on follow it in. Neither is a dead end: one shows the cards (with
 * X on each), the other opens the place filter on another place's list.
 */
function DoneHere({
  line,
  onShowAll,
  onPickPlace,
}: {
  line: string;
  onShowAll: () => void;
  /** Absent when no other place is known yet: then the list has nowhere to go. */
  onPickPlace?: () => void;
}) {
  const reduce = useReducedMotion() ?? false;
  return (
    <div className="relative isolate flex flex-col items-center px-2 py-16">
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(42%_60%_at_50%_42%,rgb(45_212_191/0.1),transparent_72%)]"
        initial={reduce ? false : { opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 1.2, ease: EASE_OUT_EXPO }}
      />
      <div className="max-w-[46ch]">
        <AllMemorized size="lg">{line}</AllMemorized>
      </div>
      <motion.div
        className="mt-5 flex flex-wrap justify-center gap-2"
        initial={reduce ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, delay: 0.15, ease: "easeOut" }}
      >
        <button type="button" onClick={onShowAll} className={QUIET_PILL}>
          Show them all
        </button>
        {onPickPlace && (
          <button type="button" onClick={onPickPlace} className={QUIET_PILL}>
            Pick another place
          </button>
        )}
      </motion.div>
    </div>
  );
}

/** "a", "a and b", "a, b and c" — keeps the empty-state copy readable. */
function joinWithAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

interface EmptyStateProps {
  search: string;
  category: string;
  location: string;
  excludeLocation: boolean;
  onClearSearch: () => void;
  onClearCategory: () => void;
  onClearLocation: () => void;
  onClearAll: () => void;
}

function EmptyState({
  search,
  category,
  location,
  excludeLocation,
  onClearSearch,
  onClearCategory,
  onClearLocation,
  onClearAll,
}: EmptyStateProps) {
  // One entry per active filter keeps the copy and the clear buttons in sync as
  // dimensions get added (search + category + location today).
  const active: { label: string; onClear: () => void; clearLabel: string }[] = [];
  if (search) {
    active.push({ label: "your search", onClear: onClearSearch, clearLabel: "Clear search" });
  }
  if (category) {
    active.push({
      label: `the ${category} category`,
      onClear: onClearCategory,
      clearLabel: "See all categories",
    });
  }
  if (location) {
    active.push({
      label: excludeLocation
        ? `not yet memorized at “${location}”`
        : `location “${location}”`,
      onClear: onClearLocation,
      clearLabel: "Clear location",
    });
  }

  if (active.length === 0) {
    return (
      <div className="text-center py-16 text-gray-400">
        <p className="text-lg mb-2">No knowledge entries yet</p>
        <p className="text-sm">
          Type anything you learned above. AI will classify it into the right
          category automatically.
        </p>
      </div>
    );
  }

  // The buttons are the DeckBar's quiet pills, the same set as the done
  // state's, so the ways on from a list all look alike.
  return (
    <div className="px-2 py-16 text-center text-gray-400">
      <p className="text-lg leading-7">
        No entries match {joinWithAnd(active.map((f) => f.label))}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {active.length > 1 && (
          <button type="button" onClick={onClearAll} className={QUIET_PILL}>
            Clear all filters
          </button>
        )}
        {active.map((f) => (
          <button key={f.clearLabel} type="button" onClick={f.onClear} className={QUIET_PILL}>
            {f.clearLabel}
          </button>
        ))}
      </div>
    </div>
  );
}

// The page's shape, mirrored by app/knowledge/loading.tsx: composer, filter
// row (category pills, search, the place pair), deck bar (count, Pick one at
// random, Recite: the DeckBar's own placeholder), grid. Change the page's
// shape and change both. The sizes are the page's own; loading.tsx says where
// each comes from.
const SKELETON_PILL_WIDTHS = ["w-11", "w-[70px]", "w-[66px]", "w-[74px]", "w-24"];
const SKELETON_TITLE_WIDTHS = ["w-3/5", "w-1/2", "w-2/3"];

function KnowledgeSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only">Loading cards</span>
      <div className="h-12 w-full rounded-xl bg-white/[0.05] motion-safe:animate-pulse" />

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1.5">
          {SKELETON_PILL_WIDTHS.map((w) => (
            <div key={w} className={`h-8 ${w} rounded-full bg-white/[0.05] motion-safe:animate-pulse`} />
          ))}
        </div>
        <div className="h-8 w-44 rounded-lg bg-white/[0.05] motion-safe:animate-pulse" />
        <div className="flex gap-2">
          <div className="h-8 w-[148px] rounded-lg bg-white/[0.05] motion-safe:animate-pulse" />
          <div className="h-8 w-[131px] rounded-lg bg-white/[0.05] motion-safe:animate-pulse" />
        </div>
      </div>

      <div className="space-y-4">
        <DeckBarPlaceholder />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex flex-col rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
              <div className="flex h-[23.375px] items-center">
                <div className={`h-3.5 ${SKELETON_TITLE_WIDTHS[i % 3]} rounded bg-white/[0.06] motion-safe:animate-pulse`} />
              </div>
              <div className="mt-1 flex h-4 items-center">
                <div className="h-2.5 w-12 rounded bg-white/[0.06] motion-safe:animate-pulse" />
              </div>
              <div className="mt-2.5">
                <div className="flex h-[22.75px] items-center">
                  <div className="h-3 w-full rounded bg-white/[0.06] motion-safe:animate-pulse" />
                </div>
                <div className="flex h-[22.75px] items-center">
                  <div className="h-3 w-3/4 rounded bg-white/[0.06] motion-safe:animate-pulse" />
                </div>
              </div>
              <div className="mt-auto flex items-center justify-between pt-4">
                <div className="h-7 w-[68px] rounded-full bg-white/[0.05] motion-safe:animate-pulse" />
                <div className="flex gap-[3px]">
                  {Array.from({ length: 7 }).map((_, t) => (
                    <div key={t} className="h-1 w-2 rounded-full bg-white/[0.08]" />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
