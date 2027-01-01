"use client";

/**
 * The art desk (mayorly-assets/desk) on the site. Two sources, one look:
 *
 * - GitHub, always: /api/art-desk/heads (shaneBackend) says which commits main and desk-wip are at;
 *   their desk.json (written by the repo's pre-commit hook and the desk's sync) and the art are read
 *   from raw.githubusercontent.com by commit. desk-wip carries drawings in progress, so they show too.
 *   Polled every 15 s while the tab is visible. Read only.
 * - The desk on this computer, when one answers at 127.0.0.1:4780: its live state over /events, and
 *   every button works as on the desk itself (Aseprite opens here). Chrome asks once before a public
 *   page may reach this computer, so the page only looks on its own once that is allowed; otherwise
 *   it looks when Start is pressed.
 *
 * Start opens mayorly-art://start, which starts the desk hidden; the page waits for it to answer,
 * then turns live. What answers the link is the launcher on Windows (mayorly-assets/launcher,
 * installed by `irm https://shanejli.com/art-desk/install.ps1 | iex`) and Art Desk.app on a Mac
 * (built and installed there by `npm run app`). Anywhere else there is no desk to start.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { API_URL } from "@/lib/api-url";
import styles from "./art-desk.module.css";

const DESK = "http://127.0.0.1:4780";
const REPO = "shane1595042264/mayorly-assets";
const RAW = `https://raw.githubusercontent.com/${REPO}`;
type Computer = "windows" | "mac" | "other";
const INSTALL: Record<"windows" | "mac", string> = {
  windows: "irm https://shanejli.com/art-desk/install.ps1 | iex",
  // Uses the clone where there is one. Art Desk.app looks in this folder first.
  mac: `cd ~/Documents && { [ -d mayorly-assets ] || git clone https://github.com/${REPO}.git; } && cd mayorly-assets && npm run app`,
};
const POLL_MS = 15_000;
const START_WAIT_MS = 180_000;

type Phase = "todo" | "blank" | "drawing" | "passing" | "done";
type Verb = "start" | "done" | "reopen";
interface Check { label: string; value: string; fix: string | null }
interface SlotData {
  id: string;
  class: string;
  w: number;
  h: number;
  frames: number;
  strip: boolean;
  framed: { dir: string; fps: number; extra?: string[] } | null;
  colors: number;
  blocks: string;
  order: number | null;
  rank: number | null;
  status?: string;
  phase: Phase;
  brief: string;
  use: string;
  sketchNote: string | null;
  sketch: boolean;
  base: string | null;
  bays: { holds: string; rects: [number, number, number, number][] } | null;
  drawn?: boolean;
  checks: { ok: boolean; blocking: Check[]; warnings: Check[]; used: number | null } | null;
  mtime?: number;
  saved?: number | null;
  inApp?: boolean | null;
}
interface Slot extends SlotData {
  art: string | null;
  sketchUrl: string | null;
  wip: boolean;
}
interface SyncStatus { on: boolean; state: "off" | "ok" | "busy" | "error"; message: string; at: number | null; wip: string[] }
interface LiveState { at: number; host: string; working: string | null; aseprite: boolean; app: boolean; sync?: SyncStatus; slots: SlotData[] }
interface DeskJson { slots: SlotData[]; wip?: string[]; base?: string }
interface Head { sha: string; date: string; message: string }
interface Heads { main: Head | null; wip: Head | null; stale?: boolean }
interface GitHubView { slots: Slot[]; updated: string; wipIds: string[]; stale: boolean }

const PHASE: Record<Phase, [string, string]> = {
  todo: ["to draw", "todo"],
  blank: ["ready to draw", "blank"],
  drawing: ["not passing yet", "bad"],
  passing: ["passes", "passing"],
  done: ["done", "done"],
};

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");
const chip = (kind?: string) => cx(styles.chip, kind && styles[`chip_${kind}`]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clock = (t: number) => new Date(t).toTimeString().slice(0, 5);

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private window */ } },
};

// ------------------------------------------------------------------ reading

const desks = new Map<string, Promise<DeskJson>>();
/** desk.json at a commit: immutable, so read once per commit. */
function readDesk(sha: string): Promise<DeskJson> {
  let p = desks.get(sha);
  if (!p) {
    p = fetch(`${RAW}/${sha}/desk.json`).then((r) => {
      if (!r.ok) throw new Error(r.status === 404 ? "There is no desk.json on GitHub yet." : `GitHub answered ${r.status}.`);
      return r.json() as Promise<DeskJson>;
    });
    desks.set(sha, p);
    p.catch(() => desks.delete(sha));
  }
  return p;
}

