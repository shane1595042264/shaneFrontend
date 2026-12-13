"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { RelativeTime } from "@/lib/format-time";
import type { HumorEntry, HumorPatch, HumorPlatform, HumorSource, HumorStatus } from "@/lib/api/humor";

export const PLATFORM_LABEL: Record<HumorPlatform, string> = {
  youtube: "YouTube",
  instagram: "Instagram",
  bilibili: "Bilibili",
  tiktok: "TikTok",
  x: "X",
  other: "Link",
};

export const STATUS_LABEL: Record<HumorStatus, string> = {
  pending: "Pending watch",
  watched: "Watched",
  failed: "Failed",
};

const STATUS_CHIP: Record<HumorStatus, string> = {
  pending: "text-gray-300 ring-white/15",
  watched: "bg-teal-400/[0.07] text-teal-200 ring-teal-300/20",
  failed: "bg-red-500/[0.08] text-red-300 ring-red-400/25",
};

const inputCls =
  "w-full rounded-md border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-white/40 focus:outline-none";
const actionCls =
  "rounded text-xs text-gray-400 transition-colors hover:text-white disabled:opacity-40";

/** http(s) only: the one scheme check every rendered link goes through. */
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** The title, or host + path when the watcher has not named the clip yet. */
export function clipDisplayTitle(entry: Pick<HumorEntry, "title" | "url">): string {
  const title = entry.title?.trim();
  if (title) return title;
  try {
    const u = new URL(entry.url);
    const host = u.hostname.replace(/^www\./, "");
    let path = u.pathname.replace(/\/+$/, "");
    // youtube.com/watch says nothing about which video; the id is in ?v=.
    if ((path === "" || path === "/watch") && u.search) path += u.search;
    return host + path;
  } catch {
    return entry.url;
  }
}

export function PlatformBadge({ platform }: { platform: HumorPlatform }) {
  return (
    <span className="inline-flex h-5 items-center rounded-md bg-white/[0.06] px-1.5 text-[11px] font-medium uppercase tracking-wide text-gray-300 ring-1 ring-inset ring-white/10">
      {PLATFORM_LABEL[platform] ?? PLATFORM_LABEL.other}
    </span>
  );
}

