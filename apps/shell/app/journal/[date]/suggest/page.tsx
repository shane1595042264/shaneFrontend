// apps/shell/app/journal/[date]/suggest/page.tsx
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "@/components/transition-link";
import { useParams } from "next/navigation";
import { useTransitionRouter as useRouter } from "@/lib/view-transition";
import { useAuth } from "@/lib/auth-context";
import { getEntry } from "@/lib/api/journal";
import { createSuggestion } from "@/lib/api/suggestions";
import { uploadImage } from "@/lib/api/images";
import { MarkdownEditor } from "@shane/ui";
import { LoginButton } from "@/components/login-button";
import { FocusTrappedDiv } from "@/components/focus-trapped-div";
import { InlineErrorState } from "@/components/inline-error-state";
import { markdownComponents } from "@/lib/markdown-mermaid";
import { humanizeActionError } from "@/lib/humanize-error";

export default function SuggestPage() {
  const params = useParams<{ date: string }>();
  const date = params.date;
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [content, setContent] = useState("");
  const [initialContent, setInitialContent] = useState("");
  const [baseVersionNum, setBaseVersionNum] = useState<number | null>(null);
  const [authorId, setAuthorId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const skipPromptRef = useRef(false);
  const dirty = content !== initialContent;
  // The server trims the proposal and refuses one that matches the base
  // (SHAN-771), so padding alone is not a change worth submitting.
  const unchanged = content.trim() === initialContent.trim();

  // getEntry returns null only for a 404; a thrown load must not fall through
  // to "Entry not found." for an entry that exists.
  const load = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    getEntry(date)
      .then((r) => {
        if (r) {
          setContent(r.content);
          setInitialContent(r.content);
          setBaseVersionNum(r.currentVersionNum);
          setAuthorId(r.entry.authorId);
        }
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [date]);

  useEffect(load, [load]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      if (skipPromptRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  useEffect(() => {
    if (!discardConfirmOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setDiscardConfirmOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [discardConfirmOpen]);

  const requestCancel = () => {
    if (!dirty) {
      skipPromptRef.current = true;
      router.push(`/journal/${date}`);
      return;
    }
    setDiscardConfirmOpen(true);
  };

  const confirmDiscard = () => {
    skipPromptRef.current = true;
    router.push(`/journal/${date}`);
  };

  if (authLoading || loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8" aria-busy={true}>
        <div role="status" aria-label="Loading suggestion editor">
          <span className="sr-only">Loading suggestion editor…</span>
          <div className="h-3 w-28 rounded bg-white/8 animate-pulse" />
          <div className="mt-3 mb-1 h-7 w-64 rounded bg-white/8 animate-pulse" />
          <div className="mb-2 h-3 w-full max-w-2xl rounded bg-white/8 animate-pulse" />
          <div className="mb-4 h-3 w-2/3 max-w-lg rounded bg-white/8 animate-pulse" />
          <div className="h-64 w-full rounded border border-white/10 bg-white/8 animate-pulse" />
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:gap-2">
            <div className="h-11 w-full rounded bg-white/8 animate-pulse sm:w-36" />
            <div className="h-11 w-full rounded border border-white/10 bg-white/8 animate-pulse sm:w-24" />
          </div>
        </div>
      </div>
    );
  }
  if (!user) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-gray-400">
        <Link href={`/journal/${date}`} className="text-gray-400 hover:text-gray-300">← back</Link>
        <div className="mt-6 flex flex-col items-start gap-3">
          <p>Sign in with Google to suggest an edit.</p>
          <LoginButton />
        </div>
      </div>
    );
  }
  if (loadError) {
    return (
      <InlineErrorState
        message="Couldn't load this entry. Check your connection and try again."
        onRetry={load}
        backHref={`/journal/${date}`}
        backLabel="Back to entry"
      />
    );
  }
  if (baseVersionNum === null || authorId === null) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-gray-400">
        <Link href={`/journal/${date}`} className="text-gray-400 hover:text-gray-300">← back</Link>
        <p className="mt-4">Entry not found.</p>
      </div>
    );
  }
  if (authorId === user.id) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-gray-400">
        <Link href={`/journal/${date}`} className="text-gray-400 hover:text-gray-300">← back</Link>
        <p className="mt-4">You&apos;re the author of this entry — add a timestamped append instead.</p>
        <Link
          href={`/journal/${date}/append`}
          className="mt-3 inline-flex min-h-11 items-center justify-center rounded bg-white px-4 text-sm font-medium text-black hover:bg-gray-200"
        >
          Append
        </Link>
      </div>
    );
  }

  const submit = async () => {
    if (uploading) return;
    setSaving(true);
    setError(null);
    try {
      const created = await createSuggestion(date, baseVersionNum, content);
      skipPromptRef.current = true;
      router.push(`/journal/${date}/suggestions?submitted=${created.id}`);
    } catch (err: any) {
      if (err.message === "CANNOT_SUGGEST_OWN") {
        setError("This is your entry, so edit it directly instead of suggesting a change.");
      } else if (err.message === "SUGGESTION_UNCHANGED") {
        setError("Your suggestion matches the entry as it was, so there is nothing to send. Make an edit first.");
      } else {
        setError(humanizeActionError(err, "Failed to submit suggestion"));
      }
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <Link href={`/journal/${date}`} className="text-sm text-gray-400 hover:text-gray-300">
        ← back to entry
      </Link>
      <h1 className="mt-3 mb-1 font-mono text-2xl">
        {date} — suggest <span className="text-sm font-normal text-gray-400">(based on v{baseVersionNum})</span>
      </h1>
      <p className="mb-4 text-sm text-gray-400">
        The author will review and approve or reject. If the author edits the entry before deciding, your base will be out of date and the diff vs current may shift.
      </p>
      <MarkdownEditor
        previewComponents={markdownComponents}
        value={content}
        onChange={setContent}
        onImageUpload={uploadImage}
        onUploadingChange={setUploading}
      />
      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:gap-2">
        <button
          onClick={submit}
          disabled={saving || uploading || !content.trim() || unchanged}
          title={unchanged ? "Edit the entry to suggest a change" : undefined}
          className="inline-flex min-h-11 w-full items-center justify-center rounded bg-white px-4 text-sm font-medium text-black hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {saving ? "Submitting…" : uploading ? "Waiting for upload…" : "Submit suggestion"}
        </button>
        <button
          onClick={requestCancel}
          disabled={saving}
          className="inline-flex min-h-11 w-full items-center justify-center rounded border border-white/20 px-4 text-sm hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          Cancel
        </button>
      </div>

      {discardConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={() => setDiscardConfirmOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="discard-confirm-heading"
          aria-describedby="discard-confirm-body"
        >
          <FocusTrappedDiv
            className="bg-gray-900 border border-white/10 rounded-lg p-6 max-w-sm w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="discard-confirm-heading" className="text-lg font-semibold text-white mb-2">
              Discard this suggestion?
            </h3>
            <p id="discard-confirm-body" className="text-sm text-gray-400 mb-4">
              The edits you&apos;ve drafted will be lost. This can&apos;t be undone.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDiscardConfirmOpen(false)}
                className="px-4 py-2 text-sm bg-white/5 hover:bg-white/10 text-gray-400 rounded transition-colors"
              >
                Keep writing
              </button>
              <button
                type="button"
                onClick={confirmDiscard}
                className="px-4 py-2 text-sm bg-red-600 hover:bg-red-500 text-white rounded transition-colors"
              >
                Discard
              </button>
            </div>
          </FocusTrappedDiv>
        </div>
      )}
    </div>
  );
}
