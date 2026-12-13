"use client";

import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { LoadError } from "@/components/load-error";
import { DeleteButton, PLATFORM_LABEL, PlatformBadge, safeHref } from "@/components/humor/clip-card";
import { PlaylistRowSkeletons } from "@/components/humor/playlist-skeleton";
import {
  createHumorPlaylist,
  deleteHumorPlaylist,
  detectHumorPlatform,
  DuplicateHumorError,
  extractFirstUrl,
  HUMOR_URL_MAX,
  HumorApiError,
  listHumorPlaylists,
  normalizeClipUrlInput,
  normalizePlaylistUrl,
  type HumorPlaylist,
} from "@/lib/api/humor";
import { RelativeTime } from "@/lib/format-time";
import { humanizeActionError, humanizeError } from "@/lib/humanize-error";

const FLASH_MS = 2400;
/** The server's title limit, the same as an entry's. */
const TITLE_MAX = 300;

// The add-clip form's field, so the two paste boxes on the page read as one family.
const inputCls =
  "w-full rounded-md border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-white/40 focus:outline-none";
const linkButtonCls =
  "text-white underline decoration-white/30 underline-offset-2 transition-colors hover:decoration-white";

export function playlistRowDomId(id: string): string {
  return `humor-playlist-${id}`;
}

/** The name, or the stored link when nobody has named the playlist. */
function playlistName(playlist: HumorPlaylist): string {
  return playlist.title?.trim() || playlist.url;
}

/**
 * What the agent last reported. `lastSyncedAt` is the time of its last
 * attempt, whichever way it went; `itemCount` is how many clips it found then.
 */
function SyncLine({ playlist }: { playlist: HumorPlaylist }) {
  const { lastSyncedAt, lastSyncStatus, lastSyncError, itemCount } = playlist;
  if (lastSyncStatus === "failed") {
    return (
      <p className="whitespace-pre-line break-words text-xs text-gray-400">
        <span className="text-red-300">Sync failed</span>
        {lastSyncedAt && (
          <>
            {" "}
            <RelativeTime iso={lastSyncedAt} />
          </>
        )}
        {lastSyncError && (
          <>
            : <span className="text-gray-200">{lastSyncError}</span>
          </>
        )}
      </p>
    );
  }
  if (!lastSyncedAt && !lastSyncStatus) {
    return <p className="text-xs text-gray-400">Not synced yet</p>;
  }
  return (
    <p className="text-xs text-gray-400">
      <span className="text-teal-200">Synced</span>
      {lastSyncedAt && (
        <>
          {" "}
          <RelativeTime iso={lastSyncedAt} />
        </>
      )}
      {typeof itemCount === "number" && ` · ${itemCount} ${itemCount === 1 ? "clip" : "clips"}`}
    </p>
  );
}

