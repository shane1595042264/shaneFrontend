"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "@/components/transition-link";
import { AuthGate } from "@/components/auth-gate";
import { LoadError } from "@/components/load-error";
import { AddClipForm } from "@/components/humor/add-clip-form";
import { ClipCard, clipCardDomId } from "@/components/humor/clip-card";
import { ClipCardSkeletons } from "@/components/humor/clip-skeleton";
import { PlaylistsPanel } from "@/components/humor/playlists-panel";
import {
  createHumorEntry,
  deleteHumorEntry,
  DuplicateHumorError,
  getHumorEntry,
  HumorApiError,
  listHumor,
  updateHumorEntry,
  type HumorCreateInput,
  type HumorEntry,
  type HumorListParams,
  type HumorPatch,
  type HumorSource,
  type HumorStatus,
} from "@/lib/api/humor";
import { humanizeActionError, humanizeError } from "@/lib/humanize-error";

const PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 300;
const FLASH_MS = 2400;

type SourceFilter = "all" | HumorSource;
type StatusFilter = "all" | HumorStatus;

interface View {
  source: SourceFilter;
  status: StatusFilter;
  q: string;
}

const SOURCE_TABS: { value: SourceFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "bank", label: "My bank" },
  { value: "research", label: "Fresh memes" },
];

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "Any status" },
  { value: "pending", label: "Pending watch" },
  { value: "watched", label: "Watched" },
  { value: "failed", label: "Failed" },
];

// The quiet pill the site nav and components/knowledge/category-tabs.tsx use.
function pillClass(active: boolean) {
  return `inline-flex h-8 items-center rounded-full px-3.5 text-[13px] transition-[background-color,color,transform] active:scale-[0.98] ${
    active
      ? "bg-white/[0.08] text-white ring-1 ring-inset ring-white/15"
      : "text-gray-400 ring-1 ring-inset ring-white/[0.07] hover:bg-white/[0.04] hover:text-white"
  }`;
}

const fieldCls =
  "h-9 rounded-md border border-white/10 bg-white/[0.04] px-3 text-sm text-white placeholder-gray-500 focus:border-white/30 focus:outline-none";

function listParams(view: View): HumorListParams {
  return {
    source: view.source === "all" ? undefined : view.source,
    status: view.status === "all" ? undefined : view.status,
    q: view.q || undefined,
    limit: PAGE_SIZE,
  };
}

/**
 * Whether an added or updated entry belongs in the list on screen. The search
 * half mirrors the server's `q`: a case-insensitive substring of title, note,
 * summary, url or any tag.
 */
function matchesView(entry: HumorEntry, view: View): boolean {
  if (view.source !== "all" && entry.source !== view.source) return false;
  if (view.status !== "all" && entry.status !== view.status) return false;
  const q = view.q.toLowerCase();
  if (!q) return true;
  return [entry.title, entry.note, entry.summary, entry.url, ...entry.tags].some((v) =>
    v?.toLowerCase().includes(q),
  );
}

type Notice =
  | { kind: "duplicate"; id: string }
  /** An add or edit left the entry outside the current filters. */
  | { kind: "hidden"; done: string }
  /** A save or re-queue hit a 404: deleted in another tab or by an agent. */
  | { kind: "gone" }
  | null;

