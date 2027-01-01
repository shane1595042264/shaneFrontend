"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import Link from "@/components/transition-link";
import { PLATFORM_LABEL, PlatformBadge } from "@/components/humor/clip-card";
import { responsiveTableComponents } from "@/lib/markdown-table";
import { MarkdownEditor } from "@shane/ui";
import type { KnowledgeEntry, KnowledgeConnection } from "@/lib/knowledge-api";
import {
  DANCE_CATEGORY,
  KnowledgeEntryNotFoundError,
  canReciteEntry,
  fetchEntry,
  enrichEntryApi,
  deleteConnection,
  createConnection,
  isDanceCard,
  updateEntry,
} from "@/lib/knowledge-api";
import { MAX_CATEGORY_LEN, reciteHref, type ViewFilter } from "@/lib/knowledge-filter";
import { parseDanceReference, youtubeEmbedSrc, type DanceReference } from "@/lib/dance-reference";
import { uploadImage } from "@/lib/api/images";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { KnowledgeCommentsThread } from "./comments-thread";
import { NotedMarkdown, ReaderNotesScope } from "@/components/notes/reader-notes-scope";
import { OrphanNotes } from "@/components/notes/inline-notes";
import { MemorizationLocations } from "./memorization-locations";
import { informativeLanguage } from "./entry-card";
import { FOCUS_RING, FOCUS_RING_OFFSET } from "./focus-ring";
import { PracticeButton } from "@/components/practice/practice-button";
import { useScrollLock } from "@/lib/use-scroll-lock";
import { humanizeActionError } from "@/lib/humanize-error";

interface EntryDetailProps {
  entryId: string;
  allEntries: KnowledgeEntry[];
  currentUserId: string | null;
  onClose: () => void;
  onEntryUpdated: () => void;
  /**
   * The entry id no longer resolves. The panel stays open on its not-found
   * message; the page uses this to drop ?entry= so a reload does not retry a
   * dead id (SHAN-501).
   */
  onNotFound?: () => void;
  /**
   * The /knowledge view behind the panel. Recite carries it, so its back
   * links return to the same filtered list with this card open.
   */
  view: ViewFilter;
  /** Every category in use: the edit form's suggestions. */
  categories: string[];
}

const CONNECTION_TYPES = [
  "synonym",
  "antonym",
  "related",
  "translation",
  "root",
] as const;