function StatusChip({ status }: { status: HumorStatus }) {
  return (
    <span
      className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] ring-1 ring-inset ${
        STATUS_CHIP[status] ?? STATUS_CHIP.pending
      }`}
    >
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

/** "2026-11" as "Nov 2026"; anything else as-is. */
function trendMonthLabel(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return month;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  if (Number.isNaN(date.getTime())) return month;
  return date.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

// ---- Analysis ----
//
// `analysis` is whatever JSON the watcher pipeline wrote. Only the keys below
// are shown, in this order; anything else is ignored. Every value is reduced to
// plain strings and rendered as React text, so nothing in it can become markup.

const ANALYSIS_FIELDS: { key: string; label: string }[] = [
  { key: "whyFunny", label: "Why it's funny" },
  { key: "mechanic", label: "Mechanic" },
  { key: "format", label: "Format" },
  { key: "sound", label: "Sound" },
  { key: "editUse", label: "Use in an edit" },
  { key: "clipWindows", label: "Clip windows" },
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "yes" : "no";
  return null;
}

/** "editUse" as "Edit use", "clip_window" as "Clip window". */
function humanizeKey(key: string): string {
  const spaced = key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** One line per item of an array, one "Key: value" line per object entry. */
function linesOf(value: unknown, depth = 0): string[] {
  const text = textOf(value);
  if (text !== null) return [text];
  if (depth > 2) return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const inner = linesOf(item, depth + 1);
      return inner.length > 0 ? [inner.join(" · ")] : [];
    });
  }
  if (isPlainObject(value)) {
    return Object.entries(value).flatMap(([key, item]) => {
      const inner = linesOf(item, depth + 1);
      return inner.length > 0 ? [`${humanizeKey(key)}: ${inner.join(", ")}`] : [];
    });
  }
  return [];
}

/** Seconds as m:ss (h:mm:ss past an hour); a string time is shown as written. */
function timeOf(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    const total = Math.round(value);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, "0");
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  }
  return textOf(value);
}

function firstOf(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  return undefined;
}

/** `[{start: 12, end: 18.5, label: "the stare"}]` as "0:12–0:19 · the stare". */
function clipWindowLines(value: unknown): string[] {
  const items = Array.isArray(value) ? value : [value];
  return items.flatMap((item) => {
    if (!isPlainObject(item)) return linesOf(item, 1);
    const start = timeOf(firstOf(item, ["start", "startSec", "startSeconds", "from", "in"]));
    const end = timeOf(firstOf(item, ["end", "endSec", "endSeconds", "to", "out"]));
    const label = textOf(
      firstOf(item, ["label", "note", "why", "reason", "description", "text", "use"]),
    );
    const range = start && end ? `${start}–${end}` : (start ?? end);
    if (range || label) return [[range, label].filter(Boolean).join(" · ")];
    return linesOf(item, 1);
  });
}

function analysisRows(analysis: HumorEntry["analysis"]): { label: string; lines: string[] }[] {
  if (!isPlainObject(analysis)) return [];
  return ANALYSIS_FIELDS.flatMap(({ key, label }) => {
    const value = analysis[key];
    if (value === undefined || value === null) return [];
    const lines = key === "clipWindows" ? clipWindowLines(value) : linesOf(value);
    return lines.length > 0 ? [{ label, lines }] : [];
  });
}

function AnalysisSection({ analysis }: { analysis: HumorEntry["analysis"] }) {
  const rows = analysisRows(analysis);
  if (rows.length === 0) return null;
  return (
    <details className="group mt-3">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-xs text-gray-400 transition-colors hover:text-white [&::-webkit-details-marker]:hidden">
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-3.5 w-3.5 transition-transform group-open:rotate-90"
        >
          <path d="M6 4l4 4-4 4" />
        </svg>
        Analysis
      </summary>
      <dl className="mt-2 space-y-2.5 border-l border-white/10 pl-3">
        {rows.map((row) => (
          <div key={row.label}>
            <dt className="text-[11px] font-medium uppercase tracking-wide text-gray-400">
              {row.label}
            </dt>
            <dd className="mt-0.5 text-sm leading-relaxed text-gray-200">
              {row.lines.length === 1 ? (
                <p className="whitespace-pre-line break-words">{row.lines[0]}</p>
              ) : (
                <ul className="list-disc space-y-0.5 pl-4 marker:text-gray-400">
                  {row.lines.map((line, i) => (
                    <li key={i} className="whitespace-pre-line break-words">
                      {line}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

// ---- Card ----

/**
 * A two-click delete rather than window.confirm: a native modal blocks the page
 * (and every browser-automation E2E run) until it is dismissed. Same pattern as
 * app/practice/plans/[planId]/page.tsx. Also the playlists panel's delete.
 */
export function DeleteButton({
  label,
  disabled,
  onConfirm,
}: {
  label: string;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={armed ? `Confirm delete ${label}` : `Delete ${label}`}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
      onBlur={() => setArmed(false)}
      className={armed ? `${actionCls} text-red-400 hover:text-red-300` : actionCls}
    >
      {armed ? "Confirm delete" : "Delete"}
    </button>
  );
}

export interface ClipCardProps {
  entry: HumorEntry;
  editing: boolean;
  busy: boolean;
  /** Briefly ring the card after the page scrolled to it. */
  flash: boolean;
  /** The last failed action on this card, shown under its actions. */
  error?: string | null;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: (patch: HumorPatch) => void;
  onDelete: () => void;
  onRequeue: () => void;
}

export function clipCardDomId(id: string): string {
  return `humor-entry-${id}`;
}

export function ClipCard({
  entry,
  editing,
  busy,
  flash,
  error,
  onStartEdit,
  onCancelEdit,
  onSave,
  onDelete,
  onRequeue,
}: ClipCardProps) {
  const title = clipDisplayTitle(entry);
  const href = safeHref(entry.url);
  const titleId = `${clipCardDomId(entry.id)}-title`;
  const tags = Array.isArray(entry.tags) ? entry.tags.filter((t) => typeof t === "string" && t) : [];

  return (
    <article
      id={clipCardDomId(entry.id)}
      aria-labelledby={editing ? undefined : titleId}
      aria-label={editing ? `Editing ${title}` : undefined}
      // Focusable only from script, so the page can move focus to a card it
      // scrolled to (the "Already in your bank" link).
      tabIndex={-1}
      className={`spot scroll-mt-under-header rounded-xl border p-4 outline-none transition-[background-color,border-color,box-shadow] ${
        flash
          ? "border-teal-300/40 bg-white/[0.05] ring-2 ring-teal-300/30"
          : "border-white/[0.08] bg-white/[0.025] hover:border-white/15"
      }`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <PlatformBadge platform={entry.platform} />
        <StatusChip status={entry.status} />
        {entry.source === "research" && (
          <span className="inline-flex h-5 items-center rounded-full px-2 text-[11px] text-gray-300 ring-1 ring-inset ring-white/10">
            Fresh meme{entry.trendMonth ? ` · ${trendMonthLabel(entry.trendMonth)}` : ""}
          </span>
        )}
        <span className="ml-auto text-xs text-gray-400">
          {entry.status === "watched" && entry.watchedAt ? (
            <>
              watched <RelativeTime iso={entry.watchedAt} />
            </>
          ) : (
            <>
              added <RelativeTime iso={entry.createdAt} />
            </>
          )}
        </span>
      </div>

      {editing ? (
        <ClipEditForm entry={entry} busy={busy} onSave={onSave} onCancel={onCancelEdit} />
      ) : (
        <>
          <h2
            id={titleId}
            className="mt-2.5 break-words text-[15px] font-semibold leading-snug tracking-[-0.01em] text-white"
          >
            {title}
          </h2>
          {entry.note && (
            // Shane's own words, set off from the watcher's summary below.
            <p className="mt-1.5 whitespace-pre-line break-words border-l-2 border-white/15 pl-2.5 text-sm leading-relaxed text-gray-300">
              {entry.note}
            </p>
          )}
        </>
      )}

      {entry.summary && (
        // On a failed entry the watcher's summary is why it could not watch it.
        <p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed text-gray-200">
          {entry.status === "failed" && <span className="text-red-300">Why it failed: </span>}
          {entry.summary}
        </p>
      )}

      {tags.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Tags">
          {tags.map((tag) => (
            <li
              key={tag}
              className="rounded-full bg-teal-400/[0.07] px-2 py-0.5 text-xs text-teal-200 ring-1 ring-inset ring-teal-300/15"
            >
              {tag}
            </li>
          ))}
        </ul>
      )}

      <AnalysisSection analysis={entry.analysis} />

      {!editing && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/[0.06] pt-3">
          {href && (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded text-xs text-gray-200 underline decoration-white/30 underline-offset-2 transition-colors hover:text-white"
            >
              Open<span className="sr-only"> {title} (opens in a new tab)</span>
            </a>
          )}
          <button
            type="button"
            onClick={onStartEdit}
            disabled={busy}
            aria-label={`Edit ${title}`}
            className={actionCls}
          >
            Edit
          </button>
          {entry.status === "failed" && (
            <button
              type="button"
              onClick={onRequeue}
              disabled={busy}
              aria-label={`Queue ${title} for another watch`}
              className={actionCls}
            >
              Queue again
            </button>
          )}
          <DeleteButton label={title} disabled={busy} onConfirm={onDelete} />
          {busy && (
            <span role="status" className="text-xs text-gray-400">
              Saving…
            </span>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-400">
          {error}
        </p>
      )}
    </article>
  );
}

function ClipEditForm({
  entry,
  busy,
  onSave,
  onCancel,
}: {
  entry: HumorEntry;
  busy: boolean;
  onSave: (patch: HumorPatch) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(entry.title ?? "");
  const [note, setNote] = useState(entry.note ?? "");
  const [source, setSource] = useState<HumorSource>(entry.source);
  const baseId = clipCardDomId(entry.id);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    // Send only what changed. A blank field clears it (null), never "".
    const patch: HumorPatch = {};
    const nextTitle = title.trim() || null;
    const nextNote = note.trim() || null;
    if (nextTitle !== entry.title) patch.title = nextTitle;
    if (nextNote !== entry.note) patch.note = nextNote;
    if (source !== entry.source) patch.source = source;
    if (Object.keys(patch).length === 0) {
      onCancel();
      return;
    }
    onSave(patch);
  }

  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  }

  return (
    <form onSubmit={submit} onKeyDown={onKeyDown} className="mt-3 space-y-2.5">
      <div>
        <label htmlFor={`${baseId}-edit-title`} className="mb-1 block text-xs text-gray-400">
          Title
        </label>
        <input
          id={`${baseId}-edit-title`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={300}
          placeholder={clipDisplayTitle({ title: null, url: entry.url })}
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor={`${baseId}-edit-note`} className="mb-1 block text-xs text-gray-400">
          Why it&apos;s funny
        </label>
        <textarea
          id={`${baseId}-edit-note`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          rows={3}
          className={`${inputCls} resize-y`}
        />
      </div>
      <div>
        <label htmlFor={`${baseId}-edit-source`} className="mb-1 block text-xs text-gray-400">
          Shelf
        </label>
        <select
          id={`${baseId}-edit-source`}
          value={source}
          onChange={(e) => setSource(e.target.value as HumorSource)}
          className="rounded-md border border-white/15 bg-black/30 px-3 py-2 text-sm text-white focus:border-white/40 focus:outline-none"
        >
          <option value="bank">My bank</option>
          <option value="research">Fresh memes</option>
        </select>
      </div>
      <div className="flex gap-2 pt-1">
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-white px-4 py-1.5 text-sm font-medium text-black hover:bg-gray-200 disabled:opacity-40"
        >
          {busy ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-white/20 px-4 py-1.5 text-sm text-gray-300 hover:bg-white/10"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
