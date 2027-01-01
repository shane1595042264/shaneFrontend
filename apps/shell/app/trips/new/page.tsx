"use client";

import { useState, useCallback } from "react";
import Link from "@/components/transition-link";
import { useTransitionRouter as useRouter } from "@/lib/view-transition";
import { useAuth } from "@/lib/auth-context";
import { DuplicateTripError, uploadTripFile, type ExistingTripRef } from "@/lib/api/trips";
import { LoginButton } from "@/components/login-button";
import { OwnerOnly } from "@/components/owner-only";
import { humanizeActionError } from "@/lib/humanize-error";

export default function NewTripPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [titleOverride, setTitleOverride] = useState("");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // SHAN-514: set when the backend recognized this upload as a trip that
  // already exists. It is a decision, not an error, so it renders as a choice
  // between opening the original and uploading a second copy on purpose.
  const [duplicate, setDuplicate] = useState<ExistingTripRef | null>(null);

  const acceptFile = useCallback((f: File) => {
    if (!/\.html?$/i.test(f.name) && f.type !== "text/html") {
      setError(`That file doesn't look like HTML (got "${f.type || "unknown type"}"). Pick a .html file.`);
      return;
    }
    if (f.size > 10 * 1024 * 1024) {
      setError(`That file is ${(f.size / 1024 / 1024).toFixed(1)} MB. Max is 10 MB.`);
      return;
    }
    setError(null);
    setDuplicate(null);
    setFile(f);
  }, []);

  const submit = async (force = false) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    setDuplicate(null);
    try {
      const res = await uploadTripFile(file, titleOverride.trim() || undefined, { force });
      router.push(`/trips/${res.slug}`);
    } catch (err) {
      if (err instanceof DuplicateTripError) {
        setDuplicate(err.existing);
      } else {
        setError(humanizeActionError(err, "Could not upload the trip. Please try again."));
      }
      setUploading(false);
    }
  };

  // Uploading needs a JWT (uploadTripFile sends getAuthHeaders()), so a
  // signed-out visitor who fills this form can only ever get a 401 back. Gate
  // the form the way every other mutation page does (journal edit / append /
  // suggest, tea new / edit) instead of failing at submit time.
  if (authLoading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12" aria-busy={true}>
        <div role="status" aria-label="Loading trip upload form">
          <span className="sr-only">Loading trip upload form…</span>
          <div className="h-3 w-28 rounded bg-white/8 animate-pulse" />
          <div className="mt-3 mb-6 h-7 w-40 rounded bg-white/8 animate-pulse" />
          <div className="min-h-[180px] w-full rounded-md border-2 border-dashed border-white/10 bg-white/8 animate-pulse" />
          <div className="mt-6 mb-1 h-3 w-20 rounded bg-white/8 animate-pulse" />
          <div className="h-11 w-full rounded border border-white/10 bg-white/8 animate-pulse" />
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <div className="h-11 w-full rounded bg-white/8 animate-pulse sm:w-24" />
            <div className="h-11 w-full rounded border border-white/10 bg-white/8 animate-pulse sm:w-24" />
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 text-sm text-gray-400">
        <Link href="/trips" className="text-gray-400 hover:text-gray-300">← back to trips</Link>
        <div className="mt-6 flex flex-col items-start gap-3">
          <p>Sign in with Google to upload a trip.</p>
          <LoginButton />
        </div>
      </div>
    );
  }

  return (
    <OwnerOnly message="Only the site's owner can upload trips." backHref="/trips" backLabel="back to trips">
      <div className="mx-auto max-w-3xl px-4 py-12">
        <Link href="/trips" className="text-sm text-gray-400 hover:text-gray-300">← back to trips</Link>
        <h1 className="mt-3 mb-6 text-2xl font-semibold">Upload a trip</h1>

        <label
          htmlFor="trip-file-input"
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) acceptFile(f);
          }}
          className={`flex min-h-[180px] cursor-pointer flex-col items-center justify-center rounded-md border-2 border-dashed p-6 text-center transition-colors focus-within:border-white/40 focus-within:ring-2 focus-within:ring-white/30 ${
            dragging
              ? "border-blue-400 bg-blue-500/10"
              : "border-white/15 bg-black/20 hover:border-white/30 hover:bg-black/30"
          }`}
        >
          <input
            id="trip-file-input"
            type="file"
            accept=".html,.htm,text/html"
            aria-label="Upload an HTML file"
            aria-describedby="trip-file-help"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) acceptFile(f);
            }}
            className="sr-only"
          />
          {file ? (
            <>
              <span className="text-sm text-white">{file.name}</span>
              <span id="trip-file-help" className="mt-1 text-xs text-gray-400">
                {(file.size / 1024).toFixed(1)} KB · click or press Enter to pick a different file
              </span>
            </>
          ) : (
            <>
              <span className="text-sm text-gray-300">Drop an HTML file here, or click to pick one.</span>
              <span id="trip-file-help" className="mt-1 text-xs text-gray-400">Max 10 MB. Title is extracted from the file automatically.</span>
            </>
          )}
        </label>

        <div className="mt-6">
          <label htmlFor="title-override" className="mb-1 block text-sm text-gray-400">
            Title <span className="text-gray-400">(optional — overrides what we extract)</span>
          </label>
          <input
            id="title-override"
            type="text"
            value={titleOverride}
            onChange={(e) => setTitleOverride(e.target.value)}
            placeholder="e.g. Tokyo + Kyoto, May 2026"
            maxLength={200}
            className="block min-h-11 w-full rounded border border-white/15 bg-black/30 px-3 py-1.5 text-sm text-white/90 focus:border-white/40 focus:outline-none"
          />
        </div>

        {error && <p role="alert" className="mt-4 text-sm text-red-400">{error}</p>}

        {duplicate && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-amber-400/30 bg-amber-400/5 p-4 text-sm"
          >
            <p className="text-white">You have already uploaded this trip.</p>
            <p className="mt-1 text-gray-400">
              It is on the site as{" "}
              <Link
                href={`/trips/${duplicate.slug}`}
                className="text-amber-300 underline underline-offset-2 hover:text-amber-200"
              >
                {duplicate.title || duplicate.slug}
              </Link>
              . Uploading it again makes a second page with the same content at a different URL.
            </p>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <Link
                href={`/trips/${duplicate.slug}`}
                className="inline-flex min-h-11 items-center justify-center rounded bg-white px-4 text-sm font-medium text-black hover:bg-gray-200"
              >
                Open the existing trip
              </Link>
              <button
                type="button"
                onClick={() => submit(true)}
                disabled={uploading}
                className="inline-flex min-h-11 items-center justify-center rounded border border-white/20 px-4 text-sm hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {uploading ? "Uploading…" : "Upload anyway"}
              </button>
            </div>
          </div>
        )}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={() => submit()}
            disabled={!file || uploading}
            className="inline-flex min-h-11 items-center justify-center rounded bg-white px-4 text-sm font-medium text-black hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? "Uploading…" : "Upload"}
          </button>
          <Link
            href="/trips"
            className="inline-flex min-h-11 items-center justify-center rounded border border-white/20 px-4 text-sm hover:bg-white/5"
          >
            Cancel
          </Link>
        </div>
      </div>
    </OwnerOnly>
  );
}
