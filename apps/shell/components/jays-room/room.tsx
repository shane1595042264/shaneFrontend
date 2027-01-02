"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LoadError } from "@/components/load-error";
import { checkPage, JaysRoomError, readPage } from "@/lib/api/jays-room";
import { getStoredToken } from "@/lib/auth-api";
import { useAuth } from "@/lib/auth-context";
import { FRAME_ALLOW, FRAME_SANDBOX, framedDocument, HOLDER_POLICY } from "@/lib/private-frame";
import { ReplaceControl } from "./replace-control";

type View =
  | { is: "loading" | "empty" | "private" | "failed" }
  | { is: "shown"; sha256: string; document: string };

// The document's scroll is the only one. The layout gives <main> a screen of
// its own under the bar, which would leave the page around it a bar's height
// too tall.
const ONE_SCROLL = "#main-content{min-height:0}html,body{overflow:hidden;overscroll-behavior:none}";

/** The policies of the page that holds the frame, in place before there is one. */
function useHolderPolicies() {
  useLayoutEffect(() => {
    const meta = (key: "name" | "httpEquiv", value: string, content: string) => {
      const tag = document.createElement("meta");
      tag[key] = value;
      tag.content = content;
      document.head.append(tag);
      return tag;
    };
    meta("httpEquiv", "Content-Security-Policy", HOLDER_POLICY);
    const referrer = meta("name", "referrer", "no-referrer");
    return () => {
      // Taking the tag away would leave the policy behind, and Google's
      // sign-in button needs a referrer. Back to what next.config.ts sends.
      referrer.content = "strict-origin-when-cross-origin";
    };
  }, []);
}

/** The stored document in its frame, and the owner's control for replacing it. */
export function Room() {
  const { logout } = useAuth();
  const [view, setView] = useState<View>({ is: "loading" });
  /** The sha256 of the document on screen. */
  const showing = useRef<string | null>(null);
  /** Counts the times we asked. Only the newest may change what is on screen. */
  const asked = useRef(0);
  /** The session this page was opened with. */
  const [session] = useState(getStoredToken);

  useHolderPolicies();

  /** At once, before the browser can paint the document again. */
  const takeOff = useCallback((next: "loading" | "private") => {
    asked.current++;
    showing.current = null;
    flushSync(() => setView({ is: next }));
  }, []);

  /** False, with the document off the page, when the stored session is not the one it was opened with. */
  const sameSession = useCallback(() => {
    const now = getStoredToken();
    if (now && now === session) return true;
    takeOff("loading");
    // Gone: the sign-in prompt. Another one: start over as whoever it is.
    if (now) window.location.reload();
    else logout();
    return false;
  }, [session, takeOff, logout]);

  /** What a 401 or 403 means for the page. True when `error` was one. */
  const turnedAway = useCallback(
    (error: unknown) => {
      const status = error instanceof JaysRoomError ? error.status : 0;
      if (status !== 401 && status !== 403) return false;
      takeOff(status === 401 ? "loading" : "private");
      if (status === 401) logout();
      return true;
    },
    [takeOff, logout],
  );

  const refresh = useCallback(async () => {
    // Asked first: with no session at all it is what signs this tab out.
    if (!sameSession() || !session) return;
    const mine = ++asked.current;
    const current = () => mine === asked.current && sameSession();
    try {
      const stamp = await checkPage(session);
      if (!current() || (stamp && stamp.sha256 === showing.current)) return;
      const page = stamp && (await readPage(session));
      if (!current()) return;
      showing.current = page?.sha256 ?? null;
      setView(page ? { is: "shown", sha256: page.sha256, document: framedDocument(page.html) } : { is: "empty" });
    } catch (error) {
      // A page already on screen stays there without a word.
      if (mine !== asked.current || turnedAway(error) || showing.current) return;
      setView({ is: "failed" });
    }
  }, [session, sameSession, turnedAway]);

  useEffect(() => {
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) void refresh();
    };
    // The browser may keep this page to bring back later, and would paint it
    // before asking who is signed in by then.
    const onLeave = () => takeOff("loading");
    // Another tab signed out, or in as somebody else, while this one is in view.
    const onStorage = () => void sameSession();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("pagehide", onLeave);
    return () => {
      asked.current++;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("pagehide", onLeave);
    };
  }, [refresh, sameSession, takeOff]);

  return (
    <div className="h-[calc(100dvh-4rem)]">
      <style>{ONE_SCROLL}</style>
      {view.is !== "private" && session && (
        <ReplaceControl session={session} onReplaced={refresh} onTurnedAway={turnedAway} />
      )}
      {view.is === "shown" ? (
        <iframe
          key={view.sha256}
          title="Jay's room"
          sandbox={FRAME_SANDBOX}
          allow={FRAME_ALLOW}
          referrerPolicy="no-referrer"
          srcDoc={view.document}
          className="block h-full w-full border-0 bg-white"
        />
      ) : (
        <div className="grid h-full place-items-center px-6 text-center text-sm text-gray-400">
          {view.is === "loading" && (
            <div
              role="status"
              aria-label="Loading"
              className="h-6 w-6 animate-spin rounded-full border-2 border-white/20 border-t-white"
            />
          )}
          {view.is === "empty" && <p>Nothing is stored here yet.</p>}
          {view.is === "private" && <p>This page is private.</p>}
          {view.is === "failed" && <LoadError message="Couldn't load the page." onRetry={refresh} />}
        </div>
      )}
    </div>
  );
}
