"use client";

import { useEffect, useRef, useState } from "react";
import { replacePage, type PageStamp } from "@/lib/api/jays-room";
import { humanizeActionError } from "@/lib/humanize-error";
import { useEscapeKey } from "@/lib/use-escape-key";

const bytes = (n: number) => `${n.toLocaleString("en-US")} bytes`;

async function sha256Of(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Puts another document in place of the stored one. It sits in the site's top
 * bar beside the name (in the margin before it where the links need the room),
 * so it covers nothing and takes no row: a file input
 * drawn as an arrow, and once a file is chosen, its name, its size and the one
 * button. The browser sends the file's sha256 along, so a file the server could
 * only store changed is refused.
 */
export function ReplaceControl({
  session,
  onReplaced,
  onTurnedAway,
}: {
  session: string;
  onReplaced: () => void;
  onTurnedAway: (error: unknown) => boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stored, setStored] = useState<PageStamp | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = file !== null || stored !== null || error !== null;

  const close = () => {
    setFile(null);
    setError(null);
    setStored(null);
  };
  useEscapeKey(close, open && !busy);

  useEffect(() => {
    if (!open || busy) return;
    const onPointer = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    // A tap inside the document never reaches this page; its frame taking focus does.
    const onBlur = () => {
      if (document.activeElement instanceof HTMLIFrameElement) close();
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("blur", onBlur);
    };
  }, [open, busy]);

  const choose = (chosen: File | undefined) => {
    if (!chosen) return;
    close();
    if (/\.html?$/i.test(chosen.name)) setFile(chosen);
    else setError(`${chosen.name} is not an .html file.`);
  };

  const replace = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const stamp = await replacePage(session, file, await sha256Of(file));
      setFile(null);
      setStored(stamp);
      onReplaced();
    } catch (e) {
      if (!onTurnedAway(e)) {
        setError(humanizeActionError(e, "Couldn't replace the page. The stored one is unchanged."));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={box} className="fixed left-[5.5rem] top-0 z-[31] flex h-16 items-center md:left-[6.25rem] lg:max-[1365px]:left-0.5">
      <label
        title="Replace the page"
        className="grid h-9 w-9 lg:max-[1365px]:w-7 cursor-pointer place-items-center rounded-full text-gray-400 transition-colors hover:text-white focus-within:ring-2 focus-within:ring-white/40"
      >
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 10.5v-8M4.75 5.5 8 2.25l3.25 3.25M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" />
        </svg>
        <input
          type="file"
          accept=".html,text/html"
          aria-label="Choose an .html file to replace the page"
          disabled={busy}
          className="sr-only"
          // So that choosing the same file again counts as choosing.
          onClick={(e) => (e.currentTarget.value = "")}
          onChange={(e) => choose(e.target.files?.[0])}
        />
      </label>
      {open && (
        <div className="fixed left-3 top-[4.25rem] w-[min(22rem,calc(100vw-1.5rem))] space-y-3 rounded-xl border border-white/10 bg-gray-950 p-4 text-sm text-gray-200 shadow-2xl">
          {file && (
            <>
              <p className="break-words">
                {file.name}
                <span className="block text-gray-400">{bytes(file.size)}</span>
              </p>
              <button
                type="button"
                onClick={replace}
                disabled={busy}
                className="rounded-full bg-white px-4 py-1.5 font-medium text-gray-950 disabled:opacity-60"
              >
                {busy ? "Replacing…" : "Replace the page"}
              </button>
            </>
          )}
          {error && (
            <p role="alert" className="text-red-400">
              {error}
            </p>
          )}
          {stored && (
            <p role="status">
              Replaced. {bytes(stored.size)}, sha256 {stored.sha256.slice(0, 8)},{" "}
              {new Date(stored.updatedAt).toLocaleString()}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