/** main's slots, with each slot desk-wip carries a drawing for taken from there instead. */
async function readGitHub(): Promise<GitHubView> {
  const res = await fetch(`${API_URL}/api/art-desk/heads`, { cache: "no-store" });
  if (!res.ok) throw new Error("GitHub could not be reached.");
  const heads = (await res.json()) as Heads;
  if (!heads.main) throw new Error("mayorly-assets has no main branch.");
  const [main, wip] = await Promise.all([
    readDesk(heads.main.sha),
    heads.wip ? readDesk(heads.wip.sha).catch(() => null) : null,
  ]);
  const wipIds = new Set(wip?.wip ?? []);
  const fromWip = new Map((wip?.slots ?? []).map((s) => [s.id, s]));
  const slots = main.slots.map((s): Slot => {
    const w = heads.wip && wipIds.has(s.id) && s.phase !== "done" ? fromWip.get(s.id) : undefined;
    const data = w ?? s;
    const sha = w && heads.wip ? heads.wip.sha : heads.main!.sha;
    const drawn = data.drawn ?? data.phase !== "todo";
    return { ...data, art: drawn ? `${RAW}/${sha}/art/${data.id}@1x.png` : null, sketchUrl: null, wip: !!w };
  });
  const updated = [heads.main.date, heads.wip?.date ?? ""].sort().pop() as string;
  return { slots, updated, wipIds: [...wipIds], stale: !!heads.stale };
}

function fromLive(st: LiveState): Slot[] {
  const inProgress = new Set(st.sync?.wip ?? []);
  return st.slots.map((s) => ({
    ...s,
    art: s.mtime ? `${DESK}/art/${s.id}.png?v=${s.mtime}` : null,
    sketchUrl: s.sketch ? `${DESK}/sketch/${s.id}.png` : null,
    wip: inProgress.has(s.id),
  }));
}

/** Is a desk answering on this computer? */
async function probeDesk(ms = 1500) {
  try {
    const r = await fetch(`${DESK}/api/state`, { cache: "no-store", signal: AbortSignal.timeout(ms) });
    return r.ok;
  } catch {
    return false;
  }
}

/** An iPad says Macintosh too, but it has a touch screen and no Art Desk.app. */
function thisComputer(): Computer {
  if (/Windows/i.test(navigator.userAgent)) return "windows";
  return /Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints < 2 ? "mac" : "other";
}

/**
 * Chrome asks before a public page reaches this computer (Local Network Access). "free": this browser
 * never asks, or the page is itself on this computer (a dev server), so look whenever.
 */
async function localAccess(): Promise<"free" | "granted" | "prompt" | "denied"> {
  if (["localhost", "127.0.0.1"].includes(location.hostname)) return "free";
  const perms = navigator.permissions;
  if (!perms?.query) return "free";
  for (const name of ["loopback-network", "local-network-access", "local-network"]) {
    try {
      return (await perms.query({ name } as unknown as PermissionDescriptor)).state as "granted" | "prompt" | "denied";
    } catch {
      /* this browser does not know that name */
    }
  }
  return "free";
}

// ------------------------------------------------------------------ pictures

