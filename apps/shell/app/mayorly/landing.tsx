"use client";

/**
 * /mayorly: the landing page for Mayorly, the desk timer that pays in coins, and where its app and
 * Chrome extension are downloaded. Built from the app's own material: its face (Barlow Condensed),
 * its colours, the founder's pixel sprites shown at whole scales, and screenshots of the real app
 * running on sample data. The hero is a working piece of the app: a page tomato of one minute that
 * pays a coin, and a couch that spends it. Downloads go through /mayorly/download/<file>, which
 * always sends the latest release's file.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import styles from "./landing.module.css";

const DL = "/mayorly/download";
const REPO = "https://github.com/shane1595042264/mayorly-app";
const TESTFLIGHT = "https://testflight.apple.com/join/zCGbjPGd";
const PRIVACY = "/mayorly/privacy";
/** Mayorly itself, in any browser, at its own address. */
const OPEN = "https://mayorly.app/app/";
const ART = "/mayorly";

/** A page tomato is one minute, so a visitor sees a coin land; the app's is 25. */
const PAGE_TOMATO_MS = 60_000;
const COUCH_MS = 30_000;

type Os = "mac" | "windows" | "other";

function useOs(): Os {
  const [os, setOs] = useState<Os>("other");
  useEffect(() => {
    const p = `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
    setOs(/mac|iphone|ipad/.test(p) ? "mac" : /win/.test(p) ? "windows" : "other");
  }, []);
  return os;
}

/** One of the founder's sprites at a whole scale, never resampled. */
function Sprite({ name, w, h, scale, frames = 1, still, alt, className }: { name: string; w: number; h: number; scale: number; frames?: number; still?: boolean; alt: string; className?: string }) {
  const style = {
    width: w * scale,
    height: h * scale,
    backgroundImage: `url(${ART}/${name}.png)`,
    backgroundSize: `${w * scale}px ${h * scale * frames}px`,
    "--frame": `${-h * scale}px`,
  } as CSSProperties;
  return <span role="img" aria-label={alt} className={`${styles.sprite} ${frames > 1 && !still ? styles.strip : ""} ${className ?? ""}`} style={style} />;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** The hero's fragment: the pet as it sits in a screen's corner, working. */
function DeskFragment() {
  const [mode, setMode] = useState<"idle" | "work" | "paused" | "couch">("idle");
  const [workMs, setWorkMs] = useState(0);
  const [couchMs, setCouchMs] = useState(0);
  const [tomatoes, setTomatoes] = useState(0);
  const [coins, setCoins] = useState(0);
  const [note, setNote] = useState("Start, and a tomato grows while you work.");
  const [pop, setPop] = useState(0);
  const [nope, setNope] = useState(0);
  const last = useRef<number | null>(null);

  useEffect(() => {
    if (mode !== "work" && mode !== "couch") {
      last.current = null;
      return;
    }
    let raf = 0;
    const step = (t: number) => {
      const dt = last.current === null ? 0 : t - last.current;
      last.current = t;
      if (mode === "work") {
        setWorkMs((ms) => {
          const next = ms + dt;
          if (next < PAGE_TOMATO_MS) return next;
          setTomatoes((n) => n + 1);
          setCoins((n) => n + 1);
          setPop((n) => n + 1);
          setNote("A tomato. It paid one coin.");
          return next - PAGE_TOMATO_MS;
        });
      } else {
        setCouchMs((ms) => {
          const next = ms - dt;
          if (next > 0) return next;
          setMode("paused");
          setNote("The couch time is up. Back to the desk.");
          return 0;
        });
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [mode]);

  const start = useCallback(() => {
    if (mode === "work") {
      setMode("paused");
      setNote("Held. The tomato waits where it is.");
    } else {
      setMode("work");
      setNote("Working. One page tomato is a minute; the app's is 25.");
    }
  }, [mode]);

  const couch = useCallback(() => {
    if (mode === "couch") return;
    if (coins < 1) {
      setNope((n) => n + 1);
      setNote("Insert coin: the couch takes one, and only work pays them.");
      return;
    }
    setCoins((n) => n - 1);
    setCouchMs(COUCH_MS);
    setMode("couch");
    setNote("On the couch. That coin bought this time.");
  }, [coins, mode]);

  const onCouch = mode === "couch";
  const grown = workMs / PAGE_TOMATO_MS;
  const sprite = onCouch ? "pet.tomato.couch" : "pet.tomato.work";

  return (
    <div className={styles.desk} data-ui>
      <div className={styles.deskScreen}>
        <div className={styles.corner}>
          <div className={styles.sign}>
            <span className={styles.code} style={{ background: onCouch ? "var(--leisure)" : "var(--pro)" }}>{onCouch ? "COUCH" : "PRO"}</span>
            <span className={styles.signTitle}>{onCouch ? "Slay the Spire 2" : "Write the landing page"}</span>
          </div>
          <div className={styles.petRow}>
            <span className={styles.count}>{onCouch ? "" : (tomatoes + grown).toFixed(1)}</span>
            <span className={`${styles.timer} ${onCouch ? styles.timerCouch : ""}`}>{onCouch ? clock(couchMs) : clock(PAGE_TOMATO_MS - workMs)}</span>
            <span key={`${sprite}-${pop}`} className={pop && !onCouch ? styles.hop : undefined}>
              <Sprite name={sprite} w={24} h={24} scale={4} frames={onCouch ? 1 : 2} still={mode !== "work"} alt="The Mayorly tomato" />
            </span>
          </div>
          <div className={styles.water} style={{ transform: `scaleX(${onCouch ? couchMs / COUCH_MS : grown})`, background: onCouch ? "var(--leisure)" : "var(--accent)" }} />
        </div>
      </div>
      <div className={styles.deskBar}>
        <button type="button" className={styles.deskBtn} onClick={start} disabled={onCouch}>
          {mode === "work" ? "Hold" : mode === "idle" ? "Start a tomato" : "Back to work"}
        </button>
        <button type="button" key={nope} className={`${styles.deskBtn} ${styles.deskCouch} ${nope ? styles.shake : ""}`} onClick={couch} disabled={onCouch}>
          Sit on the couch
        </button>
        <span key={`c${pop}`} className={`${styles.purse} ${pop ? styles.bump : ""}`}>
          <Sprite name="icon.coin" w={16} h={16} scale={2} alt="Coin" />
          <b>{coins}</b> {coins === 1 ? "coin" : "coins"}
        </span>
      </div>
      <p className={styles.readout} aria-live="polite">{note}</p>
    </div>
  );
}

const FEATURES: { title: string; lines: string; img?: string; pos?: string; alt: string; fragment?: ReactNode }[] = [
  { title: "Type a line, it files itself", lines: "Write what you have to do in plain words. The clerk files it in the right ledger with an estimate, and learns from every move you correct.", img: "flow", pos: "-40px -175px", alt: "The Flow tab: tasks filed in ledgers LGL, DNC, CAR with estimates and tomatoes" },
  { title: "Ledgers on a shelf", lines: "Work, school, a side project: each is a ledger with its own colour and code. They stand as books on the founder's hand-drawn shelf.", img: "shelf", pos: "-50px -70px", alt: "The Shelf tab: a pixel room with a bookshelf, an open ledger and a desk" },
  { title: "Alt+Q flips two tasks", lines: "Like a primary and a secondary weapon. The clock carries on, so the switch costs nothing and nothing is lost.", alt: "", fragment: <SwitchFragment /> },
  { title: "The week plans itself", lines: "Every open task is placed in your hours, earliest due first. Your own events are never moved; drag a block to pin it.", img: "calendar", pos: "-300px -150px", alt: "The Calendar tab: a week with planned blocks in ledger colours" },
  { title: "The couch costs coins", lines: "Games, shows, streams. Every 25 minutes there costs one coin, what a tomato of work paid. Rests are free, and nothing punishes a bad week.", img: "leisure", pos: "-30px -265px", alt: "The Leisure tab: coins, the couch list, and Slay the Spire 2 playing" },
  { title: "A record, no streaks", lines: "Focus by ledger and by day, the coins in and out, and the clerk's log of every filing. No decay, no penalties.", img: "record", pos: "-10px -40px", alt: "The Record tab: focus today, coins, and the last seven days" },
];

function SwitchFragment() {
  const [on, setOn] = useState(0);
  const rows = [
    { code: "PRO", color: "var(--pro)", title: "Quarterly report", time: "14:02" },
    { code: "DNC", color: "var(--dnc)", title: "Footwork drills", time: "09:41" },
  ];
  return (
    <div className={styles.switcher} data-ui>
      <div className={styles.keys}>
        <kbd>Alt</kbd>
        <span>+</span>
        <button type="button" className={styles.keyQ} onClick={() => setOn((n) => 1 - n)} aria-label="Press Q to switch">Q</button>
      </div>
      {rows.map((r, i) => (
        <div key={r.code} className={`${styles.switchRow} ${i === on ? styles.switchOn : ""}`}>
          <span className={styles.code} style={{ background: r.color }}>{r.code}</span>
          <span className={styles.switchTitle}>{r.title}</span>
          <span className={styles.mono}>{r.time}</span>
        </div>
      ))}
    </div>
  );
}

const BOARD: { code: string; color: string; title: string; facts: [string, string, string]; status: string; statusColor: string; detail: string }[] = [
  { code: "LGL", color: "var(--lgl)", title: "Review lease renewal clause 7", facts: ["30 min", "1.0", "due Dec 19"], status: "On the desk", statusColor: "var(--accent)", detail: "On the desk now: 25 minutes in, one tomato grown. It pays its coin when the task is cleared." },
  { code: "LGL", color: "var(--lgl)", title: "Scan and file the signed NDA", facts: ["15 min", "0.0", "due Dec 19"], status: "Planned", statusColor: "#5a6b7a", detail: "Planned for 9:30 tomorrow, between your own events. A missed block is simply placed again." },
  { code: "DNC", color: "var(--dnc)", title: "Footwork drills, three sets", facts: ["25 min", "0.1", "due Dec 18"], status: "Planned", statusColor: "#5a6b7a", detail: "Filed by the clerk from 'footwork drills x3', estimate and all." },
  { code: "PRO", color: "var(--pro)", title: "Draft the quarterly report", facts: ["90 min", "3.4", "due Dec 22"], status: "Parked", statusColor: "#8b6f3d", detail: "Parked when you switched away. Alt+Q brings it back with its clock where it was." },
  { code: "CAR", color: "var(--car)", title: "Tailor resume for the next posting", facts: ["45 min", "0.0", "due Dec 20"], status: "Planned", statusColor: "#5a6b7a", detail: "Sessions of 30 minutes to two hours, back to back, on the five-minute grid." },
  { code: "CAR", color: "var(--car)", title: "Send two follow-up emails", facts: ["20 min", "0.0", "due Dec 20"], status: "Planned", statusColor: "#5a6b7a", detail: "Short work is one session; nothing is thrown away when the week overflows." },
  { code: "TRAY", color: "#3a4048", title: "Book a haircut", facts: ["est", "0.0", ""], status: "Tray", statusColor: "#3a4048", detail: "No ledger named and no AI key: it waits in the tray, planned as one short session." },
  { code: "COUCH", color: "var(--leisure)", title: "Slay the Spire 2", facts: ["coin", "1.0", ""], status: "Couch", statusColor: "var(--leisure)", detail: "Entertainment goes to the couch list, not a ledger. Each tomato of it costs one coin." },
];

function Board() {
  const [open, setOpen] = useState(3);
  return (
    <div className={styles.board} data-ui role="list" aria-label="A flow of tasks, set as a board">
      {BOARD.map((r, i) => (
        <button key={r.title} type="button" role="listitem" className={`${styles.boardRow} ${i === open ? styles.boardOpen : ""}`} onClick={() => setOpen(i)} aria-expanded={i === open}>
          <span className={styles.boardCode} style={{ background: r.color }}>{r.code}</span>
          <span className={styles.boardName}>{r.title}</span>
          <span className={styles.boardFact}>{r.facts[0]}</span>
          <span className={styles.boardFact}><img src={`${ART}/icon.tomato.png`} width={16} height={16} alt="" className={styles.px} /> {r.facts[1]}</span>
          <span className={styles.boardFact}>{r.facts[2]}</span>
          <span className={styles.boardStatus} style={{ background: r.statusColor }}>{r.status}</span>
          {i === open && <span className={styles.boardDetail}>{r.detail}</span>}
        </button>
      ))}
    </div>
  );
}

const FAQ: { q: string; a: ReactNode }[] = [
  { q: "What does it cost?", a: <>Nothing. Download it and use it; the code is public on <a href={REPO}>GitHub</a>.</> },
  { q: "Mac or Windows?", a: <>Both, built from one codebase. On a Mac, open the disk image and drag Mayorly to Applications; if macOS says it cannot verify Mayorly, click Open Anyway in System Settings, Privacy &amp; Security. On Windows, run the setup; if SmartScreen warns, choose More info, then Run anyway. Both update themselves.</> },
  { q: "What does the extension do?", a: <>It tells Mayorly when you send ChatGPT, Claude or Gemini a prompt, so the desk can switch to your other task while it thinks. On a stream you put in a rule, it notices a death or an ad break and switches you away, muting the stream. It never reads a prompt or watches your screen. Its tomato in the toolbar sends the founder feedback, with a picture of the tab only if you tick it.</> },
  { q: "Do I need an account?", a: <>No. Sign in with Google only to keep your computers and phone in step; without it, everything stays on this computer.</> },
  { q: "Is there a phone app?", a: <>Yes, for iPhone, through <a href={TESTFLIGHT}>TestFlight</a>. It runs the same desk and syncs with your computers.</> },
  { q: "Where does my data go?", a: <>Your save lives beside the app. Signed in, a copy syncs to Mayorly&apos;s server, and AI keys travel sealed. The <a href={PRIVACY}>privacy policy</a> has the details.</> },
];

function Faq() {
  const [sel, setSel] = useState(0);
  return (
    <div className={styles.faq}>
      <ul className={styles.faqList}>
        <li><h2 className={styles.faqHead}>Plain answers</h2></li>
        {FAQ.map((f, i) => (
          <li key={f.q}>
            <button type="button" className={`${styles.faqQ} ${i === sel ? styles.faqSel : ""}`} onMouseEnter={() => setSel(i)} onFocus={() => setSel(i)} onClick={() => setSel(i)} aria-expanded={i === sel}>
              <span className={styles.dot} />
              {f.q}
            </button>
            {i === sel && <p className={styles.faqInline}>{f.a}</p>}
          </li>
        ))}
      </ul>
      <div className={styles.faqPane} aria-live="polite">
        <p key={sel} className={styles.faqA}>{FAQ[sel].a}</p>
      </div>
    </div>
  );
}

function Downloads({ os, big }: { os: Os; big?: boolean }) {
  const mac = (
    <a key="mac" className={`${styles.btn} ${os !== "windows" ? styles.btnPrimary : ""}`} href={`${DL}/mac-arm64`}>Download for Mac</a>
  );
  const win = (
    <a key="win" className={`${styles.btn} ${os === "windows" ? styles.btnPrimary : ""}`} href={`${DL}/windows`}>Download for Windows</a>
  );
  return (
    <div className={`${styles.downloads} ${big ? styles.downloadsBig : ""}`}>
      {os === "windows" ? [win, mac] : [mac, win]}
      <a className={styles.btn} href={OPEN}>Open Mayorly</a>
      <span className={styles.small}>
        Open Mayorly runs it in this browser, with nothing to install. Intel Mac: <a href={`${DL}/mac-x64`}>this one</a>. Every file is on the <a href={`${REPO}/releases/latest`}>latest release</a>.
      </span>
    </div>
  );
}

/** Reveals the parts of a section as they come into view, once. */
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>(`.${styles.reveal}`);
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add(styles.shown); io.unobserve(e.target); }
    }, { rootMargin: "0px 0px -10% 0px" });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}

export function MayorlyLanding() {
  const os = useOs();
  useReveal();
  return (
    <div className={styles.root}>
      <section className={styles.hero} aria-labelledby="mayorly-title">
        <div className={styles.heroLeft}>
          <span className={styles.mark}>
            <Sprite name="tomato" w={16} h={16} scale={3} alt="" />
            <span>MAYORLY</span>
          </span>
          <div className={styles.heroText}>
            <h1 id="mayorly-title" className={styles.h1}>
              <span className={styles.line}><span>A desk timer that</span></span>
              <span className={styles.line}><span>pays in coins</span></span>
            </h1>
            <p className={styles.lede}>
              Mayorly is a pixel tomato in the corner of your screen. Work grows tomatoes, every tomato pays a coin, and the couch is where you spend them. For Mac and Windows.
            </p>
            <Downloads os={os} />
          </div>
        </div>
        <div className={styles.heroRight}>
          <DeskFragment />
        </div>
      </section>

      <section className={styles.section} aria-labelledby="mayorly-features">
        <h2 id="mayorly-features" className={styles.h2}>Everything on one clock</h2>
        <div className={styles.cells}>
          {FEATURES.map((f, i) => (
            <article key={f.title} className={`${styles.cell} ${i % 2 === (i < 3 ? 1 : 0) ? styles.cellFlip : ""} ${styles.reveal}`} style={{ "--i": i } as CSSProperties}>
              <div className={styles.cellText}>
                <h3 className={styles.h3}>{f.title}</h3>
                <p>{f.lines}</p>
              </div>
              <div className={styles.cellFrag}>
                {f.img ? <img src={`${ART}/${f.img}.jpg`} alt={f.alt} loading="lazy" width={1600} height={950} style={{ translate: f.pos }} /> : f.fragment}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className={styles.boardSection} aria-labelledby="mayorly-board">
        <h2 id="mayorly-board" className={styles.h2}>Your flow, as it stands</h2>
        <Board />
      </section>

      <section className={styles.section} aria-labelledby="mayorly-extension">
        <div className={styles.column}>
          <h2 id="mayorly-extension" className={styles.h2}>The Chrome extension</h2>
          <p className={styles.run}>
            <b>First, download it.</b> It is one small folder, the same on a Mac and on Windows, and it does nothing until Mayorly is running on the same computer.
          </p>
          <div className={`${styles.evidence} ${styles.reveal}`}>
            <a className={`${styles.btn} ${styles.btnPrimary}`} href={`${DL}/extension`}>Download the extension</a>
            <span className={styles.small}>mayorly-chrome-extension.zip, from the latest release. Unzip it anywhere you will keep it.</span>
          </div>
          <p className={styles.run}>
            <b>Then, load it in Chrome.</b> Open <code>chrome://extensions</code>, turn on Developer mode at the top right, choose Load unpacked, and pick the <code>mayorly-chrome-extension</code> folder.
          </p>
          <div className={`${styles.evidence} ${styles.chrome} ${styles.reveal}`} data-ui>
            <div className={styles.chromeTop}>
              <span>Extensions</span>
              <span className={styles.chromeDev}>Developer mode <span className={styles.toggle} aria-hidden /></span>
            </div>
            <div className={styles.chromeBar}>
              <span className={styles.chromeBtn}>Load unpacked</span>
              <span className={styles.chromeBtnGhost}>Pack extension</span>
              <span className={styles.chromeBtnGhost}>Update</span>
            </div>
            <div className={styles.chromeCard}>
              <Sprite name="icon.tomato" w={16} h={16} scale={2} alt="" />
              <div>
                <b>Mayorly 1.13.0</b>
                <span>Lets the Mayorly desk timer switch your task while an AI chat answers, or when a stream you watch shows a death or an ad break.</span>
              </div>
            </div>
          </div>
          <p className={styles.run}>
            <b>From then on, it pairs by itself.</b> Each time Chrome starts it, it asks the Mayorly app on this computer for its key. Only an extension can ask; a web page cannot. If you already run Mayorly, it has written the same folder to <code>~/.mayorly/chrome-extension</code>, and you may load that one instead.
          </p>
          <p className={styles.run}>
            <b>To turn it to use,</b> open Settings in Mayorly, then Auto switch: an AI prompt switches your task, and a stream rule watches the stream you name for a death or an ad break.
          </p>
          <p id="mayorly-extension-sites" className={styles.run}>
            <b>Where it works.</b> AI chats: ChatGPT, Claude and Gemini. Streams: Twitch, YouTube, Kick, Bilibili, Huya and Douyu, and Twitch and YouTube players embedded on other sites. It reads a streamer&apos;s death in League of Legends and GTA 6, and an ad break on Twitch and YouTube.
          </p>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="mayorly-faq">
        <h2 id="mayorly-faq" className={styles.srOnly}>Questions</h2>
        <Faq />
      </section>

      <section className={styles.cta} aria-labelledby="mayorly-cta">
        <div className={styles.ctaSide} style={{ backgroundImage: `url(${ART}/tile.wall.plaster.png)` }} aria-hidden />
        <div className={styles.ctaMain}>
          <h2 id="mayorly-cta" className={styles.ctaHead}>Put the tomato on your screen</h2>
          <p>It sits in a corner, takes nothing from the apps beneath it, and starts the moment you do.</p>
          <Downloads os={os} big />
        </div>
        <div className={`${styles.ctaSide} ${styles.ctaFlat}`} aria-hidden>
          <Sprite name="pet.tomato.couch" w={24} h={24} scale={4} alt="" />
        </div>
      </section>

      <footer className={styles.foot}>
        <span>Mayorly, a life OS</span>
        <span className={styles.footLinks}>
          <a href={REPO}>GitHub</a>
          <a href={TESTFLIGHT}>iPhone</a>
          <a href="/art-desk">Art desk</a>
        </span>
        <span className={styles.footRight}>
          2026 · <a href={PRIVACY}>Privacy</a>
        </span>
      </footer>
    </div>
  );
}
