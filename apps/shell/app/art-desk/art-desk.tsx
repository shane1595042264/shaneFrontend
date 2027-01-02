"use client";

/**
 * The art desk on the site. There is one page, and it is the desk's own (mayorly-assets/desk): this
 * element only puts it in a frame.
 *
 * - A desk runs on this computer: http://127.0.0.1:4780/ itself, live, with every button working as it
 *   does there. Chrome asks once before a public page may reach this computer, so the page only looks on
 *   its own once that is allowed; a browser that does not say whether it asks is looked from unasked only
 *   where a desk has answered before. Otherwise it looks when Start is pressed. The Codex pets its
 *   examples show come from the ChatGPT app on that computer, and never pass through here. The frame may
 *   not lead this page elsewhere, and only an answer that is a desk's is shown.
 * - None does: the same files from GitHub (page/[sha]/[file]/route.ts), walled off from the site. This
 *   element tells it which commits main and desk-wip are at (/api/art-desk/heads), every 15 s while the
 *   tab is visible, and does for it what it may not: open the desk, and remember what was picked.
 *
 * Start opens mayorly-art://start, which starts the desk hidden. What answers the link is the launcher on
 * Windows (mayorly-assets/launcher, installed by `irm https://shanejli.com/art-desk/install.ps1 | iex`)
 * and Art Desk.app on a Mac (`npm run app`). Safari lets no website reach this computer, so there it is
 * mayorly-art://open, and the desk comes up in a window of its own.
 *
 * What the two say to each other is in mayorly-assets/desk/source.js. mayorly-assets checks after every
 * push that this page still shows the desk's own (scripts/site-test.mjs).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { API_URL } from "@/lib/api-url";
import styles from "./art-desk.module.css";

const DESK = "http://127.0.0.1:4780";
const POLL_MS = 15_000;
const START_WAIT_MS = 180_000;
const READY_MS = 8_000;
const SEL = { app: "artdesk.sel", avatar: "artdesk.avatar.sel" } as const;
/** A desk has answered this browser before. */
const MET = "artdesk.met";

type Place = keyof typeof SEL;
type Verb = "start" | "done" | "reopen";
interface Wish { verb: Verb; id: string }
interface Head { sha: string; date: string }
interface Heads { main: Head; wip: Head | null; stale: boolean }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private window */ } },
};

/** An iPad says Macintosh too, but it has a touch screen and no Art Desk.app. */
function thisComputer() {
  if (/Windows/i.test(navigator.userAgent)) return "windows";
  return /Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints < 2 ? "mac" : "other";
}
const isSafari = () => /Safari\//.test(navigator.userAgent) && !/Chrom(e|ium)\/|Edg\/|Firefox\//.test(navigator.userAgent);

/** Is this what a desk says of itself? Another program may have its port. */
function isDesk(state: unknown) {
  const s = state as { at?: unknown; slots?: unknown; avatar?: { slots?: unknown } } | null;
  const list = (slots: unknown) => Array.isArray(slots) && slots.length > 0
    && slots.every((x) => typeof x?.id === "string" && typeof x?.phase === "string");
  return typeof s?.at === "number" && list(s.slots) && list(s.avatar?.slots);
}

/** Is a desk answering on this computer? */
async function probeDesk(ms = 1500) {
  try {
    const res = await fetch(`${DESK}/api/state`, { cache: "no-store", signal: AbortSignal.timeout(ms) });
    if (!res.ok || !isDesk(await res.json())) return false;
    store.set(MET, "1");
    return true;
  } catch {
    return false;
  }
}

/**
 * Chrome asks before a public page reaches this computer (Local Network Access). "free": the page is
 * itself on this computer (a dev server), so look whenever. "unknown": this browser has no name for it.
 */