function useStill() {
  const [still, setStill] = useState(false);
  useEffect(() => setStill(matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  return still;
}

function scaleOf(s: SlotData, box: number, max = 16) {
  const fh = s.strip ? s.h / s.frames : s.h;
  return Math.max(1, Math.min(max, Math.floor(Math.min(box / s.w, box / fh))));
}

/** A drawing at a whole scale that fits `box`, over a checkerboard; a strip plays at the app's speed. */
function Pic({ src, s, box, bays = false, frame = 0, play = false, still }: { src: string | null; s: SlotData; box: number; bays?: boolean; frame?: number; play?: boolean; still: boolean }) {
  const fh = s.strip ? s.h / s.frames : s.h;
  const k = scaleOf(s, box);
  const w = s.w * k;
  const h = fh * k;
  const loop = play && !!s.framed && s.frames > 1 && !still;
  const style = {
    width: w,
    height: h,
    backgroundImage: src ? `url("${src}")` : undefined,
    backgroundSize: `${w}px ${s.h * k}px`,
    backgroundPosition: `0 ${-frame * h}px`,
    ...(loop ? { "--travel": `${-s.h * k}px`, animationDuration: `${s.frames / (s.framed?.fps ?? 4)}s`, animationTimingFunction: `steps(${s.frames})` } : {}),
  } as CSSProperties;
  return (
    <div className={styles.checker} style={{ width: w, height: h }}>
      {src && <div className={cx(styles.px, loop && styles.play)} style={style} />}
      {bays && s.bays?.rects.map(([x, y, bw, bh], i) => (
        <i key={i} className={styles.bay} style={{ left: x * k, top: y * k, width: bw * k, height: bh * k }} />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ the page

function groups(slots: Slot[], working: string | null) {
  const by = (f: (s: Slot) => boolean) => slots.filter(f);
  const rank = (a: Slot, b: Slot) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || (a.order ?? 999) - (b.order ?? 999) || a.id.localeCompare(b.id);
  const now = by((s) => s.phase === "blank" || s.phase === "drawing" || s.phase === "passing")
    .sort((a, b) => Number(b.id === working) - Number(a.id === working) || (b.mtime ?? 0) - (a.mtime ?? 0) || rank(a, b));
  return [
    { key: "now", title: "Drawing now", rows: now, numbered: false, fold: false },
    { key: "next", title: "Up next", rows: by((s) => s.phase === "todo" && s.blocks === "today").sort(rank), numbered: true, fold: false },
    { key: "later", title: "Later", rows: by((s) => s.phase === "todo" && s.blocks !== "today").sort(rank), numbered: false, fold: false },
    { key: "done", title: "Done", rows: by((s) => s.phase === "done").sort((a, b) => a.id.localeCompare(b.id)), numbered: false, fold: true },
  ].filter((g) => g.rows.length);
}

function primary(s: Slot): { verb: Verb; label: string; cls: string } {
  if (s.phase === "todo") return { verb: "start", label: "Start working", cls: styles.go };
  if (s.phase === "passing") return { verb: "done", label: "Mark done", cls: styles.ok };
  return { verb: "start", label: "Open in Aseprite", cls: s.phase === "done" ? styles.ghost : styles.go };
}

export function ArtDesk() {
  const still = useStill();
  const [gh, setGh] = useState<GitHubView | null>(null);
  const [ghError, setGhError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveState | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [showBays, setShowBays] = useState(true);
  const [doneOpen, setDoneOpen] = useState(false);
  const [starting, setStarting] = useState<number | null>(null);
  const [waited, setWaited] = useState(0);
  const [setupHot, setSetupHot] = useState(false);
  const [toastMsg, setToastMsg] = useState<{ text: string; bad: boolean; on: boolean }>({ text: "", bad: false, on: false });
  const [flashing, setFlashing] = useState<Set<string>>(new Set());
  const [computer, setComputer] = useState<Computer>("windows");
  const toastTimer = useRef(0);
  const es = useRef<EventSource | null>(null);
  const pending = useRef<{ verb: Verb; id: string } | null>(null);
  const seenSave = useRef(new Map<string, number | null | undefined>());
  const setupRef = useRef<HTMLElement | null>(null);

  const toast = useCallback((text: string, bad = false) => {
    setToastMsg({ text, bad, on: true });
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg((t) => ({ ...t, on: false })), 3600);
  }, []);

  useEffect(() => {
    setSel(store.get("artdesk.sel"));
    setShowBays(store.get("artdesk.bays") !== "0");
    setDoneOpen(store.get("artdesk.doneOpen") === "1");
    setComputer(thisComputer());
  }, []);

  // ---------------------------------------------------------------- GitHub, while no desk is live here
  const loadGitHub = useCallback(async () => {
    try {
      setGh(await readGitHub());
      setGhError(null);
    } catch (e) {
      setGhError(e instanceof Error ? e.message : "GitHub could not be reached.");
    }
  }, []);

  useEffect(() => {
    if (live) return;
    loadGitHub();
    const t = window.setInterval(() => { if (document.visibilityState === "visible") loadGitHub(); }, POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") loadGitHub(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [live, loadGitHub]);

  // ---------------------------------------------------------------- the desk on this computer
  const connectLive = useCallback(() => {
    if (es.current) return;
    const source = new EventSource(`${DESK}/events`);
    es.current = source;
    let gone = 0;
    source.onmessage = (m) => {
      clearTimeout(gone);
      gone = 0;
      setLive(JSON.parse(m.data) as LiveState);
    };
    source.onerror = () => {
      if (gone) return;
      // Still gone a few seconds on: the desk stopped (it does ten minutes after its last page closes).
      gone = window.setTimeout(() => {
        source.close();
        es.current = null;
        setLive((was) => {
          if (was) toast("The desk on this computer has stopped. Showing GitHub; Start opens it again.", true);
          return null;
        });
      }, 5000);
    };
  }, [toast]);

  useEffect(() => {
    let off = false;
    // Look unasked only where nothing will prompt; otherwise Start is what asks.
    localAccess().then(async (a) => { if ((a === "free" || a === "granted") && !off && (await probeDesk())) connectLive(); });
    return () => { off = true; es.current?.close(); es.current = null; };
  }, [connectLive]);

  const act = useCallback(async (verb: Verb, id: string) => {
    toast({ start: `Opening ${id} in Aseprite`, done: `Marking ${id} done`, reopen: `Putting ${id} back on the list` }[verb]);
    try {
      const res = await fetch(`${DESK}/api/${verb}/${encodeURIComponent(id)}`, { method: "POST", headers: { "X-Art-Desk": "1" } });
      const body = await res.json();
      if (!res.ok) return toast(body.error ?? "That did not work.", true);
      if (verb === "start" && !body.opened) return toast("Aseprite was not found on this computer, so it opened with the default app.", true);
      if (verb === "start" && body.frames) toast(`${id}: opening frame-1.png in Aseprite. Agree to load the ${body.frames} frames as an animation${body.split ? " (the strip was newer, so the frames were made from it again)" : ""}`);
      else if (verb === "start") toast(body.created ? `${id}: a fresh canvas, opening in Aseprite` : `${id}: opening in Aseprite`);
      if (verb === "done") toast(`${id} is done${body.issue ? `, issue #${body.issue} closed` : ""}. Sending it to GitHub.`);
      if (verb === "reopen") toast(`${id} is back on the list`);
    } catch {
      toast("The desk on this computer is not answering.", true);
    }
  }, [toast]);

  // Live: whatever was waiting for the desk (a button pressed before it ran) happens now.
  const liveHost = live?.host ?? null;
  const wasStarting = useRef(false);
  useEffect(() => { wasStarting.current = starting != null; }, [starting]);
  useEffect(() => {
    if (!liveHost) return;
    if (wasStarting.current) toast(`The desk is running on ${liveHost}. Everything here is live.`);
    setStarting(null);
    const p = pending.current;
    pending.current = null;
    if (p) act(p.verb, p.id);
  }, [liveHost, act, toast]);

  /** Start: a desk already running is used; otherwise the launcher is asked to start one. */
  const start = useCallback(async (then?: { verb: Verb; id: string }) => {
    if (then) pending.current = then;
    if (es.current) return;
    if ((await localAccess()) === "denied") {
      setSetupHot(false);
      return toast("Chrome is blocking this page from reaching this computer. Click the icon left of the address, allow Local network access, and press Start again.", true);
    }
    setStarting(Date.now());
    setWaited(0);
    if (await probeDesk()) return connectLive();
    if (thisComputer() !== "other") window.location.href = "mayorly-art://start";
  }, [connectLive]);

  useEffect(() => {
    if (starting == null || live) return;
    let on = true;
    (async () => {
      while (on && Date.now() - starting < START_WAIT_MS) {
        await sleep(1500);
        if (!on) return;
        setWaited(Date.now() - starting);
        if (await probeDesk(1200)) { if (on) connectLive(); return; }
      }
      if (!on) return;
      setStarting(null);
      setSetupHot(true);
      setupRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      toast("No desk answered on this computer. Set it up once with the line below.", true);
    })();
    return () => { on = false; };
  }, [starting, live, connectLive, toast]);

  const syncNow = useCallback(async () => {
    toast("Syncing with GitHub");
    try {
      const res = await fetch(`${DESK}/api/sync`, { method: "POST", headers: { "X-Art-Desk": "1" } });
      const body = await res.json();
      const good = res.ok && body.state !== "error";
      toast(good ? "In step with GitHub" : body.message ?? body.error ?? "That did not work.", !good);
    } catch {
      toast("The desk on this computer is not answering.", true);
    }
  }, [toast]);

  // ---------------------------------------------------------------- what is shown
  const slots = useMemo(() => (live ? fromLive(live) : gh?.slots ?? []), [live, gh]);
  const working = live?.working ?? null;
  const gs = useMemo(() => groups(slots, working), [slots, working]);
  const ordered = useMemo(() => gs.flatMap((g) => (g.fold && !doneOpen ? [] : g.rows)), [gs, doneOpen]);
  const current = slots.find((s) => s.id === sel) ?? null;

  useEffect(() => {
    if (!slots.length || slots.some((s) => s.id === sel)) return;
    setSel(working ?? gs[0]?.rows[0]?.id ?? null);
  }, [slots, sel, working, gs]);

  // A save that just landed: its row flashes.
  useEffect(() => {
    if (!live) return;
    const hit = new Set<string>();
    for (const s of live.slots) {
      const seen = seenSave.current;
      if (s.saved && seen.has(s.id) && seen.get(s.id) !== s.saved) hit.add(s.id);
      seen.set(s.id, s.saved);
    }
    if (!hit.size) return;
    setFlashing(hit);
    const t = window.setTimeout(() => setFlashing(new Set()), 900);
    return () => clearTimeout(t);
  }, [live]);

  const pick = useCallback((id: string, scroll = false) => {
    setSel(id);
    store.set("artdesk.sel", id);
    if (scroll) document.querySelector(`[data-slot="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
  }, []);

  const press = useCallback((verb: Verb, id: string) => {
    pick(id);
    if (live) return void act(verb, id);
    toast(`Starting the desk on this computer for ${id}`);
    start({ verb, id });
  }, [live, act, start, pick, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (!slots.length || e.altKey || e.ctrlKey || e.metaKey || t?.closest?.("input, textarea, select, [contenteditable]")) return;
      const ids = ordered.map((s) => s.id);
      const i = sel ? ids.indexOf(sel) : -1;
      const s = current;
      if (e.key === "j" || e.key === "ArrowDown") pick(ids[Math.min(ids.length - 1, i + 1)] ?? ids[0], true);
      else if (e.key === "k" || e.key === "ArrowUp") pick(ids[Math.max(0, i - 1)] ?? ids[0], true);
      // Enter on a button, a link or the Done fold's summary is that control's own, not a start.
      else if (e.key === "Enter" && s && !t?.closest?.("button, a, summary")) press("start", s.id);
      else if (e.key === "d" && s?.phase === "passing") press("done", s.id);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [slots.length, ordered, sel, current, pick, press]);

  const setup = computer === "mac" ? "mac" : "windows";
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(INSTALL[setup]);
      toast(`Copied. Paste it into ${setup === "mac" ? "Terminal" : "PowerShell"} and press Enter.`);
    } catch {
      toast("Select the line and copy it.", true);
    }
  }, [toast, setup]);

  // ---------------------------------------------------------------- render
  const n = (f: (s: Slot) => boolean) => slots.filter(f).length;
  const sync = live?.sync;
  const syncLabel = !sync || sync.state === "off" ? `Not syncing${sync?.message ? `: ${sync.message}` : ""}`
    : sync.state === "busy" ? `Syncing: ${sync.message}`
    : sync.state === "error" ? `Not synced: ${sync.message}`
    : `Synced ${sync.at ? clock(sync.at) : ""}${sync.wip?.length ? `, ${sync.wip.length} in progress` : ""}`;

  return (
    <div className={styles.root}>
      <header className={styles.top}>
        <div className={styles.brand}>
          <h1>Art desk</h1>
          <a href={`https://github.com/${REPO}`} target="_blank" rel="noreferrer">mayorly-assets</a>
        </div>
        {slots.length > 0 && (
          <div className={styles.tally}>
            <span className={styles.today}><b>{n((s) => s.phase !== "done" && s.blocks === "today")}</b>to draw today</span>
            <span><b>{n((s) => s.phase !== "done" && s.blocks !== "today")}</b>later</span>
            <span><b>{n((s) => s.phase === "done")}</b>done</span>
          </div>
        )}
        <div className={styles.status}>
          {live ? (
            <>
              <span className={cx(styles.pill, !live.aseprite && styles.pillOff)}>{live.aseprite ? "Aseprite found" : "Aseprite not found"}</span>
              <span className={cx(styles.pill, !live.app && styles.pillOff)}>{live.app ? "Copying into the app" : "Not copying into the app"}</span>
              <button type="button" className={cx(styles.pill, (!sync || sync.state === "off" || sync.state === "error") && styles.pillOff)} disabled={!sync?.on} onClick={syncNow} title={sync?.on ? "Pull from GitHub and send everything now" : "This desk is not syncing with GitHub"}>
                {syncLabel}
              </button>
              <span className={cx(styles.source, styles.sourceLive)}><i />Live on {live.host}</span>
            </>
          ) : (
            <>
              {gh && (ghError ? (
                // A poll failed with an older read still on screen: say the list is not current.
                <span className={cx(styles.source, styles.sourceBad)} title={`${ghError.replace(/\.?$/, ".")} Trying again every ${POLL_MS / 1000} s.`}>
                  <i />Could not refresh, showing the last read from GitHub
                </span>
              ) : (
                <span className={cx(styles.source, styles.sourceGit)} title={`GitHub, ${gh.updated}`}>
                  <i />From GitHub, updated {ago(gh.updated)}{gh.stale ? " (GitHub is slow to answer)" : ""}
                </span>
              ))}
              <button type="button" className={cx(styles.btn, styles.go)} onClick={() => start()} disabled={starting != null}>
                {starting != null ? "Starting" : "Start"}
              </button>
            </>
          )}
        </div>
      </header>

      {starting != null && !live && (
        <div className={styles.banner} role="status">
          <span className={styles.spinner} aria-hidden="true" />
          <div>
            {computer === "windows" ? (
              <p>
                <b>Starting the desk on this computer.</b> If Chrome asks to open Mayorly Art Desk, choose Open (tick Always allow), and Allow it to reach this computer.
                {" "}A first start may take a minute while it fetches the repo.
                {waited > 10_000 && <> Nothing happening? This computer is not set up yet: run the line at the bottom once.</>}
              </p>
            ) : computer === "mac" ? (
              <p>
                <b>Starting the desk on this Mac.</b> If your browser asks to open Art Desk, choose Open, and allow this page to reach this computer.
                {waited > 10_000 && <> Nothing happening? Open Art Desk from Spotlight: it is the same desk. If it is not there, run the line at the bottom once.</>}
              </p>
            ) : (
              <p>
                <b>Waiting for a desk on this computer.</b> The desk runs on a Mac or a Windows computer, with Aseprite. Open this page there and press Start.
              </p>
            )}
          </div>
          <button type="button" className={styles.bannerClose} onClick={() => setStarting(null)} aria-label="Stop waiting">×</button>
        </div>
      )}

      {!slots.length ? (
        <div className={styles.empty}>
          {ghError ? (
            <>
              <p>{ghError}</p>
              <button type="button" className={cx(styles.btn, styles.ghost)} onClick={loadGitHub}>Try again</button>
            </>
          ) : (
            <p>Reading the desk from GitHub</p>
          )}
        </div>
      ) : (
        <div className={styles.desk}>
          <section aria-label="Every slot">
            {gs.map((g) => {
              const rows = (
                <div className={styles.rows}>
                  {g.rows.map((s, i) => (
                    <Row key={s.id} s={s} n={g.numbered ? i + 1 : 0} selected={s.id === sel} working={s.id === working} flash={flashing.has(s.id)} live={!!live} still={still} onPick={pick} onPress={press} />
                  ))}
                </div>
              );
              const head = <h2 className={styles.groupHead}>{g.title} <span>{g.rows.length}</span></h2>;
              return g.fold ? (
                <details key={g.key} className={styles.group} open={doneOpen} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setDoneOpen(o); store.set("artdesk.doneOpen", o ? "1" : "0"); }}>
                  <summary className={styles.fold}>{head}</summary>
                  {rows}
                </details>
              ) : (
                <section key={g.key} className={styles.group}>{head}{rows}</section>
              );
            })}
          </section>
          <aside className={styles.detail} aria-live="polite">
            {current ? (
              <Detail s={current} live={!!live} still={still} showBays={showBays} onBays={(v) => { setShowBays(v); store.set("artdesk.bays", v ? "1" : "0"); }} onPress={press} />
            ) : (
              <p className={styles.dim}>Pick a slot.</p>
            )}
          </aside>
        </div>
      )}

      {slots.length > 0 && <p className={styles.keys}>j k or the arrows to move, Enter to start or open in Aseprite, d to mark done</p>}

      <section ref={setupRef} className={cx(styles.setup, setupHot && styles.setupHot)} aria-labelledby="art-desk-setup">
        <h2 id="art-desk-setup">Draw on this computer</h2>
        <p>
          {computer === "mac" ? "Once per Mac, in Terminal." : "Once per Windows computer, in PowerShell."} After that, Start on this page opens the desk here, and what you draw reaches GitHub (and this page) on its own.
        </p>
        <div className={styles.cmd}>
          <code>{INSTALL[setup]}</code>
          <button type="button" className={cx(styles.btn, styles.ghost)} onClick={copy}>Copy</button>
        </div>
        {setup === "mac" ? (
          <ul className={styles.steps}>
            <li><b>Needs three things first</b>Node.js, git signed in to GitHub, and Apple&apos;s command line tools (<code>xcode-select --install</code>).</li>
            <li><b>Finds the repo</b>mayorly-assets in your Documents, or a fresh clone there.</li>
            <li><b>Makes the app</b>Art Desk, in Applications. Open it from Spotlight for the desk in a window of its own.</li>
            <li><b>Wires up Start</b>The mayorly-art:// link this page opens, which starts the desk with no window.</li>
          </ul>
        ) : (
          <ul className={styles.steps}>
            <li><b>Gets what is missing</b>Git and Node.js, through winget, which asks before it installs.</li>
            <li><b>Finds the repo</b>A clone of mayorly-assets anywhere on the computer, or a fresh one in Documents\Mayorly.</li>
            <li><b>Signs git in once</b>So the desk can send your drawings to GitHub with nobody typing a git command.</li>
            <li><b>Wires up Start</b>The mayorly-art:// link this page opens, and an Art desk shortcut in Start and on the desktop.</li>
          </ul>
        )}
      </section>

      <div className={cx(styles.toast, toastMsg.on && styles.toastOn, toastMsg.bad && styles.toastBad)} role="status">{toastMsg.text}</div>
    </div>
  );
}

// ------------------------------------------------------------------ a row and the slot picked

function Row({ s, n, selected, working, flash, live, still, onPick, onPress }: {
  s: Slot; n: number; selected: boolean; working: boolean; flash: boolean; live: boolean; still: boolean;
  onPick: (id: string) => void; onPress: (verb: Verb, id: string) => void;
}) {
  const [label, kind] = PHASE[s.phase];
  const p = primary(s);
  const status = s.phase === "drawing" && s.checks ? `${s.checks.blocking.length} to fix` : label;
  const thumb = s.art && (s.phase !== "blank" || s.base)
    ? <Pic src={s.art} s={s} box={64} play still={still} />
    : s.sketchUrl ? <Pic src={s.sketchUrl} s={s} box={64} still={still} /> : <span className={styles.none}>{s.w}x{s.h}</span>;
  return (
    <div data-slot={s.id} className={cx(styles.row, selected && styles.rowSel, flash && styles.flash)} role="button" tabIndex={-1} onClick={() => onPick(s.id)}>
      <div className={styles.thumb}>{thumb}</div>
      <div className={styles.rowMain}>
        <div className={styles.rowId}>{n > 0 && <span className={styles.n}>{n}</span>}{s.id}</div>
        <div className={styles.rowUse}>{s.use}</div>
        <div className={styles.rowMeta}>
          {working && <span className={chip("working")}>on your desk</span>}
          <span className={chip(kind)}>{status}</span>
          {s.wip && <span className={chip("wip")}>in progress</span>}
          <span className={chip()}>{s.class} {s.w}x{s.h}{s.frames > 1 ? `, ${s.frames} frames` : ""}</span>
          {s.framed && <span className={chip()}>frame by frame</span>}
          {s.inApp === false ? <span className={chip()}>not in the app yet</span> : s.inApp ? <span className={chip("done")}>in the app</span> : null}
        </div>
      </div>
      <button type="button" className={cx(styles.btn, p.cls)} onClick={(e) => { e.stopPropagation(); onPress(p.verb, s.id); }} title={live ? undefined : "Starts the desk on this computer first"}>
        {p.label}
      </button>
    </div>
  );
}

function Detail({ s, live, still, showBays, onBays, onPress }: {
  s: Slot; live: boolean; still: boolean; showBays: boolean; onBays: (v: boolean) => void; onPress: (verb: Verb, id: string) => void;
}) {
  const [label, kind] = PHASE[s.phase];
  const p = primary(s);
  const box = 220;
  const k = s.art ? scaleOf(s, box) : s.sketchUrl ? scaleOf(s, box) : null;
  const looping = !!s.art && !!s.framed && !still;
  const fh = s.h / s.frames;
  const extra = s.framed?.extra ?? [];
  const hasFrames = !!s.framed && !!s.art;
  const c = s.checks;

  let saved: React.ReactNode;
  if (!s.art) saved = <span className={styles.saved}>no canvas yet</span>;
  else if (!live) saved = <span className={cx(styles.saved, c?.ok ? styles.savedOk : c ? styles.savedBad : undefined)}>{s.phase === "blank" ? `${s.base ? `${s.base} placed` : "blank"}, nothing drawn yet` : `${s.wip ? "in progress, " : "on GitHub, "}${c?.ok ? "passes" : `${c?.blocking.length ?? 0} to fix`}`}</span>;
  else {
    const at = new Date(s.saved ?? s.mtime ?? 0).toTimeString().slice(0, 8);
    saved = s.phase === "blank"
      ? <span className={styles.saved}>{s.base ? `${s.base} placed` : "blank"}, made {at}</span>
      : <span className={cx(styles.saved, c?.ok ? styles.savedOk : styles.savedBad)}>saved {at}, {c?.ok ? "passes" : `${c?.blocking.length ?? 0} to fix`}</span>;
  }

  return (
    <>
      <div className={styles.dHead}>
        <div>
          <h2>{s.id}</h2>
          <div className={styles.chips}>
            <span className={chip(kind)}>{label}</span>
            {s.wip && <span className={chip("wip")}>in progress</span>}
            <span className={chip()}>{s.class} {s.w}x{s.h}{s.frames > 1 ? `, ${s.frames} frames` : ""}</span>
            <span className={chip()}>up to {s.colors} colours</span>
            {s.inApp === false ? <span className={chip()}>not in the app yet</span> : s.inApp ? <span className={chip("done")}>in the app</span> : null}
          </div>
        </div>
        <div className={styles.dActions}>
          <button type="button" className={cx(styles.btn, p.cls)} onClick={() => onPress(p.verb, s.id)}>
            {p.label} <kbd>{p.verb === "done" ? "D" : "Enter"}</kbd>
          </button>
          {p.verb === "done" && <button type="button" className={cx(styles.btn, styles.ghost)} onClick={() => onPress("start", s.id)}>Open in Aseprite</button>}
          {s.phase === "done" && <button type="button" className={cx(styles.btn, styles.ghost)} onClick={() => onPress("reopen", s.id)}>Reopen</button>}
        </div>
      </div>

      <div className={cx(styles.stage, !(s.sketchUrl || hasFrames) && styles.stageOne)}>
        <div className={styles.pane}>
          <div className={styles.paneLabel}><span>Your drawing{s.art && k ? `, ${k}x` : ""}{looping ? `, at the app's ${s.framed?.fps} fps` : ""}</span></div>
          <div className={styles.paneBox}>{s.art ? <Pic src={s.art} s={s} box={box} bays={showBays} play still={still} /> : <span className={styles.dim}>No canvas yet</span>}</div>
          {saved}
        </div>
        {hasFrames && (
          <div className={styles.pane}>
            <div className={styles.paneLabel}><span>Each frame</span></div>
            <div className={styles.paneBox}>
              <div className={styles.frames}>
                {Array.from({ length: s.frames }, (_, f) => (
                  <figure key={f}><Pic src={s.art} s={s} box={100} frame={f} still={still} /><figcaption>frame-{f + 1}.png</figcaption></figure>
                ))}
              </div>
            </div>
          </div>
        )}
        {s.sketchUrl && (
          <div className={styles.pane}>
            <div className={styles.paneLabel}>
              <span>The layout sketch</span>
              {s.bays && (
                <label className={styles.toggle} title="Outline the areas the app draws on">
                  <input type="checkbox" checked={showBays} onChange={(e) => onBays(e.target.checked)} /> areas
                </label>
              )}
            </div>
            <div className={styles.paneBox}><Pic src={s.sketchUrl} s={s} box={box} bays={showBays} still={still} /></div>
          </div>
        )}
      </div>

      {s.framed && (
        <div className={styles.dSection}>
          <h3>Drawn one frame at a time</h3>
          <p>
            {s.phase === "todo" ? "Start working" : "Open in Aseprite"} opens <code>{s.framed.dir}/frame-1.png</code>, one {s.w}x{fh} frame with its middle at the canvas&apos;s middle. Aseprite asks to load the {s.frames} numbered frames as an animation: <b>Agree</b>, and they sit on one timeline. <kbd>F3</kbd> shows the other frames faintly while you draw, <kbd>Enter</kbd> plays the loop. Save with <kbd>Ctrl+S</kbd> and Agree to write the {s.frames} files: the desk stacks them into <code>art/{s.id}@1x.png</code> at once, top to bottom, and checks it here.
          </p>
          {extra.length > 0 && (
            <p className={styles.noteBad}>{extra.join(", ")} {extra.length === 1 ? "is" : "are"} beyond this slot&apos;s {s.frames} frames and left out of the strip. Delete the extra frame in Aseprite&apos;s timeline, then save.</p>
          )}
        </div>
      )}
      <div className={styles.dSection}><h3>Where it shows</h3><p>{s.use}</p></div>
      {s.base && <div className={styles.dSection}><h3>Starts from</h3><p>{s.base}, your drawing, placed on every new canvas where it sits in this one, so you draw over it.</p></div>}
      <div className={styles.dSection}><h3>The brief</h3><p>{s.brief}</p></div>
      {s.sketchNote && <div className={styles.dSection}><h3>About the sketch</h3><p>{s.sketchNote}</p></div>}
      {s.bays && (
        <div className={styles.dSection}>
          <h3>What the app draws on it</h3>
          <p>{s.bays.holds}, in {s.bays.rects.length === 1 ? "one area" : `${s.bays.rects.length} areas`}: {s.bays.rects.map(([x, y, w, h]) => `${w}x${h} at (${x},${y})`).join(", ")}. Keep {s.bays.rects.length === 1 ? "it" : "each"} flat: fully opaque, at most 3 colours.</p>
        </div>
      )}
      <div className={styles.dSection}>
        <h3>Checks</h3>
        {s.phase === "todo" ? (
          <p>Nothing drawn yet. Start working makes the canvas, the right size with the palette built in{s.base ? `, with ${s.base} already placed to draw from` : ""}, and opens it beside its sketch.</p>
        ) : s.phase === "blank" ? (
          <p>{s.base ? `${s.base} is placed, nothing drawn on it yet. Draw over it; every save is checked here as soon as it lands.` : "An empty canvas, waiting for you. Every save is checked here as soon as it lands."}</p>
        ) : c ? (
          <ul className={styles.checks}>
            {c.blocking.map((x, i) => <CheckItem key={`b${i}`} x={x} kind={styles.bad} />)}
            {c.ok && <li className={styles.good}><b>Passes every check</b><span className={styles.v}>{c.used != null ? `${c.used} of ${s.colors} colours` : ""}</span></li>}
            {c.warnings.map((x, i) => <CheckItem key={`w${i}`} x={x} kind={styles.warn} />)}
          </ul>
        ) : null}
      </div>
    </>
  );
}

function CheckItem({ x, kind }: { x: Check; kind: string }) {
  return (
    <li className={kind}>
      <b>{x.label}</b><span className={styles.v}>{x.value}</span>
      {x.fix && <span className={styles.fix}>{x.fix}</span>}
    </li>
  );
}
