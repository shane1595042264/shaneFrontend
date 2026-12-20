"use client";

import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { isDanceCard, type KnowledgeEntry } from "@/lib/knowledge-api";
import { MemoryMeter } from "@/components/knowledge/memory-meter";
import { PlatformBadge } from "@/components/humor/clip-card";
import { parseDanceReference } from "@/lib/dance-reference";
import { stripMarkdown } from "@/lib/journal-text";
import { FOCUS_RING } from "@/components/knowledge/focus-ring";

/** Location chips shown on a card preview before collapsing the rest into "+N more". */
const MAX_PREVIEW_LOCATIONS = 4;
/** Labels shown before the rest collapse into "+N". */
const MAX_PREVIEW_LABELS = 4;
/**
 * A place chip on a card. A long place stays on one line, cut short with its
 * full name on hover, as recite shows it; wrapped, the chip would turn into a
 * centred two-line capsule.
 */
const PLACE_CHIP =
  "min-w-0 max-w-full rounded-full bg-teal-400/[0.07] px-2 py-0.5 text-xs text-teal-200 ring-1 ring-inset ring-teal-300/15";

/**
 * Languages that say nothing about a card. The classifier files most concept
 * cards under "general", and printing that on 40 cards was noise, not a fact.
 * Dance cards are saved as "n/a".
 */
const UNINFORMATIVE_LANGUAGES = new Set(["general", "n/a", "none", ""]);

/**
 * The card's language if it tells the reader something, else null: not one of
 * the placeholders above, and not a repeat of the category. The grid and the
 * card panel both print it by this rule, so neither says "Dance n/a".
 */
export function informativeLanguage(entry: Pick<KnowledgeEntry, "language" | "category">): string | null {
  const language = (entry.language ?? "").trim();
  const key = language.toLowerCase();
  if (UNINFORMATIVE_LANGUAGES.has(key) || key === (entry.category ?? "").trim().toLowerCase()) return null;
  return language;
}

interface EntryCardProps {
  entry: KnowledgeEntry;
  index: number;
  onClick: (entry: KnowledgeEntry) => void;
  onDelete: (id: string) => void;
  deleting?: boolean;
  canDelete: boolean;
  editMode: boolean;
  selected: boolean;
  onToggleSelect: (index: number, shiftKey: boolean) => void;
  /** Filter the grid by a memorization location clicked on this card (SHAN-486). */
  onSelectLocation?: (location: string) => void;
  actions?: ReactNode;
}