export function EntryDetail({
  entryId,
  allEntries,
  currentUserId,
  onClose,
  onEntryUpdated,
  onNotFound,
  view,
  categories,
}: EntryDetailProps) {
  const [entry, setEntry] = useState<KnowledgeEntry | null>(null);
  const [connections, setConnections] = useState<KnowledgeConnection[]>([]);
  const [connectedEntries, setConnectedEntries] = useState<KnowledgeEntry[]>([]);
  const [enriching, setEnriching] = useState(false);
  const [showConnectForm, setShowConnectForm] = useState(false);
  const [connectTarget, setConnectTarget] = useState("");
  const [connectType, setConnectType] = useState<string>("related");
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<"copied" | "error" | null>(
    null
  );
  const [editing, setEditing] = useState(false);
  const [editWord, setEditWord] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editDefinition, setEditDefinition] = useState("");
  const [editExample, setEditExample] = useState("");
  const [saving, setSaving] = useState(false);
  const containerRef = useFocusTrap<HTMLDivElement>();
  useScrollLock();

  useEffect(() => {
    loadEntry();
  }, [entryId]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      // A dialog opened from inside this one (Practice's setup modal) sits
      // later in the DOM; its Escape is for it alone, not for the card too.
      const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (open.length > 0 && open[open.length - 1] !== containerRef.current) return;
      onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function loadEntry() {
    setError(null);
    setNotFound(false);
    try {
      const data = await fetchEntry(entryId);
      setEntry(data.entry);
      setConnections(data.connections);
      setConnectedEntries(data.connectedEntries);
    } catch (err) {
      // A 404 is terminal - the row is gone, so there is nothing to retry and
      // the URL should stop pointing at it.
      if (err instanceof KnowledgeEntryNotFoundError) {
        setNotFound(true);
        onNotFound?.();
        return;
      }
      setError("Failed to load entry details.");
    }
  }

  async function copyLink() {
    // Deliberately filter-free: the shared link should open this entry, not
    // reproduce whatever the sender happened to have filtered to.
    const url = `${window.location.origin}/knowledge?entry=${entryId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopyFeedback("copied");
    } catch {
      setCopyFeedback("error");
    }
    setTimeout(() => setCopyFeedback(null), 2000);
  }

  // SHAN-637: the enrich response is the saved row (the same shape GET returns)
  // and enrich never touches connections, so there is no refetch whose failure
  // could read as a failed enrich.
  async function handleEnrich() {
    setEnriching(true);
    setError(null);
    try {
      setEntry(await enrichEntryApi(entryId));
      onEntryUpdated();
    } catch (err) {
      setError(humanizeActionError(err, "Failed to enrich entry."));
    } finally {
      setEnriching(false);
    }
  }

  function startEdit() {
    if (!entry) return;
    setEditWord(entry.word);
    setEditCategory(entry.category);
    setEditDefinition(entry.definition ?? "");
    setEditExample(entry.exampleSentence ?? "");
    setError(null);
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setError(null);
  }

  async function saveEdit() {
    if (!entry || saving) return;
    const trimmedWord = editWord.trim();
    if (!trimmedWord) {
      setError("Title cannot be empty.");
      return;
    }
    // Stored lowercase, as the API stores it: a phone capitalizes the field,
    // and "Dance" has to be the dance category.
    const trimmedCategory = editCategory.trim().toLowerCase();
    if (!trimmedCategory) {
      setError("Category cannot be empty.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await updateEntry(entryId, {
        word: trimmedWord,
        // Only a changed category goes out, so an edit that never touched it
        // can't rewrite how it is stored; another casing is no change. A
        // clash with another card's word/language/category comes back as a
        // 409 whose message shows in the alert above.
        ...(trimmedCategory !== entry.category.trim().toLowerCase() ? { category: trimmedCategory } : {}),
        // An emptied field goes out as null: the API ignores "" (SHAN-693).
        definition: editDefinition.trim() || null,
        exampleSentence: editExample.trim() || null,
      });
      setEntry(updated);
      setEditing(false);
      onEntryUpdated();
    } catch (err: any) {
      setError(humanizeActionError(err, "Failed to save changes."));
    } finally {
      setSaving(false);
    }
  }

  async function handleAddConnection() {
    if (!connectTarget) return;
    try {
      await createConnection({
        fromWordId: entryId,
        toWordId: connectTarget,
        connectionType: connectType,
      });
      setShowConnectForm(false);
      setConnectTarget("");
      await loadEntry();
    } catch (err: any) {
      setError(humanizeActionError(err, "Failed to add connection."));
    }
  }

  async function handleDeleteConnection(connId: string) {
    try {
      await deleteConnection(connId);
      await loadEntry();
    } catch (err: any) {
      setError(humanizeActionError(err, "Failed to delete connection."));
    }
  }

  const canEdit =
    !!currentUserId && (entry?.createdBy === null || entry?.createdBy === currentUserId);

  if (!entry) {
    return (
      <Shell
        containerRef={containerRef}
        onClose={onClose}
        label={notFound ? "Entry not found" : "Loading entry"}
        busy={!error && !notFound}
      >
        <div className="px-6 py-8 md:px-8">
          {notFound ? (
            <div className="space-y-4 text-center">
              <p className="text-[15px] text-gray-200">This entry no longer exists.</p>
              <p className="text-sm text-gray-400">
                It was probably deleted after the link was shared.
              </p>
              <button onClick={onClose} className={quietButton}>
                Back to entries
              </button>
            </div>
          ) : error ? (
            <div className="space-y-4 text-center">
              <p className="text-sm text-red-300">{error}</p>
              <div className="flex justify-center gap-2">
                <button onClick={loadEntry} className={primaryButton}>
                  Retry
                </button>
                <button onClick={onClose} className={quietButton}>
                  Close
                </button>
              </div>
            </div>
          ) : (
            <div role="status" aria-label="Loading entry">
              <span className="sr-only">Loading entry…</span>
              <div className="h-3 w-32 animate-pulse rounded bg-white/[0.06]" />
              <div className="mt-3 h-9 w-48 animate-pulse rounded-lg bg-white/[0.06]" />
              <div className="mt-5 flex gap-2">
                <div className="h-10 w-28 animate-pulse rounded-full bg-white/[0.06]" />
                <div className="h-10 w-16 animate-pulse rounded-full bg-white/[0.06]" />
              </div>
              <div className="mt-8 space-y-2.5">
                <div className="h-4 w-11/12 animate-pulse rounded bg-white/[0.06]" />
                <div className="h-4 w-10/12 animate-pulse rounded bg-white/[0.06]" />
                <div className="h-4 w-2/3 animate-pulse rounded bg-white/[0.06]" />
              </div>
              <div className="mt-8 h-16 w-full animate-pulse rounded-xl bg-white/[0.04]" />
            </div>
          )}
        </div>
      </Shell>
    );
  }

  const otherEntries = allEntries.filter((e) => e.id !== entryId);
  const labels = (entry.labels as string[] | null) ?? [];
  const hasSource = sourceHasContent(entry.source);
  // A dance card needs no definition: it is danced, not typed (owner request).
  const canRecite = canEdit && canReciteEntry(entry);
  // Dancing it is what the owner opens a dance card for, so Dance it takes
  // the one white button and Practice steps back (owner request). Anyone
  // else keeps Practice as the primary.
  const danceIt = canRecite && isDanceCard(entry);
  // A dance card's definition is a reference link plus notes (owner request).
  // The link shows the way the recite card shows it, as a player or a link
  // out, and the notes as the text, so no raw URL is left on the page.
  const reference = isDanceCard(entry) ? parseDanceReference(entry.word, entry.definition) : null;
  const definitionText = reference?.url ? reference.notes : entry.definition;
  // A dance card with nothing saved to watch or read says so, as the grid and
  // the recite card do, instead of leaving an empty band under the header.
  const noReference = !!reference && !reference.url && !definitionText?.trim();
  const language = informativeLanguage(entry);
  // "dance" is always offered: the edit form is the only way to turn an
  // existing card into a dance card, and no card may be one yet.
  const categoryOptions = [...new Set([...categories, DANCE_CATEGORY])];

  return (
    <Shell containerRef={containerRef} onClose={onClose} labelledBy="entry-detail-title">
      {/* The header stays put while the body scrolls, so Practice and Close
          are always one click away however long the card is. */}
      <header className="shrink-0 border-b border-white/[0.06] px-6 pb-5 pt-6 md:px-8 md:pt-7">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-400">
              <span className="capitalize text-gray-300">{entry.category}</span>
              {language && <span>{language}</span>}
              {entry.partOfSpeech && <span className="italic">{entry.partOfSpeech}</span>}
            </p>
            <h2
              id="entry-detail-title"
              className="mt-2 text-3xl font-semibold leading-[1.1] tracking-[-0.03em] text-white [overflow-wrap:anywhere] md:text-4xl"
            >
              {entry.word}
            </h2>
            {entry.pronunciation && (
              <p className="mt-1.5 font-mono text-sm text-gray-400">{entry.pronunciation}</p>
            )}
          </div>
          <div className="-mr-2 flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={copyLink}
              aria-label="Copy link to this entry"
              title="Copy link to this entry"
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm text-gray-400 transition-colors hover:bg-white/[0.06] hover:text-white ${FOCUS_RING}`}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
              {copyFeedback === "copied" ? "Copied" : copyFeedback === "error" ? "Failed" : "Link"}
            </button>
            <button
              onClick={onClose}
              aria-label="Close"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full text-xl leading-none text-gray-400 transition-colors hover:bg-white/[0.06] hover:text-white ${FOCUS_RING}`}
            >
              &times;
            </button>
          </div>
          <span aria-live="polite" className="sr-only">
            {copyFeedback === "copied"
              ? "Link copied to clipboard"
              : copyFeedback === "error"
                ? "Failed to copy link"
                : ""}
          </span>
        </div>

        {!editing && (
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {/* Deciding on ownership here never touches the prerendered page
                (SHAN-492/509): the panel draws this row only once its
                client-side load has the entry. */}
            {danceIt && (
              <Link href={reciteHref(view, { entry: entry.id })} className={primaryButton}>
                Dance it
              </Link>
            )}
            {/* The same button as on the card in the grid: a practice-mode
                session for this one card, set up on first use. It decides
                auth on click, so it shows for everyone, as it does there. */}
            <PracticeButton
              itemId={entry.id}
              itemName={entry.word}
              className={danceIt ? quietButton : primaryButton}
            />
            {/* Mirrors backend ownership rule in PUT /api/knowledge/entries/:id
                (SHAN-222), which POST .../enrich shares since SHAN-570 and
                recite since SHAN-575: must be signed in AND either the creator
                or a legacy entry whose createdBy is null. Anyone else would
                only ever get a 401/403. */}
            {canEdit && (
              <>
                {canRecite && !danceIt && (
                  <Link href={reciteHref(view, { entry: entry.id })} className={quietButton}>
                    Recite
                  </Link>
                )}
                <button onClick={startEdit} className={quietButton}>
                  Edit
                </button>
                <button onClick={handleEnrich} disabled={enriching} className={quietButton}>
                  {enriching ? "Enriching…" : "Re-enrich with AI"}
                </button>
              </>
            )}
          </div>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-8 pt-6 md:px-8">
        {error && (
          <div
            role="alert"
            className="mb-6 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-200 ring-1 ring-inset ring-red-500/20"
          >
            {error}
          </div>
        )}

        {editing ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <label htmlFor="knowledge-edit-title" className="block text-sm text-gray-400">
                Title
              </label>
              <input
                id="knowledge-edit-title"
                type="text"
                value={editWord}
                onChange={(e) => setEditWord(e.target.value)}
                className="h-10 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 text-[15px] text-white transition-colors focus:border-white/25 focus:outline-none"
              />
            </div>
            {/* The only way to change an existing card's category, which is
                what makes a card a dance card (owner request): the note
                classifier only ever says vocabulary, coding or general. */}
            <div className="space-y-2">
              <label htmlFor="knowledge-edit-category" className="block text-sm text-gray-400">
                Category
              </label>
              {/* Chrome's suggestion button is a white triangle that shows on
                  hover and focus and matches no other control here. It stays
                  in place, invisible, and still opens the list (Safari's
                  button likewise); the chevron drawn over it, a select's
                  size and weight, lets the click through. */}
              <div className="relative">
                <input
                  id="knowledge-edit-category"
                  type="text"
                  list="knowledge-edit-categories"
                  maxLength={MAX_CATEGORY_LEN}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-describedby="knowledge-edit-category-help"
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="peer h-10 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 text-[15px] text-white transition-colors focus:border-white/25 focus:outline-none [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-list-button]:opacity-0"
                />
                {/* right-5 centers it on Chrome's button, which ends at the
                    input's 14px padding and is 20px wide. */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 10 6"
                  className="pointer-events-none absolute right-5 top-1/2 h-1.5 w-2.5 -translate-y-1/2 text-gray-400 transition-colors peer-hover:text-gray-300 peer-focus:text-gray-200"
                >
                  <path
                    d="M1 1l4 4 4-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <datalist id="knowledge-edit-categories">
                {categoryOptions.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              {/* Pretty wrapping, so a phone doesn't leave one word alone on the last line. */}
              <p id="knowledge-edit-category-help" className="text-pretty text-[13px] text-gray-400">
                Dance cards are danced in Recite instead of typed.
              </p>
            </div>
            <div className="space-y-2">
              <label className="block text-sm text-gray-400">Definition</label>
              <MarkdownEditor
                value={editDefinition}
                onChange={setEditDefinition}
                placeholder="Definition. Paste or drop an image to embed it."
                minHeight="6rem"
                onImageUpload={uploadImage}
                onSubmit={saveEdit}
              />
            </div>
            <div className="space-y-2">
              <label className="block text-sm text-gray-400">Example</label>
              <MarkdownEditor
                value={editExample}
                onChange={setEditExample}
                placeholder="Example sentence (optional). Paste or drop an image to embed it."
                minHeight="6rem"
                onImageUpload={uploadImage}
                onSubmit={saveEdit}
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button onClick={cancelEdit} disabled={saving} className={quietButton}>
                Cancel
              </button>
              <button onClick={saveEdit} disabled={saving} className={primaryButton}>
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            {/* SHAN-596: select words in the definition or the example to
                note them or have them explained, privately. */}
            <ReaderNotesScope surface="knowledge" resourceId={entry.id} title={entry.word}>
              <div className="space-y-6">
                {reference?.url && (
                  <DanceReferenceLink key={entry.id} word={entry.word} reference={reference} />
                )}
                {noReference && (
                  <p className="text-sm text-gray-400">
                    No reference yet.{canEdit && " Edit to add a link."}
                  </p>
                )}
                {/* A dance card's notes keep their line breaks ("How to: ...",
                    "Why it wins: ..."), as on the recite card. */}
                {definitionText && (
                  <NotedMarkdown
                    target="definition"
                    content={definitionText}
                    components={responsiveTableComponents}
                    className={`prose prose-invert max-w-none text-[16px] leading-7 text-gray-200 prose-p:my-2 first:prose-p:mt-0 ${
                      reference?.url ? "whitespace-pre-line" : ""
                    }`}
                  />
                )}

                {entry.exampleSentence && (
                  <figure className="rounded-xl bg-white/[0.025] px-4 py-3 ring-1 ring-inset ring-white/[0.06]">
                    <figcaption className="text-xs text-gray-400">Example</figcaption>
                    <NotedMarkdown
                      target="example"
                      content={entry.exampleSentence}
                      components={responsiveTableComponents}
                      className={`prose prose-invert prose-sm mt-1 max-w-none text-gray-200 prose-p:my-1 ${
                        looksLikeCode(entry.exampleSentence) ? "font-mono" : "italic"
                      }`}
                    />
                  </figure>
                )}
              </div>
              <OrphanNotes />
            </ReaderNotesScope>

            {(labels.length > 0 || hasSource) && (
              <dl className="grid gap-x-6 gap-y-5 border-t border-white/[0.06] pt-6 text-sm sm:grid-cols-[5.5rem_1fr]">
                {labels.length > 0 && (
                  <>
                    <dt className="text-gray-400 sm:pt-1">Labels</dt>
                    <dd className="flex flex-wrap gap-1.5">
                      {labels.map((label) => (
                        <span
                          key={label}
                          className="inline-flex h-7 items-center rounded-full bg-white/[0.04] px-2.5 text-xs text-gray-300 ring-1 ring-inset ring-white/[0.08]"
                        >
                          #{label}
                        </span>
                      ))}
                    </dd>
                  </>
                )}
                {hasSource && (
                  <>
                    <dt className="text-gray-400">Source</dt>
                    <dd>
                      <EntrySource source={entry.source} />
                    </dd>
                  </>
                )}
              </dl>
            )}

            <div className="border-t border-white/[0.06] pt-6">
              <MemorizationLocations
                entry={entry}
                canEdit={canEdit}
                onUpdated={(updated) => {
                  setEntry(updated);
                  onEntryUpdated();
                }}
              />
            </div>
          </div>
        )}

        {/* Connections */}
        <section className="mt-8 border-t border-white/[0.06] pt-6" aria-labelledby="connections-heading">
          <div className="mb-3 flex items-center justify-between">
            <h3 id="connections-heading" className="text-sm font-medium text-white">
              Connections
              {connections.length > 0 && (
                <span className="ml-2 font-mono text-xs tabular-nums text-gray-400">
                  {connections.length}
                </span>
              )}
            </h3>
            {canEdit && (
              <button
                onClick={() => setShowConnectForm(!showConnectForm)}
                className={`inline-flex h-8 items-center rounded-full px-3 text-sm text-gray-300 transition-colors hover:bg-white/[0.06] hover:text-white ${FOCUS_RING}`}
              >
                {showConnectForm ? "Cancel" : "+ Connect"}
              </button>
            )}
          </div>

          {showConnectForm && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-white/[0.025] p-3 ring-1 ring-inset ring-white/[0.06]">
              {/* SHAN-532: toggle-hidden, so Lighthouse scored /knowledge clean
                  while these two were as anonymous as the /vocabulary filters. */}
              <select
                aria-label="Entry to connect"
                value={connectTarget}
                onChange={(e) => setConnectTarget(e.target.value)}
                className="h-9 min-w-[140px] flex-1 rounded-lg border border-white/10 bg-gray-950 px-2.5 text-sm text-white focus:border-white/25 focus:outline-none"
              >
                <option value="">Select entry...</option>
                {otherEntries.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.word} ({e.category}/{e.language})
                  </option>
                ))}
              </select>
              <select
                aria-label="Connection type"
                value={connectType}
                onChange={(e) => setConnectType(e.target.value)}
                className="h-9 rounded-lg border border-white/10 bg-gray-950 px-2.5 text-sm text-white focus:border-white/25 focus:outline-none"
              >
                {CONNECTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <button
                onClick={handleAddConnection}
                disabled={!connectTarget}
                className={`inline-flex h-9 items-center rounded-full bg-white px-4 text-sm font-medium text-black transition-[background-color,transform] hover:bg-gray-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-gray-400 ${FOCUS_RING} ${FOCUS_RING_OFFSET}`}
              >
                Add
              </button>
            </div>
          )}

          {connections.length === 0 ? (
            <p className="text-sm text-gray-400">No connections yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {connections.map((conn) => {
                const isFrom = conn.fromWordId === entryId;
                const otherId = isFrom ? conn.toWordId : conn.fromWordId;
                const otherEntry = connectedEntries.find((e) => e.id === otherId);
                return (
                  <li
                    key={conn.id}
                    className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.025] py-2 pl-3 pr-1.5 text-sm ring-1 ring-inset ring-white/[0.06]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="shrink-0 font-mono text-xs text-gray-400">
                        {conn.connectionType}
                      </span>
                      <span className="truncate text-gray-200">
                        <span aria-hidden="true" className="text-gray-400">
                          {isFrom ? "→" : "←"}
                        </span>{" "}
                        {otherEntry?.word || "Unknown"}
                      </span>
                      {otherEntry?.language && (
                        <span className="shrink-0 text-xs text-gray-400">{otherEntry.language}</span>
                      )}
                    </div>
                    {canEdit && (
                      <button
                        onClick={() => handleDeleteConnection(conn.id)}
                        aria-label="Delete connection"
                        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-red-500/15 hover:text-red-300 ${FOCUS_RING}`}
                      >
                        &times;
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <KnowledgeCommentsThread entryId={entryId} entryAuthorId={entry.createdBy} />
      </div>
    </Shell>
  );
}