function HumorContent() {
  const [source, setSource] = useState<SourceFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");

  const [entries, setEntries] = useState<HumorEntry[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  const [notice, setNotice] = useState<Notice>(null);
  const [addError, setAddError] = useState<string | null>(null);
  /** The canonical url of the link in the add box, as the server would store it. */
  const [typedLink, setTypedLink] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<HumorEntry | null>(null);
  const [pendingReveal, setPendingReveal] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});

  // Every list request takes a ticket; a response whose ticket is no longer
  // the latest belongs to filters the user has already moved past.
  const requestSeq = useRef(0);

  // The filters as of now, for actions that resolve after the user moved them.
  const viewRef = useRef<View>({ source, status, q });
  useEffect(() => {
    viewRef.current = { source, status, q };
  }, [source, status, q]);

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(() => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setLoadError(null);
    setMoreError(null);
    // The old cursor pages the old filters; never offer it for the new ones.
    setCursor(null);
    // A pinned "Already in your bank" card has done its job once the view moves.
    setSpotlight(null);
    listHumor(listParams({ source, status, q }))
      .then((page) => {
        if (seq !== requestSeq.current) return;
        setEntries(page.entries);
        setCursor(page.nextCursor);
      })
      .catch((e) => {
        if (seq !== requestSeq.current) return;
        setLoadError(humanizeError(e, "Could not load your joke bank."));
      })
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false);
      });
  }, [source, status, q]);

  useEffect(load, [load]);

  async function loadMore() {
    if (!cursor || loadingMore) return;
    const seq = requestSeq.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await listHumor({ ...listParams({ source, status, q }), cursor });
      if (seq !== requestSeq.current) return;
      setEntries((prev) => {
        const seen = new Set((prev ?? []).map((e) => e.id));
        return [...(prev ?? []), ...page.entries.filter((e) => !seen.has(e.id))];
      });
      setCursor(page.nextCursor);
    } catch (e) {
      if (seq === requestSeq.current) setMoreError(humanizeError(e, "Could not load more clips."));
    } finally {
      setLoadingMore(false);
    }
  }

  // Scroll to a card once it is in the DOM (a spotlighted entry renders on the
  // commit after it is fetched), move focus to it, and ring it briefly.
  useEffect(() => {
    if (!pendingReveal) return;
    const el = document.getElementById(clipCardDomId(pendingReveal));
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    el.focus({ preventScroll: true });
    setFlashId(pendingReveal);
    setPendingReveal(null);
  }, [pendingReveal, entries, spotlight]);

  useEffect(() => {
    if (!flashId) return;
    const t = setTimeout(() => setFlashId(null), FLASH_MS);
    return () => clearTimeout(t);
  }, [flashId]);

  function resetFilters() {
    setSource("all");
    setStatus("all");
    setSearch("");
    setQ("");
  }

  async function handleAdd(input: HumorCreateInput): Promise<boolean> {
    setNotice(null);
    setAddError(null);
    try {
      const entry = await createHumorEntry(input);
      if (matchesView(entry, viewRef.current)) {
        setEntries((prev) => [entry, ...(prev ?? []).filter((e) => e.id !== entry.id)]);
        setFlashId(entry.id);
      } else {
        setNotice({ kind: "hidden", done: "Added." });
      }
      return true;
    } catch (e) {
      if (e instanceof DuplicateHumorError) {
        setNotice({ kind: "duplicate", id: e.id });
        return false;
      }
      setAddError(humanizeActionError(e, "Could not add that clip."));
      return false;
    }
  }

  /** Take the user to an entry: in the list if it is loaded, else fetched and pinned on top. */
  async function showEntry(id: string) {
    setAddError(null);
    if (entries?.some((e) => e.id === id) || spotlight?.id === id) {
      setPendingReveal(id);
      return;
    }
    try {
      const entry = await getHumorEntry(id);
      if (!entry) {
        setNotice(null);
        setAddError("That clip is no longer in your bank. Try adding it again.");
        return;
      }
      setSpotlight(entry);
      setPendingReveal(id);
    } catch (e) {
      setAddError(humanizeActionError(e, "Could not open that clip."));
    }
  }

  /**
   * Swap in the server's copy of an edited entry. One the filters no longer
   * match (re-queued under "Failed", moved off "My bank") leaves the list, the
   * same as a reload would; `done` names the action for the notice that says
   * so. A pinned spotlight card stays whatever the filters.
   */
  function replaceEntry(updated: HumorEntry, done: string) {
    const visible = matchesView(updated, viewRef.current);
    setEntries((prev) =>
      prev
        ? visible
          ? prev.map((e) => (e.id === updated.id ? updated : e))
          : prev.filter((e) => e.id !== updated.id)
        : prev,
    );
    setSpotlight((s) => (s && s.id === updated.id ? updated : s));
    if (!visible) setNotice({ kind: "hidden", done });
  }

  /** PATCH on an entry that may have been deleted elsewhere; a 404 drops its card. */
  async function patchEntry(id: string, patch: HumorPatch, done: string): Promise<boolean> {
    let updated: HumorEntry;
    try {
      updated = await updateHumorEntry(id, patch);
    } catch (e) {
      if (!(e instanceof HumorApiError && e.status === 404)) throw e;
      dropEntry(id);
      setNotice({ kind: "gone" });
      return false;
    }
    replaceEntry(updated, done);
    return true;
  }

  function dropEntry(id: string) {
    setEntries((prev) => (prev ? prev.filter((e) => e.id !== id) : prev));
    setSpotlight((s) => (s && s.id === id ? null : s));
    setNotice((n) => (n?.kind === "duplicate" && n.id === id ? null : n));
    setEditingId((cur) => (cur === id ? null : cur));
  }

  async function runOnEntry(id: string, action: () => Promise<void>, fallback: string) {
    setCardErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setBusyIds((prev) => new Set(prev).add(id));
    try {
      await action();
    } catch (e) {
      setCardErrors((prev) => ({ ...prev, [id]: humanizeActionError(e, fallback) }));
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  function handleSave(id: string, patch: HumorPatch) {
    void runOnEntry(
      id,
      async () => {
        if (await patchEntry(id, patch, "Saved.")) {
          setEditingId((cur) => (cur === id ? null : cur));
        }
      },
      "Could not save the changes.",
    );
  }

  function handleRequeue(id: string) {
    void runOnEntry(
      id,
      // The watcher writes its failure reason into `summary`; clear it so a
      // pending card does not show why the last attempt failed.
      async () => {
        await patchEntry(id, { status: "pending", summary: null }, "Queued to watch again.");
      },
      "Could not queue it again.",
    );
  }

  function handleDelete(id: string) {
    void runOnEntry(
      id,
      async () => {
        try {
          await deleteHumorEntry(id);
        } catch (e) {
          // Already gone (deleted from another tab or by an agent): same outcome.
          if (!(e instanceof HumorApiError && e.status === 404)) throw e;
        }
        dropEntry(id);
      },
      "Could not delete it.",
    );
  }

  function renderCard(entry: HumorEntry) {
    return (
      <ClipCard
        entry={entry}
        editing={editingId === entry.id}
        busy={busyIds.has(entry.id)}
        flash={flashId === entry.id}
        error={cardErrors[entry.id] ?? null}
        onStartEdit={() => setEditingId(entry.id)}
        onCancelEdit={() => setEditingId(null)}
        onSave={(patch) => handleSave(entry.id, patch)}
        onDelete={() => handleDelete(entry.id)}
        onRequeue={() => handleRequeue(entry.id)}
      />
    );
  }

  const filtered = source !== "all" || status !== "all" || q !== "";
  const showSpotlight = spotlight !== null && !entries?.some((e) => e.id === spotlight.id);
  // Stored urls are canonical, so a loaded entry with the typed link's
  // canonical url is the one the server would 409 with. Only loaded entries are
  // checked; the server's 409 stays the answer for the rest.
  const typedDuplicate = typedLink
    ? (entries?.find((e) => e.url === typedLink) ?? (spotlight?.url === typedLink ? spotlight : null))
    : null;
  const duplicateId = notice?.kind === "duplicate" ? notice.id : (typedDuplicate?.id ?? null);

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <header className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Humor</h1>
          <p className="mt-2 text-sm text-gray-400">
            Clips that make me laugh. Paste a link; the watcher works out why and tags it for edits.
          </p>
        </div>
        <Link href="/" className="text-sm text-gray-400 hover:text-gray-300">
          ← Home
        </Link>
      </header>

      <AddClipForm onAdd={handleAdd} onLinkChange={setTypedLink} />

      <div aria-live="polite" className="mt-2 min-h-5 text-sm">
        {duplicateId && (
          <p className="text-gray-300">
            Already in your bank.{" "}
            <button
              type="button"
              onClick={() => void showEntry(duplicateId)}
              className="text-white underline decoration-white/30 underline-offset-2 transition-colors hover:decoration-white"
            >
              Show it
            </button>
          </p>
        )}
        {notice?.kind === "hidden" && (
          <p className="text-gray-300">
            {notice.done} The current filters hide it.{" "}
            <button
              type="button"
              onClick={() => {
                setNotice(null);
                resetFilters();
              }}
              className="text-white underline decoration-white/30 underline-offset-2 transition-colors hover:decoration-white"
            >
              Show all
            </button>
          </p>
        )}
        {notice?.kind === "gone" && (
          <p className="text-gray-300">That clip was already deleted, so it is off the list.</p>
        )}
        {addError && (
          <p role="alert" className="text-red-400">
            {addError}
          </p>
        )}
      </div>

      {/* Self-contained: its own list, add form and errors; the clip list below is untouched by it. */}
      <PlaylistsPanel className="mt-4" />

      <div className="mb-4 mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div role="group" aria-label="Shelf" className="flex flex-wrap gap-1.5">
          {SOURCE_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              aria-pressed={source === tab.value}
              onClick={() => setSource(tab.value)}
              className={pillClass(source === tab.value)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <select
            aria-label="Filter by watch status"
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
            className={fieldCls}
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search clips"
            placeholder="Search notes, tags, links"
            className={`${fieldCls} min-w-0 flex-1 sm:w-56 sm:flex-none`}
          />
        </div>
      </div>

      {showSpotlight && spotlight && (
        <section aria-label="Already in your bank" className="mb-6">
          <div className="mb-2 flex items-center justify-between text-xs text-gray-400">
            <span>Already in your bank</span>
            <button
              type="button"
              onClick={() => setSpotlight(null)}
              className="rounded transition-colors hover:text-white"
            >
              Dismiss
            </button>
          </div>
          {renderCard(spotlight)}
        </section>
      )}

      {entries === null ? (
        loadError ? (
          <LoadError message={loadError} onRetry={load} />
        ) : (
          <div role="status" aria-label="Loading clips">
            <span className="sr-only">Loading clips…</span>
            <ClipCardSkeletons />
          </div>
        )
      ) : (
        <>
          {loadError && (
            <div className="mb-3">
              <LoadError message={loadError} onRetry={load} stale />
            </div>
          )}

          {entries.length === 0 ? (
            loading ? (
              <div role="status" aria-label="Loading clips">
                <span className="sr-only">Loading clips…</span>
                <ClipCardSkeletons count={2} />
              </div>
            ) : filtered ? (
              <p className="rounded-xl border border-dashed border-white/10 px-4 py-10 text-center text-sm text-gray-400">
                No clips match.{" "}
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-gray-200 underline decoration-white/30 underline-offset-2 transition-colors hover:text-white"
                >
                  Clear filters
                </button>
              </p>
            ) : (
              <p className="rounded-xl border border-dashed border-white/10 px-4 py-10 text-center text-sm text-gray-400">
                Nothing in the bank yet. Paste a clip link above, or paste one anywhere on this page.
              </p>
            )
          ) : (
            <ul
              aria-busy={loading}
              className={`space-y-3 transition-opacity ${loading ? "opacity-60" : ""}`}
            >
              {entries.map((entry) => (
                <li key={entry.id}>{renderCard(entry)}</li>
              ))}
            </ul>
          )}

          {moreError && (
            <p role="alert" className="mt-3 text-xs text-red-400">
              {moreError}
            </p>
          )}

          {cursor && !loading && (
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="inline-flex min-h-9 items-center justify-center rounded-md border border-white/20 px-4 text-sm text-gray-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function HumorPage() {
  return (
    <AuthGate>
      <HumorContent />
    </AuthGate>
  );
}
