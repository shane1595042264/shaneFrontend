"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import {
  detectHumorPlatform,
  extractFirstUrl,
  HUMOR_URL_MAX,
  normalizeClipUrlInput,
  normalizeHumorUrl,
  type HumorCreateInput,
} from "@/lib/api/humor";
import { PLATFORM_LABEL } from "@/components/humor/clip-card";

const inputCls =
  "w-full rounded-md border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-white/40 focus:outline-none";

/**
 * The paste box. Enter in either field submits. A link pasted anywhere on the
 * page that is not another field lands in the URL box, and share text pasted
 * into it ("【title】 https://b23.tv/x", an Instagram caption) is cut down to
 * the link. `onAdd` resolves true once the clip exists, so the fields clear
 * only then; a failure or a duplicate keeps what was typed. `onLinkChange`
 * hears the canonical spelling of the link as it is typed (null when it is not
 * a link yet), the url the server would store, so the page can say it is
 * already in the bank before it is sent.
 */
export function AddClipForm({
  onAdd,
  onLinkChange,
}: {
  onAdd: (input: HumorCreateInput) => Promise<boolean>;
  onLinkChange?: (canonicalUrl: string | null) => void;
}) {
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [invalid, setInvalid] = useState<string | null>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);

  const candidate = normalizeClipUrlInput(url);
  const canonical = candidate ? normalizeHumorUrl(candidate) : null;
  // The server derives the platform from the url it stores, so the badge reads
  // the canonical url too (they differ only for a host like www.www.youtube.com).
  const platform = canonical ? detectHumorPlatform(canonical) : null;

  // Layout, not passive: a successful add puts the clip in the page's list in
  // the same render that clears this box, and the page must hear the null
  // before paint or it flashes "Already in your bank" for the clip just added.
  useLayoutEffect(() => {
    onLinkChange?.(canonical);
  }, [canonical, onLinkChange]);

  useEffect(() => {
    function onPaste(e: globalThis.ClipboardEvent) {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      const found = extractFirstUrl(e.clipboardData?.getData("text") ?? "");
      if (!found) return;
      e.preventDefault();
      setUrl(found);
      setInvalid(null);
      noteRef.current?.focus();
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  function onUrlPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData("text");
    const found = extractFirstUrl(text);
    // Only step in when the paste carries more than the link; a plain link
    // pastes normally (and keeps the caret and undo history intact).
    if (found && found !== text.trim()) {
      e.preventDefault();
      setUrl(found);
      setInvalid(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const normalized = normalizeClipUrlInput(url);
    if (!normalized) {
      setInvalid(url.trim() ? "That is not an http or https link." : "Paste a clip link first.");
      urlRef.current?.focus();
      return;
    }
    // The server caps the link as sent and again as stored (its canonical form).
    if (normalized.length > HUMOR_URL_MAX || normalizeHumorUrl(normalized).length > HUMOR_URL_MAX) {
      setInvalid(`That link is longer than ${HUMOR_URL_MAX} characters.`);
      return;
    }
    setInvalid(null);
    setSubmitting(true);
    const sent = { url, note };
    let added = false;
    try {
      // A blank note is left out rather than sent as null or "".
      added = await onAdd({ url: normalized, note: note.trim() || undefined });
    } finally {
      setSubmitting(false);
    }
    if (!added) return;
    // Clear only what still holds the submitted text: anything typed while the
    // request was in flight is the next clip, not this one.
    setUrl((v) => (v === sent.url ? "" : v));
    setNote((v) => (v === sent.note ? "" : v));
    urlRef.current?.focus();
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 sm:p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="relative min-w-0 sm:flex-[3]">
          <input
            ref={urlRef}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (invalid) setInvalid(null);
            }}
            onPaste={onUrlPaste}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-label="Clip link"
            aria-describedby="humor-add-platform"
            aria-invalid={invalid ? true : undefined}
            placeholder="Paste a clip link"
            className={`${inputCls} pr-24`}
          />
          <span
            id="humor-add-platform"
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
          ref={noteRef}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          aria-label="Why it's funny (optional)"
          placeholder="Why it's funny (optional)"
          className={`${inputCls} min-w-0 sm:flex-[2]`}
        />
        <button
          type="submit"
          disabled={submitting || !url.trim()}
          className="min-h-9 shrink-0 rounded-md bg-white px-4 py-2 text-sm font-medium text-black transition-colors hover:bg-gray-200 disabled:opacity-40"
        >
          {submitting ? "Adding…" : "Add"}
        </button>
      </div>
      {invalid && (
        <p role="alert" className="mt-2 text-xs text-red-400">
          {invalid}
        </p>
      )}
    </form>
  );
}