function PlaylistRow({
  playlist,
  busy,
  flash,
  error,
  onDelete,
}: {
  playlist: HumorPlaylist;
  busy: boolean;
  /** Briefly ring the row after the panel scrolled to it, or just added it. */
  flash: boolean;
  /** The last failed delete, shown under the row. */
  error: string | null;
  onDelete: () => void;
}) {
  const name = playlistName(playlist);
  const titled = name !== playlist.url;
  const href = safeHref(playlist.url);

  return (
    // The ring sits on the inner block so the list's dividers stay square.
    <li>
      <div
        id={playlistRowDomId(playlist.id)}
        // Focusable only from script, so "Show it" can move focus to the row.
        tabIndex={-1}
        className={`scroll-mt-under-header -mx-2 my-1 rounded-lg px-2 py-2 outline-none transition-[background-color,box-shadow] ${
          flash ? "bg-white/[0.05] ring-2 ring-teal-300/30" : ""
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <PlatformBadge platform={playlist.platform} />
          <span className="ml-auto text-xs text-gray-400">
            added <RelativeTime iso={playlist.createdAt} />
          </span>
        </div>

        {titled && <p className="mt-2 break-words text-sm font-semibold leading-snug text-white">{name}</p>}
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={
              titled
                ? "mt-0.5 block w-fit max-w-full break-all rounded text-xs text-gray-400 underline decoration-white/20 underline-offset-2 transition-colors hover:text-white"
                : "mt-2 block w-fit max-w-full break-all rounded text-sm font-semibold leading-snug text-white underline decoration-white/30 underline-offset-2 transition-colors hover:decoration-white"
            }
          >
            {playlist.url}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          <p className={titled ? "mt-0.5 break-all text-xs text-gray-400" : "mt-2 break-all text-sm font-semibold text-white"}>
            {playlist.url}
          </p>
        )}

        {playlist.note && (
          <p className="mt-1.5 whitespace-pre-line break-words border-l-2 border-white/15 pl-2.5 text-sm leading-relaxed text-gray-300">
            {playlist.note}
          </p>
        )}

        <div className="mt-1.5 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <SyncLine playlist={playlist} />
          </div>
          {busy && (
            <span role="status" className="text-xs text-gray-400">
              Deleting…
            </span>
          )}
          <DeleteButton label={name} disabled={busy} onConfirm={onDelete} />
        </div>

        {error && (
          <p role="alert" className="mt-2 text-xs text-red-400">
            {error}
          </p>
        )}
      </div>
    </li>
  );
}

/**
 * Playlists and saved collections the local agent pulls clips from. The site
 * only keeps the list and the agent's report of each sync; the agent opens
 * every playlist, posts each clip through POST /api/humor (a clip already in
 * the bank is a 409 it skips) and PATCHes the playlist with how it went.
 *
 * Self-contained: it loads its own list on mount and never touches the clip
 * list. It renders only inside the page's AuthGate, so the fetch is always
 * made signed in.
 */
export function PlaylistsPanel({ className = "" }: { className?: string }) {
  const [playlists, setPlaylists] = useState<HumorPlaylist[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  /** The existing playlist's id from a 409. */
  const [duplicate, setDuplicate] = useState<string | null>(null);

  const [pendingReveal, setPendingReveal] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const urlRef = useRef<HTMLInputElement>(null);
  // Only the latest list request may write; an older one is a stale answer.
  const requestSeq = useRef(0);

  /** Resolves to the loaded list, or null when the load failed (the error is shown). */
  const load = useCallback(async (): Promise<HumorPlaylist[] | null> => {
    const seq = ++requestSeq.current;
    setLoadError(null);
    try {
      const res = await listHumorPlaylists();
      const list = Array.isArray(res.playlists) ? res.playlists : [];
      if (seq === requestSeq.current) setPlaylists(list);
      return list;
    } catch (e) {
      if (seq === requestSeq.current) setLoadError(humanizeError(e, "Could not load your playlists."));
      return null;
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Scroll to a row once it is in the DOM, move focus to it, and ring it briefly.
  useEffect(() => {
    if (!pendingReveal) return;
    const el = document.getElementById(playlistRowDomId(pendingReveal));
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    el.focus({ preventScroll: true });
    setFlashId(pendingReveal);
    setPendingReveal(null);
  }, [pendingReveal, playlists]);

  useEffect(() => {
    if (!flashId) return;
    const t = setTimeout(() => setFlashId(null), FLASH_MS);
    return () => clearTimeout(t);
  }, [flashId]);

  // The url the server would store for what is typed (normalizePlaylistUrl, so
  // a trailing slash or none is the same playlist): the badge reads its
  // platform, and a loaded playlist with that url is the one the server would
  // 409 with. All of them are loaded (the route returns up to 200), so this
  // check is the server's answer early.
  const candidate = normalizeClipUrlInput(url);
  const canonical = candidate ? normalizePlaylistUrl(candidate) : null;
  const platform = canonical ? detectHumorPlatform(canonical) : null;
  const typedDuplicate = canonical ? (playlists?.find((p) => p.url === canonical) ?? null) : null;
  const duplicateId = duplicate ?? typedDuplicate?.id ?? null;

  function onUrlPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData("text");
    const found = extractFirstUrl(text);
    // Share text around the link is cut down to it; a plain link pastes normally.
    if (found && found !== text.trim()) {
      e.preventDefault();
      setUrl(found);
      setInvalid(null);
      setDuplicate(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const normalized = normalizeClipUrlInput(url);
    if (!normalized) {
      setInvalid(url.trim() ? "That is not an http or https link." : "Paste a playlist link first.");
      urlRef.current?.focus();
      return;
    }
    if (normalized.length > HUMOR_URL_MAX || normalizePlaylistUrl(normalized).length > HUMOR_URL_MAX) {
      setInvalid(`That link is longer than ${HUMOR_URL_MAX} characters.`);
      return;
    }
    setInvalid(null);
    setAddError(null);
    setDuplicate(null);
    setSubmitting(true);
    const sent = { url, name };
    let added = false;
    try {
      // A blank name is left out rather than sent as null or "".
      const playlist = await createHumorPlaylist({ url: normalized, title: name.trim() || undefined });
      setPlaylists((prev) => [playlist, ...(prev ?? []).filter((p) => p.id !== playlist.id)]);
      setFlashId(playlist.id);
      added = true;
    } catch (err) {
      if (err instanceof DuplicateHumorError) setDuplicate(err.id);
      else setAddError(humanizeActionError(err, "Could not add that playlist."));
    } finally {
      setSubmitting(false);
    }
    if (!added) return;
    // Clear only what still holds the submitted text: anything typed while the
    // request was in flight is the next playlist, not this one.
    setUrl((v) => (v === sent.url ? "" : v));
    setName((v) => (v === sent.name ? "" : v));
    urlRef.current?.focus();
  }

  /** Take the user to a playlist: in the list if loaded, else after a reload. */
  async function showPlaylist(id: string) {
    setAddError(null);
    if (playlists?.some((p) => p.id === id)) {
      setPendingReveal(id);
      return;
    }
    const list = await load();
    if (!list) return;
    if (list.some((p) => p.id === id)) {
      setPendingReveal(id);
    } else {
      setDuplicate(null);
      setAddError("That playlist is no longer here. Try adding it again.");
    }
  }

  async function handleDelete(id: string) {
    setRowErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setBusyIds((prev) => new Set(prev).add(id));
    try {
      try {
        await deleteHumorPlaylist(id);
      } catch (e) {
        // Already gone (deleted from another tab or by an agent): same outcome.
        if (!(e instanceof HumorApiError && e.status === 404)) throw e;
      }
      setPlaylists((prev) => (prev ? prev.filter((p) => p.id !== id) : prev));
      setDuplicate((d) => (d === id ? null : d));
    } catch (e) {
      setRowErrors((prev) => ({ ...prev, [id]: humanizeActionError(e, "Could not delete it.") }));
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  return (
    <section
      aria-labelledby="humor-playlists-heading"
      className={`rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 sm:p-4 ${className}`}
    >
      <h2
        id="humor-playlists-heading"
        className="text-[15px] font-semibold leading-snug tracking-[-0.01em] text-white"
      >
        Playlists
      </h2>
      <p className="mt-1 text-sm text-gray-400">
        Add a playlist or saved collection once and the agent pulls every clip in it into the bank,
        new ones included, each time it runs.
      </p>

      <form onSubmit={submit} className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="relative min-w-0 sm:flex-[3]">
          <input
            ref={urlRef}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (invalid) setInvalid(null);
              if (duplicate) setDuplicate(null);
            }}
            onPaste={onUrlPaste}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-label="Playlist link"
            aria-describedby="humor-playlist-platform"
            aria-invalid={invalid ? true : undefined}
            placeholder="Paste a playlist or collection link"
            className={`${inputCls} pr-24`}
          />
          <span
            id="humor-playlist-platform"
            className="pointer-events-none absolute inset-y-0 right-2 flex items-center"
          >
            {platform ? (
              <span className="inline-flex h-5 items-center rounded-md bg-white/[0.06] px-1.5 text-[11px] font-medium uppercase tracking-wide text-gray-300 ring-1 ring-inset ring-white/10">
                <span className="sr-only">Detected platform: </span>
                {PLATFORM_LABEL[platform]}
              </span>
            ) : url.trim() ? (
              <span className="text-[11px] text-gray-400">not a link yet</span>
            ) : null}
          </span>
        </div>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={TITLE_MAX}
          aria-label="Playlist name (optional)"
          placeholder="Name (optional)"
          className={`${inputCls} min-w-0 sm:flex-[2]`}
        />
        <button
          type="submit"
          disabled={submitting || !url.trim()}
          className="min-h-9 shrink-0 rounded-md bg-white px-4 py-2 text-sm font-medium text-black transition-colors hover:bg-gray-200 disabled:opacity-40"
        >
          {submitting ? "Adding…" : "Add playlist"}
        </button>
      </form>
      {invalid && (
        <p role="alert" className="mt-2 text-xs text-red-400">
          {invalid}
        </p>
      )}

      <div aria-live="polite" className="mt-2 min-h-5 text-sm">
        {duplicateId && (
          <p className="text-gray-300">
            Already added.{" "}
            <button type="button" onClick={() => void showPlaylist(duplicateId)} className={linkButtonCls}>
              Show it
            </button>
          </p>
        )}
        {addError && (
          <p role="alert" className="text-red-400">
            {addError}
          </p>
        )}
      </div>

      {playlists === null ? (
        loadError ? (
          <div className="py-3">
            <LoadError message={loadError} onRetry={() => void load()} />
          </div>
        ) : (
          <div role="status" aria-label="Loading playlists">
            <span className="sr-only">Loading playlists…</span>
            <PlaylistRowSkeletons />
          </div>
        )
      ) : (
        <>
          {loadError && (
            <div className="mb-2">
              <LoadError message={loadError} onRetry={() => void load()} stale />
            </div>
          )}
          {playlists.length === 0 ? (
            <p className="rounded-lg border border-dashed border-white/10 px-4 py-6 text-center text-sm text-gray-400">
              No playlists yet. Add one above and the agent picks it up on its next run.
            </p>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {playlists.map((playlist) => (
                <PlaylistRow
                  key={playlist.id}
                  playlist={playlist}
                  busy={busyIds.has(playlist.id)}
                  flash={flashId === playlist.id}
                  error={rowErrors[playlist.id] ?? null}
                  onDelete={() => void handleDelete(playlist.id)}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