export function EntryCard({
  entry,
  index,
  onClick,
  onDelete,
  deleting,
  canDelete,
  editMode,
  selected,
  onToggleSelect,
  onSelectLocation,
  actions,
}: EntryCardProps) {
  // SHAN-486: surface the memorization locations on the preview card, not just in
  // the detail panel. Older rows can come back without the jsonb column populated.
  const locations = entry.memorizationLocations ?? [];
  const visibleLocations = locations.slice(0, MAX_PREVIEW_LOCATIONS);
  const hiddenLocationCount = locations.length - visibleLocations.length;
  const labels = ((entry.labels as string[]) ?? []).filter(Boolean);
  const language = informativeLanguage(entry);

  function handleCardClick(e: MouseEvent<HTMLDivElement>) {
    if (editMode) {
      // In edit mode the whole card acts as a checkbox row; shift-click selects ranges.
      onToggleSelect(index, e.shiftKey);
      return;
    }
    onClick(entry);
  }

  // SHAN-701: the edit-mode checkbox row has to be reachable without a mouse.
  function handleCardKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!editMode || e.target !== e.currentTarget) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      onToggleSelect(index, e.shiftKey);
    }
  }

  // SHAN-701: definitions are markdown (the detail dialog renders them), so the
  // preview reads the plain text instead of printing image and link syntax. A
  // definition that is only a pasted image strips to nothing; say so instead of
  // leaving the card blank.
  const preview = stripMarkdown(entry.definition ?? "").replace(/\s+/g, " ").trim();
  const imageOnly = !preview && /!\[[^\]]*\]\([^)]*\)/.test(entry.definition ?? "");
  // A dance card's definition is mostly a video link, and a raw URL made a
  // poor preview: name the platform instead and show the notes around it
  // (owner request). An image-only definition keeps saying "Image".
  const dance =
    isDanceCard(entry) && !imageOnly ? parseDanceReference(entry.word, entry.definition) : null;

  // SHAN-576: .spot is the site's pointer-lit card (components/aura.tsx writes
  // its light coordinates), so these cards match the homepage's instead of
  // being the one flat grid left on the site.
  const cardClasses = [
    "spot group relative flex h-full cursor-pointer flex-col rounded-xl border p-4 transition-[background-color,border-color]",
    editMode && selected
      ? "border-blue-400/50 bg-blue-500/[0.12] hover:bg-blue-500/[0.16]"
      : "border-white/[0.08] bg-white/[0.025] hover:border-white/15 hover:bg-white/[0.04]",
  ].join(" ");

  return (
    <div
      onClick={handleCardClick}
      onKeyDown={handleCardKeyDown}
      className={cardClasses}
      role={editMode ? "checkbox" : undefined}
      tabIndex={editMode ? 0 : undefined}
      aria-checked={editMode ? selected : undefined}
      aria-label={editMode ? `Select ${entry.word}` : undefined}
    >
      {editMode ? (
        <div
          className={`absolute top-3 right-3 w-4 h-4 rounded border flex items-center justify-center text-[10px] ${
            selected
              ? "bg-blue-500 border-blue-400 text-white"
              : "bg-white/5 border-white/20 text-transparent"
          }`}
          aria-hidden="true"
        >
          {selected ? "✓" : ""}
        </div>
      ) : canDelete ? (
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (!deleting) onDelete(entry.id);
          }}
          disabled={deleting}
          aria-label={deleting ? "Deleting entry" : "Delete entry"}
          className={`absolute top-2.5 right-3 -mr-1 rounded px-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-sm ${FOCUS_RING} ${
            deleting ? "text-gray-400 cursor-not-allowed" : "text-gray-400 hover:text-red-400"
          }`}
        >
          {deleting ? "..." : "×"}
        </button>
      ) : null}

      <div className="flex items-baseline gap-2 pr-6">
        {/* SHAN-701: a real button so Tab reaches the card and Enter opens it.
            It has no handler of its own: its click bubbles to the card's
            onClick, which is what a pointer click anywhere on the card runs.
            Edit mode keeps a span, since the card itself is the checkbox. */}
        {editMode ? (
          <span className="text-[17px] font-semibold leading-snug tracking-[-0.01em] text-white">
            {entry.word}
          </span>
        ) : (
          // -mx-1 px-1 gives the focus ring room around the title without
          // moving it.
          <button
            type="button"
            className={`-mx-1 rounded-md px-1 text-left text-[17px] font-semibold leading-snug tracking-[-0.01em] text-white ${FOCUS_RING}`}
          >
            {entry.word}
          </button>
        )}
        {entry.pronunciation && (
          <span className="font-mono text-xs text-gray-400">{entry.pronunciation}</span>
        )}
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 text-xs text-gray-400">
        <span className="capitalize text-gray-300">{entry.category}</span>
        {language && <span>{language}</span>}
        {entry.partOfSpeech && <span className="italic">{entry.partOfSpeech}</span>}
      </div>

      {dance ? (
        dance.platform || dance.notes ? (
          <p className="mt-2.5 flex min-w-0 items-baseline gap-2 text-sm leading-relaxed text-gray-300">
            {dance.platform && <PlatformBadge platform={dance.platform} />}
            {dance.notes && <span className="line-clamp-2 min-w-0 break-words">{dance.notes}</span>}
          </p>
        ) : (
          // Said, not left blank: a blank body read as a card still loading.
          // The recite card says the same thing its own way.
          <p className="mt-2.5 text-sm leading-relaxed text-gray-400">No reference yet.</p>
        )
      ) : preview ? (
        <p className="mt-2.5 line-clamp-3 break-words text-sm leading-relaxed text-gray-300">
          {preview}
        </p>
      ) : imageOnly ? (
        <p className="mt-2.5 text-sm italic text-gray-400">Image</p>
      ) : null}

      {labels.length > 0 && (
        <p className="mt-3 flex flex-wrap gap-x-2.5 gap-y-1 text-xs text-gray-400">
          {labels.slice(0, MAX_PREVIEW_LABELS).map((label) => (
            <span key={label}>#{label}</span>
          ))}
          {labels.length > MAX_PREVIEW_LABELS && (
            <span title={labels.slice(MAX_PREVIEW_LABELS).join(", ")}>
              +{labels.length - MAX_PREVIEW_LABELS}
            </span>
          )}
        </p>
      )}

      {locations.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {visibleLocations.map((name) =>
            onSelectLocation && !editMode ? (
              <button
                key={name}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectLocation(name);
                }}
                title={`Show only cards memorized at ${name}`}
                className={`${PLACE_CHIP} transition-colors hover:bg-teal-400/[0.14] ${FOCUS_RING}`}
              >
                <span className="block truncate">{name}</span>
              </button>
            ) : (
              <span key={name} title={name} className={`${PLACE_CHIP} truncate`}>
                {name}
              </span>
            )
          )}
          {hiddenLocationCount > 0 && (
            <span className="text-xs text-gray-400" title={locations.slice(MAX_PREVIEW_LOCATIONS).join(", ")}>
              +{hiddenLocationCount} more
            </span>
          )}
        </div>
      )}

      <div className="mt-auto flex items-center justify-between gap-3 pt-4">
        {/* Wraps rather than overflows: a dance card's Dance it and Practice,
            plus Practice's "Sign in to practice." once pressed signed out,
            are wider than a phone's card. */}
        <div className="flex min-w-0 flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
          {actions}
        </div>
        <MemoryMeter count={locations.length} longTerm={entry.longTermMemorized} />
      </div>
    </div>
  );
}