async function localAccess(): Promise<"free" | "granted" | "prompt" | "denied" | "unknown"> {
  if (["localhost", "127.0.0.1"].includes(location.hostname)) return "free";
  for (const name of ["loopback-network", "local-network-access", "local-network"]) {
    try {
      return (await navigator.permissions.query({ name } as unknown as PermissionDescriptor)).state;
    } catch {
      /* this browser does not know that name */
    }
  }
  // Firefox asks as well, and may not say so beforehand.
  return /Firefox\//.test(navigator.userAgent) ? "prompt" : "unknown";
}

export function ArtDesk() {
  const [live, setLive] = useState(false);
  /** The commit the page in the frame is from. It stays while the page is open: news goes by message. */
  const [sha, setSha] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const ready = useRef(false);
  const heads = useRef<Heads | null>(null);
  const wish = useRef<Wish | null>(null);
  const starting = useRef(0);
  /** What the page from GitHub is to say at its head once it is up. */
  const note = useRef<string | null>(null);

  const tell = useCallback((message: object) => {
    // Nothing in these is private: commits of a public repo, and what was picked.
    if (ready.current) frame.current?.contentWindow?.postMessage({ artDesk: 1, ...message }, live ? DESK : "*");
  }, [live]);

  const say = useCallback((state: "idle" | "starting" | "blocked" | "failed", more: { note?: string; seconds?: number } = {}) => {
    tell({ type: "starting", state, computer: thisComputer(), ...more });
  }, [tell]);

  const show = useCallback((on: boolean) => {
    ready.current = false;
    starting.current = 0;
    setLive(on);
  }, []);

  // ---------------------------------------------------------------- where the branches are, and is a desk up
  useEffect(() => {
    if (live) return;
    let off = false;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const access = await localAccess();
      // Look unasked only where nothing will prompt, or where a desk is known to be; otherwise Start is what asks.
      const may = access === "free" || access === "granted" || (access === "unknown" && store.get(MET) === "1");
      if (may && !isSafari() && (await probeDesk())) return off ? undefined : show(true);
      try {
        const res = await fetch(`${API_URL}/api/art-desk/heads`, { cache: "no-store" });
        const got = res.ok ? ((await res.json()) as Partial<Heads>) : null;
        if (!got?.main) throw new Error("GitHub could not be reached.");
        if (off) return;
        heads.current = { main: got.main, wip: got.wip ?? null, stale: !!got.stale };
        setError(null);
        setSha((was) => was ?? heads.current!.main.sha);
        tell({ type: "heads", heads: heads.current });
      } catch {
        if (off) return;
        if (!heads.current) setError("GitHub could not be reached.");
        tell({ type: "heads", heads: heads.current, error: "GitHub could not be reached." });
      }
    };
    look();
    const t = window.setInterval(look, POLL_MS);
    document.addEventListener("visibilitychange", look);
    return () => { off = true; clearInterval(t); document.removeEventListener("visibilitychange", look); };
  }, [live, show, tell]);

  // ---------------------------------------------------------------- Start
  const start = useCallback(async (then: Wish | null) => {
    wish.current = then;
    const computer = thisComputer();
    if (computer === "mac" && isSafari()) {
      window.location.href = "mayorly-art://open";
      return say("blocked", { note: "Safari lets no website reach this computer, so the desk opens in a window of its own. To draw from this page, open it in Aside, Chrome or Edge." });
    }
    const access = await localAccess();
    if (access === "denied") {
      return say("blocked", { note: "Your browser is blocking this page from reaching this computer. Click the icon left of the address, allow Local network access, and press Start again." });
    }
    const began = Date.now();
    starting.current = began;
    say("starting", { seconds: 0 });
    // One question at a time: while the browser asks whether this page may reach the computer, the look
    // waits for the answer, before the browser asks whether to open Art Desk as well.
    if (await probeDesk(access === "prompt" || access === "unknown" ? 30_000 : 1500)) return show(true);
    if (starting.current !== began) return;
    if (computer === "other") {
      wish.current = null;
      starting.current = 0;
      return say("blocked", { note: "The desk runs on a Mac or a Windows computer, with Aseprite. Open this page there and press Start." });
    }
    window.location.href = "mayorly-art://start";
    while (Date.now() - began < START_WAIT_MS) {
      await sleep(1000);
      if (starting.current !== began) return;
      if (await probeDesk(1200)) return show(true);
      if (starting.current !== began) return;
      say("starting", { seconds: Math.round((Date.now() - began) / 1000) });
    }
    wish.current = null;
    starting.current = 0;
    say("failed", { note: "No desk answered on this computer. Set it up once with the line below." });
  }, [say, show]);

  // ---------------------------------------------------------------- what the page in the frame says
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = e.data;
      if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== (live ? DESK : "null")) return;
      if (m?.artDesk !== 1) return;
      const id = typeof m.id === "string" && /^[\w.-]+$/.test(m.id) ? m.id : null;
      if (m.type === "ready") {
        ready.current = true;
        for (const place of ["app", "avatar"] as Place[]) {
          const last = store.get(SEL[place]);
          if (last) tell({ type: "pick", place, id: last });
        }
        if (live) {
          if (wish.current) tell({ type: "act", ...wish.current });
          wish.current = null;
        } else {
          tell({ type: "heads", heads: heads.current });
          say(note.current ? "blocked" : "idle", note.current ? { note: note.current } : {});
          note.current = null;
        }
        // The keys are the page's, as on the desk itself.
        if (document.activeElement === document.body || document.activeElement === null) frame.current.focus();
      } else if (m.type === "picked" && id && (m.place === "app" || m.place === "avatar")) store.set(SEL[m.place as Place], id);
      else if (m.type === "start" && !live) start(id && ["start", "done", "reopen"].includes(m.verb) ? { verb: m.verb, id } : null);
      else if (m.type === "stop" && !live) { starting.current = 0; wish.current = null; say("idle"); }
      else if (m.type === "gone" && live) {
        note.current = "The desk on this computer has stopped. Start opens it again.";
        show(false);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [live, say, show, start, tell]);

  // A desk from before this page knew it could be framed says nothing: what was asked for is done all the
  // same. A page from GitHub that stays silent did not come: the next look asks for the newest one.
  useEffect(() => {
    if (!live && !sha) return;
    const t = window.setTimeout(() => {
      if (ready.current) return;
      const w = wish.current;
      wish.current = null;
      if (live) { if (w) fetch(`${DESK}/api/${w.verb}/${w.id}`, { method: "POST", headers: { "X-Art-Desk": "1" } }).catch(() => {}); }
      else { setError("The desk's page did not come from GitHub."); setSha(null); }
    }, READY_MS);
    return () => clearTimeout(t);
  }, [live, sha]);

  // The frame takes what is left under the site's own header, and scrolls inside. Bringing something into
  // view in there would scroll the site's page along, which is a header taller than the window: it stays.
  useLayoutEffect(() => {
    const fit = () => setHeight(Math.max(320, window.innerHeight - (root.current?.getBoundingClientRect().top ?? 0) - window.scrollY));
    const stay = () => { if (window.scrollY) window.scrollTo(0, 0); };
    const was = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    stay();
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", stay);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("scroll", stay);
      document.documentElement.style.overflow = was;
    };
  }, []);

  const src = live ? `${DESK}/` : sha ? `/art-desk/page/${sha}/index.html` : null;
  return (
    <div ref={root} className={styles.root} style={height ? { height } : undefined}>
      <h1 className="sr-only">Art desk</h1>
      {src ? (
        <iframe
          key={src}
          ref={frame}
          className={styles.frame}
          src={src}
          title={live ? "The art desk on this computer" : "The art desk, from GitHub"}
          {...(live
            ? { allow: "local-network-access; loopback-network; local-network", sandbox: "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" }
            : { sandbox: "allow-scripts allow-popups allow-popups-to-escape-sandbox" })}
        />
      ) : (
        <p className={styles.wait} role="status">{error ? `${error} Trying again every ${POLL_MS / 1000} s.` : "Reading the desk from GitHub"}</p>
      )}
    </div>
  );
}