// FOCUS_RING is the site's keyboard focus ring. It is inset on a control with
// its own ring-1 ring-inset border, and offset on the white button so it shows.
const buttonBase = `inline-flex h-10 items-center justify-center rounded-full px-4 text-sm transition-[background-color,color,transform] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;
const primaryButton = `${buttonBase} bg-white px-5 font-medium text-black hover:bg-gray-200 ${FOCUS_RING_OFFSET}`;
const quietButton = `${buttonBase} text-gray-300 ring-1 ring-inset ring-white/10 hover:bg-white/[0.06] hover:text-white`;
/** The recite card's reference control, so a reference looks the same in both places. */
const referencePill = `inline-flex h-9 items-center gap-2 rounded-full px-3 text-[13px] text-gray-300 ring-1 ring-inset ring-white/10 transition-[background-color,color,transform] hover:bg-white/[0.06] hover:text-white active:scale-[0.98] ${FOCUS_RING}`;
/**
 * A Short's width, set by its 9:16 height: the recite card's min(60vh, 560px),
 * capped where the panel is too short to show all of it with room to spare.
 * 88vh is the panel's own cap (Shell). From 640px the rem is the owner's
 * header (about 11rem), the toggle row above the player and the frame's
 * padding, so the whole frame shows under the toggle without scrolling.
 * Below 640px the header alone is about 17.5rem (the title and the buttons
 * wrap), so the toggle is let go: opening scrolls it away and brings the
 * whole frame into view. 12rem is the floor for a phone held sideways, where
 * a frame that small still beats one that can't be watched; it scrolls.
 */
const SHORT_WIDTH =
  "w-[calc(max(12rem,min(60vh,560px,88vh_-_20.75rem))*0.5625)] sm:w-[calc(max(12rem,min(60vh,560px,88vh_-_18rem))*0.5625)]";
const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;
/** The player opens downward from the toggle; with reduced motion it just appears. */
const heightReveal = { closed: { height: 0, opacity: 0 }, open: { height: "auto", opacity: 1 } };
const fadeReveal = { closed: { opacity: 0 }, open: { opacity: 1 } };

/** The nearest scrolling box around `el`: the panel's body, below its fixed header. */
function scrollBody(el: HTMLElement): HTMLElement | null {
  for (let box = el.parentElement; box; box = box.parentElement) {
    const overflow = getComputedStyle(box).overflowY;
    if (overflow === "auto" || overflow === "scroll") return box;
  }
  return null;
}

/**
 * A dance card's reference link, as the recite card shows it (owner request).
 * A YouTube video plays here, behind a toggle: the player mounts only while
 * open, so it loads nothing until asked and closing it stops the video. A
 * link that can't play here (an Instagram reel) opens in a new tab.
 */
function DanceReferenceLink({ word, reference }: { word: string; reference: DanceReference }) {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion() ?? false;
  const playerId = useId();
  const blockRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  // Set in the click itself: a Hide pressed while the player is still opening
  // ends that opening too, and its completion must not scroll the panel.
  const openRef = useRef(false);
  const { url, platform, youtube: video } = reference;
  if (!url) return null;

  if (!video) {
    // The badge already names the platform, so the words don't repeat it
    // ("INSTAGRAM Watch", as on the recite card); a screen reader, which
    // skips the badge, still hears "Watch on Instagram".
    const known = !!platform && platform !== "other";
    return (
      <div>
        <a href={url} target="_blank" rel="noopener noreferrer" className={referencePill}>
          {known ? (
            <>
              <span aria-hidden="true" className="inline-flex">
                <PlatformBadge platform={platform} />
              </span>
              Watch<span className="sr-only"> on {PLATFORM_LABEL[platform]}</span>
            </>
          ) : (
            "Open link"
          )}
          <span aria-hidden="true">&#8599;</span>
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
    );
  }

  return (
    // The toggle row and the player, which opening brings into view (see
    // below); the margins keep 8px on whichever side ends up at an edge.
    <div ref={blockRef} className="scroll-mt-2 scroll-mb-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          ref={toggleRef}
          type="button"
          aria-expanded={open}
          aria-controls={playerId}
          onClick={() => {
            openRef.current = !open;
            setOpen(!open);
          }}
          className={referencePill}
        >
          <span aria-hidden="true" className="inline-flex">
            <PlatformBadge platform="youtube" />
          </span>
          {open ? "Hide" : "Show"} reference
          <span className="sr-only">, {PLATFORM_LABEL.youtube}</span>
        </button>
        {open && (
          // "Open" alone below sm, as on the recite card: the badge already says YouTube.
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={`-mr-2 ml-auto shrink-0 rounded-full px-2 py-2 text-[13px] text-gray-400 transition-colors hover:text-white ${FOCUS_RING}`}
          >
            Open<span className="sr-only sm:not-sr-only"> on YouTube</span>
            <span aria-hidden="true"> &#8599;</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
      </div>
      <div id={playerId}>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              key="player"
              variants={reduce ? fadeReveal : heightReveal}
              initial="closed"
              animate="open"
              exit="closed"
              transition={reduce ? { duration: 0 } : { duration: 0.4, ease: EASE_OUT_EXPO }}
              // Under a long title the opened player can end below the panel's
              // fold; bring it into view once. When the toggle row and the
              // player fit in the panel's body together, show both. When they
              // don't (a phone, or a laptop with a two-line title), the toggle
              // is let go: the player's top goes to the body's top, so the
              // whole frame shows, YouTube's controls included, and the row
              // sits wholly above. If even the player is too tall, the video
              // itself is centred, so all of it still shows when it can. A
              // toggle opened from the keyboard stays in view, with focus on
              // it: the block's top goes to the body's top instead. Showing
              // just the player's bottom used to leave the row half under the
              // panel's header. "instant" with reduced motion, because "auto"
              // defers to CSS scroll-behavior.
              onAnimationComplete={(done) => {
                const block = blockRef.current;
                const player = playerRef.current;
                if (done !== "open" || !openRef.current || !block || !player) return;
                const behavior = reduce ? "instant" : "smooth";
                const room = scrollBody(block)?.clientHeight ?? window.innerHeight;
                const fits = block.offsetHeight + 16 <= room;
                const frame = player.querySelector("iframe");
                if (fits) block.scrollIntoView({ block: "nearest", behavior });
                else if (toggleRef.current?.matches(":focus-visible")) block.scrollIntoView({ block: "start", behavior });
                else if (player.offsetHeight > room && frame && frame.offsetHeight <= room)
                  frame.scrollIntoView({ block: "center", behavior });
                else player.scrollIntoView({ block: "start", behavior });
              }}
              ref={playerRef}
              className="overflow-hidden"
            >
              {/* A Short is 9:16 and bounded by height, and its frame hugs it
                  rather than spanning the panel with empty sides; a watch
                  link fills the width at 16:9. */}
              <div className="pt-3">
                <div
                  className={`overflow-hidden rounded-2xl bg-white/[0.02] ring-1 ring-inset ring-white/[0.06] ${
                    video.vertical ? "mx-auto w-fit max-w-full p-3" : "sm:p-3"
                  }`}
                >
                  <div className={video.vertical ? `aspect-[9/16] max-w-full ${SHORT_WIDTH}` : "aspect-video w-full"}>
                    <iframe
                      src={youtubeEmbedSrc(video)}
                      title={`Reference video for ${word}`}
                      // Fullscreen comes from allowFullScreen, as in YouTube's own
                      // embed code; naming it in allow too makes Chrome warn.
                      allow="autoplay; encrypted-media; picture-in-picture"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                      className={`h-full w-full ${video.vertical ? "rounded-xl" : "sm:rounded-xl"}`}
                    />
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/** Brackets, semicolons, pipes or arrows: an example that is code reads better in mono. */
function looksLikeCode(text: string): boolean {
  return /[{}();|]|=>|::|\$ /.test(text);
}

/** Overlay plus panel. The panel is a column: fixed header, scrolling body. */
function Shell({
  containerRef,
  onClose,
  label,
  labelledBy,
  busy,
  children,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
  label?: string;
  labelledBy?: string;
  busy?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-busy={busy}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[min(88vh,56rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-gray-950 shadow-[0_40px_120px_-40px_rgb(0_0_0/0.9)]"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

function sourceHasContent(source: KnowledgeEntry["source"]): boolean {
  if (!source) return false;
  const { app, book, author, location, rawContext } = source;
  return !!(app || book || author || location || rawContext);
}

function EntrySource({ source }: { source: KnowledgeEntry["source"] }) {
  if (!source || !sourceHasContent(source)) return null;
  const { app, book, author, location, rawContext } = source;

  return (
    <div className="space-y-2">
      {(book || author || app) && (
        <p className="text-gray-200">
          {book && <span className="italic">{book}</span>}
          {book && author && <span className="text-gray-400"> by </span>}
          {author && <span>{author}</span>}
          {app && (
            <span className={book || author ? "ml-2 text-gray-400" : "text-gray-400"}>
              via {app}
            </span>
          )}
        </p>
      )}
      {location && <p className="text-xs text-gray-400">{location}</p>}
      {rawContext && (
        <blockquote className="line-clamp-4 border-l-2 border-white/10 pl-3 text-[13px] leading-relaxed text-gray-400">
          {rawContext}
        </blockquote>
      )}
    </div>
  );
}
