"use client";

import { TeachVisualView } from "./teach-visual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useReducedMotion } from "framer-motion";
import { useScrollLock } from "@/lib/use-scroll-lock";
import {
  gradeBlank,
  gradeChoice,
  gradeOrder,
  isGraded,
  isMultiChoice,
  type CourseLesson,
  type CourseStep,
  type LessonCardSnapshot,
  type LessonRun,
  type ReciteVerdict,
} from "@/lib/course-lessons";
import { humanizeError } from "@/lib/humanize-error";
import {
  BlankExercise,
  ChoiceExercise,
  MatchExercise,
  OrderExercise,
  ReciteExercise,
  isTyping,
  pressedKey,
  type ExerciseStatus,
  type MatchValue,
} from "./exercises";
import { CodeBlock, LessonText } from "./lesson-text";
import { Kbd, ShortcutSheet } from "./shortcut-sheet";

/**
 * SHAN-652. One lesson, one card at a time, Duolingo-shaped: answer, Check,
 * read the feedback, Continue. A missed step goes back to the end of the
 * lesson every time it is missed, so the lesson only finishes once every step
 * has been answered right (SHAN-709; it used to come back once and then let a
 * second miss go). The score is the share of exercises answered right on the
 * first try, so the retries teach without inflating the number.
 *
 * SHAN-659: the whole run works from the keyboard (answer keys live in
 * exercises.tsx; Enter, Escape and ? here), and the place is handed to
 * `onProgress` after every card, so leaving costs nothing and Escape quits at
 * once. A `resume` run picks up on the card it stopped at.
 *
 * SHAN-660: Back (button or Left arrow) shows the cards already done, each as
 * it was left: the answer given and the feedback seen, locked, because the
 * score is first-try accuracy and a second go would only inflate it. The live
 * card is never touched while looking back, so Next (Right arrow or Enter)
 * returns to it exactly as it was, half-picked answers included.
 *
 * SHAN-721: a recite card is graded for meaning by the server through
 * `gradeRecite`. Without one (signed out, or the editor's preview) the card
 * shows the answer and the learner says whether they had it: practice only,
 * since nothing signed out counts toward a certificate.
 */

export type SaveState = "saving" | "saved" | "local" | "preview" | "failed";

interface Props {
  lesson: CourseLesson;
  unitTitle: string;
  position: { index: number; total: number };
  next: { title: string } | null;
  onExit: () => void;
  onNext: () => void;
  /** Called once when the last card is done; resolves to where it was saved. */
  onFinish: (score: number) => Promise<SaveState>;
  /** A run left halfway, to pick up instead of starting at card one. */
  resume?: LessonRun | null;
  /** The place after each card, to be offered back as `resume`. */
  onProgress?: (run: LessonRun) => void;
  /** Throw the saved place away and start the lesson from card one. */
  onRestart?: () => void;
  /** SHAN-721: grade a recital on the server; absent = the learner grades it. */
  gradeRecite?: (stepIndex: number, answer: string, attempt: number) => Promise<ReciteVerdict>;
}

const EMPTY_MATCH: MatchValue = { matched: [], mistakes: 0 };
/** Stands in for a card left behind with no snapshot, so Back can still show it. */
const EMPTY_SNAPSHOT: LessonCardSnapshot = {
  status: "idle",
  choice: [],
  blank: [],
  blankResults: null,
  order: [],
  match: EMPTY_MATCH,
  streak: 0,
};
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const ease = [0.16, 1, 0.3, 1] as const;

export function kicker(step: CourseStep): string {
  switch (step.type) {
    case "teach":
      return "Read this";
    case "choice":
      return isMultiChoice(step) ? "Choose every right answer" : "Choose the answer";
    case "blank":
      return step.bank ? "Complete the sentence" : "Type the missing words";
    case "order":
      return "Put these in order";
    case "match":
      return "Match the pairs";
    case "recite":
      return "Recite from memory";
  }
}

export function heading(step: CourseStep): string | null {
  switch (step.type) {
    case "teach":
      return step.title ?? null;
    case "choice":
    case "order":
    case "recite":
      return step.prompt;
    case "blank":
    case "match":
      return step.prompt ?? null;
  }
}

function filledSentence(text: string): string {
  return text.replace(/\[\[([^\[\]]+)\]\]/g, (_, a: string) => a.split("|")[0].trim());
}

const ORDINAL_TRIES = ["First", "Second", "Third", "Fourth", "Fifth"];

function tryLabel(attempt: number): string {
  return attempt <= ORDINAL_TRIES.length ? `${ORDINAL_TRIES[attempt - 1]} try` : `Try ${attempt}`;
}

function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function LessonPlayer({
  lesson,
  unitTitle,
  position,
  next,
  onExit,
  onNext,
  onFinish,
  resume,
  onProgress,
  onRestart,
  gradeRecite,
}: Props) {
  useScrollLock(true);
  const reduce = useReducedMotion() ?? false;
  const steps = lesson.steps;
  const graded = useMemo(() => steps.filter(isGraded).length, [steps]);

  const [queue, setQueue] = useState<number[]>(() => resume?.queue ?? steps.map((_, i) => i));
  const [pos, setPos] = useState(resume?.pos ?? 0);
  const [status, setStatus] = useState<ExerciseStatus>("idle");
  const [choice, setChoice] = useState<number[]>([]);
  const [blank, setBlank] = useState<string[]>([]);
  const [blankResults, setBlankResults] = useState<boolean[] | null>(null);
  const [order, setOrder] = useState<string[]>([]);
  const [match, setMatch] = useState<MatchValue>(EMPTY_MATCH);
  const [recite, setRecite] = useState("");
  const [verdict, setVerdict] = useState<ReciteVerdict | null>(null);
  const [grading, setGrading] = useState(false);
  const [gradeError, setGradeError] = useState<string | null>(null);
  // No grader: the answer is shown and the learner says whether they had it.
  const [selfCheck, setSelfCheck] = useState(false);
  const [firstTry, setFirstTry] = useState<Record<number, boolean>>(() => resume?.firstTry ?? {});
  const [requeued, setRequeued] = useState<Set<number>>(() => new Set(resume?.requeued ?? []));
  const [resolved, setResolved] = useState(resume?.resolved ?? 0);
  const [streak, setStreak] = useState(resume?.streak ?? 0);
  const [finished, setFinished] = useState<{ score: number; ms: number } | null>(null);
  const [save, setSave] = useState<SaveState>("saving");
  const [sheet, setSheet] = useState(false);
  const [history, setHistory] = useState<(LessonCardSnapshot | null)[]>(() => resume?.history ?? []);
  // The queue position being looked back at, or null for the live card.
  const [view, setView] = useState<number | null>(null);
  const [dir, setDir] = useState<1 | -1>(1);
  const resumedAt = useRef(resume ? resume.pos : null);
  const startedAt = useRef(Date.now() - (resume?.elapsedMs ?? 0));
  const promptRef = useRef<HTMLHeadingElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);
  const selfCheckRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Its own focus trap rather than FocusTrappedDiv, which focuses the first
  // button on open: here that is Close, and Enter would quit the lesson. Focus
  // starts on the card instead (StepCard) and returns where it was on close.
  // Read during the first render: by the time this component's effects run,
  // StepCard's (a child's, so earlier) has already moved focus to the card,
  // and focus would "return" to a heading that is about to unmount (SHAN-659).
  const [returnTo] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => returnTo?.focus?.({ preventScroll: true }), [returnTo]);

  const idx = queue[pos];
  const step = steps[idx];

  const ready = (() => {
    if (!step) return false;
    switch (step.type) {
      case "teach":
        return true;
      case "choice":
        return choice.length > 0;
      case "blank":
        return blank.length > 0 && blank.every((b) => b.trim().length > 0) && blank.length === (step.text.match(/\[\[[^\[\]]+\]\]/g)?.length ?? 0);
      case "order":
        return order.length === step.items.length;
      case "match":
        return match.matched.length === step.pairs.length;
      case "recite":
        return recite.trim().length > 0 && !grading && !selfCheck;
    }
  })();

  const finish = useCallback(
    (first: Record<number, boolean>) => {
      const right = Object.values(first).filter(Boolean).length;
      const score = graded === 0 ? 100 : Math.round((100 * right) / graded);
      setFinished({ score, ms: Date.now() - startedAt.current });
      setSave("saving");
      onFinish(score)
        .then(setSave)
        .catch(() => setSave("failed"));
    },
    [graded, onFinish],
  );

  const resolve = useCallback(
    (correct: boolean) => {
      setFirstTry((f) => (idx in f ? f : { ...f, [idx]: correct }));
      setStatus(correct ? "correct" : "wrong");
      setStreak((s) => (correct ? s + 1 : 0));
      if (correct) setResolved((r) => r + 1);
      else {
        // Every miss, not just the first: the step is only resolved by a right
        // answer, so the bar does not move and the lesson cannot finish without it.
        setRequeued((q) => (q.has(idx) ? q : new Set(q).add(idx)));
        setQueue((q) => [...q, idx]);
      }
    },
    [idx],
  );

  // Which try at this step the live card is, for the grader's hint ladder.
  const liveTry = queue.slice(0, pos).filter((i) => i === idx).length + 1;

  const check = useCallback(() => {
    if (!step || step.type === "teach" || status !== "idle" || !ready) return;
    if (step.type === "recite") {
      setGradeError(null);
      if (!gradeRecite) {
        setSelfCheck(true);
        return;
      }
      setGrading(true);
      gradeRecite(idx, recite.trim(), liveTry)
        .then((v) => {
          setVerdict(v);
          resolve(v.correct);
        })
        .catch((e) => setGradeError(humanizeError(e, "Could not grade that. Try again.")))
        .finally(() => setGrading(false));
      return;
    }
    let correct = false;
    if (step.type === "choice") correct = gradeChoice(step, choice);
    else if (step.type === "blank") {
      const r = gradeBlank(step, blank);
      setBlankResults(r);
      correct = r.every(Boolean);
    } else if (step.type === "order") correct = gradeOrder(step, order);
    else if (step.type === "match") correct = match.mistakes === 0;
    resolve(correct);
  }, [step, status, ready, choice, blank, order, match, idx, recite, gradeRecite, liveTry, resolve]);

  // The learner's own verdict on a recital they could not have graded.
  const selfGrade = useCallback(
    (correct: boolean) => {
      if (!selfCheck || status !== "idle") return;
      setSelfCheck(false);
      resolve(correct);
    },
    [selfCheck, status, resolve],
  );

  const advance = useCallback(() => {
    if (!step) return;
    if (step.type === "teach") setResolved((r) => r + 1);
    if (pos + 1 >= queue.length) {
      finish(firstTry);
      return;
    }
    const left: LessonCardSnapshot = { status, choice, blank, blankResults, order, match, streak, recite, verdict };
    setHistory((h) => {
      const next = h.slice(0, pos);
      next[pos] = left;
      return next;
    });
    setDir(1);
    setPos(pos + 1);
    setStatus("idle");
    setChoice([]);
    setBlank([]);
    setBlankResults(null);
    setOrder([]);
    setMatch(EMPTY_MATCH);
    setRecite("");
    setVerdict(null);
    setGradeError(null);
    setSelfCheck(false);
  }, [step, pos, queue.length, finish, firstTry, status, choice, blank, blankResults, order, match, streak, recite, verdict]);

  // Looking back. A card with no snapshot (a run resumed from before history
  // was kept) is still shown, locked and unanswered, so Back never dead-ends.
  const shown = view ?? pos;
  const canBack = !finished && shown > 0;
  const back = useCallback(() => {
    if (!canBack) return;
    setDir(-1);
    setView(shown - 1);
  }, [canBack, shown]);
  const forward = useCallback(() => {
    if (view === null) return;
    setDir(1);
    setView(view + 1 >= pos ? null : view + 1);
  }, [view, pos]);

  // Matching resolves itself: the last pair placed is the answer.
  useEffect(() => {
    if (step?.type === "match" && status === "idle" && match.matched.length === step.pairs.length) check();
  }, [step, status, match.matched.length, check]);

  // Hand the place up after every card. A checked card counts as done, so a
  // learner who leaves on the feedback comes back to the next card. Card one
  // untouched is not worth saving, and neither is the last card checked: the
  // next step there is the finish screen, which saves for real.
  const progressRef = useRef(onProgress);
  progressRef.current = onProgress;
  useEffect(() => {
    if (finished) return;
    const at = status === "idle" ? pos : pos + 1;
    if (at === 0 || at >= queue.length) return;
    // A checked card is saved as done, so its snapshot goes with it: Back
    // after a resume can still reach it.
    const kept = history.slice(0, pos);
    if (status !== "idle") kept[pos] = { status, choice, blank, blankResults, order, match, streak, recite, verdict };
    progressRef.current?.({
      queue,
      pos: at,
      firstTry,
      requeued: [...requeued],
      resolved,
      streak,
      elapsedMs: Date.now() - startedAt.current,
      history: kept,
    });
  }, [finished, status, pos, queue, firstTry, requeued, resolved, streak, history, choice, blank, blankResults, order, match, recite, verdict]);

  // Each new card starts at the top. Focus moves in StepCard's own mount
  // effect, which runs on the new card while the old one is still fading out
  // beside it, so focusing from here could hit the leaving card.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [pos, view]);

  // After Check, Continue takes focus so Enter or Space moves on.
  useEffect(() => {
    if (status !== "idle") continueRef.current?.focus({ preventScroll: true });
  }, [status]);

  useEffect(() => {
    if (selfCheck) selfCheckRef.current?.focus({ preventScroll: true });
  }, [selfCheck]);

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      const root = rootRef.current;
      // SHAN-653: the notes layer (Add note, Explain) is portaled to <body>,
      // outside this dialog. Keys typed in a note, and Enter or Escape while
      // an explanation is open, belong to it: Escape closes the card, not the
      // lesson, and Enter does not check an answer behind it.
      // SHAN-678: only targets beside the dialog are the notes layer's. An
      // ancestor counts as ours: clicking empty space in a lesson puts focus
      // on the layout's main landmark, which contains the dialog, and every
      // key died.
      const t = e.target;
      if (root && t instanceof Element && !root.contains(t) && !t.contains(root)) return;
      const key = pressedKey(e);
      if (key !== "Tab" && document.querySelector("[data-notes-popover]")) return;
      if (sheet && key !== "Tab") {
        // Not on a repeat: a held ? would flicker the sheet open and shut.
        if (key === "Escape" || (key === "?" && !e.repeat)) {
          e.preventDefault();
          setSheet(false);
        }
        return;
      }
      if (key === "?" && !e.repeat && !isTyping(e.target)) {
        e.preventDefault();
        setSheet(true);
        return;
      }
      if (key === "Tab" && root) {
        const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          (el) => el.offsetParent !== null,
        );
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (!root.contains(active)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
        return;
      }
      if (key === "Escape") {
        e.preventDefault();
        onExit();
        return;
      }
      // In an empty blank the arrows have no text to move through, so they
      // move between cards there too.
      const emptyField =
        (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && e.target.value === "";
      if (
        (key === "ArrowLeft" || key === "ArrowRight") &&
        !finished &&
        (!isTyping(e.target) || emptyField) &&
        !(e.altKey || e.metaKey || e.ctrlKey || e.shiftKey)
      ) {
        e.preventDefault();
        if (key === "ArrowLeft") back();
        else forward();
        return;
      }
      if (key !== "Enter" || finished) return;
      if (view !== null) {
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        forward();
        return;
      }
      // A focused button handles Enter itself; acting here too would double
      // it. Answer buttons are the exception: Enter checks, Space picks.
      if (e.target instanceof HTMLButtonElement) {
        if (!("answer" in e.target.dataset)) return;
        // Nothing picked yet: let Enter pick the focused answer.
        if (status === "idle" && !ready) return;
      }
      e.preventDefault();
      if (step?.type === "teach" || status !== "idle") advance();
      else check();
    },
    [sheet, finished, status, ready, onExit, step, advance, check, back, forward, view],
  );

  // On the window, not the dialog: between cards focus can briefly sit on
  // <body>, and a React onKeyDown on the dialog would miss Enter there.
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const progress = Math.min(1, resolved / steps.length);

  // The card on screen: the live one, or a snapshot when looking back.
  const snap = view !== null ? (history[view] ?? EMPTY_SNAPSHOT) : null;
  const unsaved = view !== null && !history[view];
  const cIdx = queue[shown];
  const cStep = steps[cIdx];
  // Which try this card is: 1 plus the times the step already came up earlier
  // in the queue. Each try gets its own shuffle, so a retry cannot be answered
  // from where the tiles sat last time. Tries 1 and 2 keep the seeds they had
  // before SHAN-709, so a saved run looks back on the same layouts.
  const cTry = queue.slice(0, shown).filter((i) => i === cIdx).length + 1;
  const cSeed = `${lesson.id}:${cIdx}:${cTry === 1 ? "a" : cTry === 2 ? "r" : `r${cTry}`}`;
  const c: LessonCardSnapshot = snap ?? { status, choice, blank, blankResults, order, match, streak, recite, verdict };
  const picked = cStep?.type === "choice" && c.choice.length === 1 ? cStep.choices[c.choice[0]] : null;
  const noop = () => {};

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${unitTitle}: ${lesson.title}`}
      className="fixed inset-0 z-[60] flex flex-col bg-black text-gray-100"
    >
      <header className="mx-auto flex h-16 w-full max-w-3xl shrink-0 items-center gap-4 px-4">
        <button
          type="button"
          onClick={onExit}
          aria-label={pos > 0 && !finished ? "Close lesson. Your place is saved" : "Close lesson"}
          aria-keyshortcuts="Escape"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-2xl leading-none text-gray-400 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <span aria-hidden="true">&times;</span>
        </button>
        <div
          role="progressbar"
          aria-label="Lesson progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round((finished ? 1 : progress) * 100)}
          className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]"
        >
          <div
            className="absolute inset-0 origin-left rounded-full bg-teal-400 transition-transform duration-500"
            style={{ transform: `scaleX(${finished ? 1 : progress})` }}
          />
        </div>
        {resumedAt.current !== null && onRestart && !finished && (
          <button
            type="button"
            onClick={onRestart}
            className="shrink-0 rounded-lg px-2 py-1.5 text-sm text-gray-400 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            Start over
          </button>
        )}
        <button
          type="button"
          onClick={() => setSheet(true)}
          aria-label="Keyboard shortcuts"
          aria-keyshortcuts="?"
          className="hidden h-8 w-8 shrink-0 place-items-center rounded-lg font-mono text-sm text-gray-400 transition-colors hover:bg-white/[0.06] hover:text-white [@media(pointer:fine)]:grid"
        >
          ?
        </button>
        <span
          aria-live="polite"
          className={`w-20 shrink-0 text-right text-sm tabular-nums transition-opacity duration-300 ${
            streak >= 2 && !finished ? "text-teal-300 opacity-100" : "opacity-0"
          }`}
        >
          {streak >= 2 && !finished ? `${streak} in a row` : ""}
        </span>
      </header>

      {finished ? (
        <FinishScreen
          lesson={lesson}
          score={finished.score}
          ms={finished.ms}
          graded={graded}
          firstTry={firstTry}
          save={save}
          position={position}
          next={next}
          onNext={onNext}
          onExit={onExit}
          onRetrySave={() => {
            setSave("saving");
            onFinish(finished.score)
              .then(setSave)
              .catch(() => setSave("failed"));
          }}
        />
      ) : (
        <>
          <div ref={mainRef} className="min-h-0 flex-1 overflow-y-auto">
            <div className="relative mx-auto w-full max-w-2xl px-4 pb-10 pt-6 md:pt-12">
              {/* SHAN-714: "popLayout", not "wait". With "wait" the next card
                  mounts only once the leaving card's exit animation reports
                  done, and when that report never came (Shane, 2026-11-18,
                  on Continue after a put-in-order card) the lesson moved on
                  while the screen stayed blank until a reload. Now the leaving
                  card is lifted out of the layout and fades while the next one
                  mounts at once, so no stalled exit can hold a card back. */}
              <AnimatePresence mode="popLayout" initial={false} custom={dir}>
                <motion.div
                  key={`${shown}-${cIdx}`}
                  custom={dir}
                  variants={{
                    enter: (d: number) => (reduce ? { opacity: 0 } : { opacity: 0, x: 28 * d }),
                    center: { opacity: 1, x: 0 },
                    // The leaving card stays in the DOM for its fade; it must
                    // not take a click meant for the card replacing it.
                    exit: (d: number) =>
                      reduce
                        ? { opacity: 0, pointerEvents: "none" as const }
                        : { opacity: 0, x: -28 * d, pointerEvents: "none" as const },
                  }}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: reduce ? 0.12 : 0.3, ease }}
                >
                  {cStep && (
                    <StepCard
                      step={cStep}
                      noteKey={`${lesson.id}.${cIdx}`}
                      promptRef={promptRef}
                      attempt={cTry}
                      review={snap !== null}
                      lessonTitle={lesson.title}
                    >
                      <motion.div
                        animate={c.status === "wrong" && !reduce && !snap ? { x: [0, -7, 7, -4, 4, 0] } : { x: 0 }}
                        transition={{ duration: 0.4 }}
                      >
                        {cStep.type === "choice" && (
                          <ChoiceExercise
                            step={cStep}
                            value={c.choice}
                            onChange={snap ? noop : setChoice}
                            status={c.status}
                          />
                        )}
                        {cStep.type === "blank" && (
                          <BlankExercise
                            step={cStep}
                            value={c.blank}
                            onChange={snap ? noop : setBlank}
                            status={c.status}
                            seed={cSeed}
                            results={c.blankResults}
                          />
                        )}
                        {cStep.type === "order" && (
                          <OrderExercise
                            step={cStep}
                            value={c.order}
                            onChange={snap ? noop : setOrder}
                            status={c.status}
                            seed={cSeed}
                          />
                        )}
                        {cStep.type === "match" && (
                          <MatchExercise
                            step={cStep}
                            value={c.match}
                            onChange={snap ? noop : setMatch}
                            status={c.status}
                            seed={cSeed}
                          />
                        )}
                        {cStep.type === "recite" && (
                          <ReciteExercise
                            step={cStep}
                            value={c.recite ?? ""}
                            onChange={snap ? noop : setRecite}
                            locked={!!snap || c.status !== "idle" || grading || selfCheck}
                          />
                        )}
                      </motion.div>
                    </StepCard>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>

          <footer
            className={`shrink-0 border-t transition-colors duration-300 ${
              c.status === "correct"
                ? "border-teal-400/25 bg-teal-950/70"
                : c.status === "wrong"
                  ? "border-rose-400/25 bg-rose-950/60"
                  : "border-white/10 bg-black"
            }`}
          >
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-5 md:min-h-28 md:flex-row md:items-center md:justify-between">
              <div aria-live="polite" className="min-w-0 flex-1">
                {c.status !== "idle" && cStep && cStep.type !== "teach" && (
                  <Feedback
                    step={cStep}
                    noteKey={`${lesson.id}.${cIdx}`}
                    correct={c.status === "correct"}
                    streak={c.streak}
                    picked={picked?.why ? { index: c.choice[0], why: picked.why } : null}
                    comesBack={c.status === "wrong" && queue.lastIndexOf(cIdx) > shown}
                    misses={cStep.type === "match" ? c.match.mistakes : 0}
                    verdict={c.verdict ?? null}
                  />
                )}
                {snap && c.status === "idle" && <ReviewHint unsaved={unsaved && cStep?.type !== "teach"} />}
                {!snap && selfCheck && step?.type === "recite" && (
                  <div className="text-sm text-gray-200">
                    <p className="text-lg font-semibold text-white">Did you have it?</p>
                    <p className="mt-1 max-w-[68ch]">
                      <span className="text-gray-400">Answer: </span>
                      {step.answer}
                    </p>
                    <p className="mt-1.5 text-xs text-gray-400">Sign in and recitals are graded for you.</p>
                  </div>
                )}
                {!snap && gradeError && (
                  <p role="alert" className="text-sm text-rose-300">
                    {gradeError}
                  </p>
                )}
                {!snap && status === "idle" && !selfCheck && !gradeError && step && (
                  <KeyHint step={step} resumedHere={resumedAt.current === pos} canBack={canBack} />
                )}
              </div>
              <div className="flex shrink-0 gap-3">
                {canBack && (
                  <button
                    type="button"
                    onClick={back}
                    aria-label="Back to the previous card"
                    aria-keyshortcuts="ArrowLeft"
                    className="min-h-12 shrink-0 rounded-xl bg-white/[0.07] px-5 text-[15px] text-gray-200 transition-[transform,background-color] hover:bg-white/[0.13] active:translate-y-px"
                  >
                    <span aria-hidden="true">&larr; </span>Back
                  </button>
                )}
                {snap ? (
                  <button
                    type="button"
                    onClick={forward}
                    aria-keyshortcuts="ArrowRight Enter"
                    className="min-h-12 flex-1 rounded-xl bg-white px-8 text-[15px] font-semibold text-black transition-[transform,background-color] hover:bg-gray-200 active:translate-y-px md:min-w-40 md:flex-none"
                  >
                    {view !== null && view + 1 >= pos ? "Back to my card" : "Next"}
                    <span aria-hidden="true"> &rarr;</span>
                  </button>
                ) : selfCheck ? (
                  <>
                    <button
                      ref={selfCheckRef}
                      type="button"
                      onClick={() => selfGrade(false)}
                      className="min-h-12 flex-1 rounded-xl bg-white/[0.07] px-6 text-[15px] text-gray-100 transition-[transform,background-color] hover:bg-white/[0.13] active:translate-y-px md:flex-none"
                    >
                      Not yet
                    </button>
                    <button
                      type="button"
                      onClick={() => selfGrade(true)}
                      className="min-h-12 flex-1 rounded-xl bg-white px-6 text-[15px] font-semibold text-black transition-[transform,background-color] hover:bg-gray-200 active:translate-y-px md:flex-none"
                    >
                      I had it
                    </button>
                  </>
                ) : step?.type === "teach" || status !== "idle" ? (
                  <button
                    ref={continueRef}
                    type="button"
                    onClick={advance}
                    aria-keyshortcuts="Enter"
                    className={`min-h-12 flex-1 rounded-xl px-8 text-[15px] font-semibold transition-[transform,background-color] active:translate-y-px md:min-w-40 md:flex-none ${
                      status === "wrong"
                        ? "bg-rose-300 text-rose-950 hover:bg-rose-200"
                        : "bg-teal-300 text-teal-950 hover:bg-teal-200"
                    }`}
                  >
                    {pos + 1 >= queue.length ? "Finish" : "Continue"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={check}
                    aria-keyshortcuts="Enter"
                    disabled={!ready || step?.type === "match"}
                    className="min-h-12 flex-1 rounded-xl bg-white px-8 text-[15px] font-semibold text-black transition-[transform,background-color,opacity] hover:bg-gray-200 active:translate-y-px disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-gray-400 md:min-w-40 md:flex-none"
                  >
                    {step?.type === "match" ? "Match every pair" : grading ? "Grading..." : "Check"}
                  </button>
                )}
              </div>
            </div>
          </footer>
        </>
      )}

      {sheet && <ShortcutSheet scope="lesson" onClose={() => setSheet(false)} />}
    </div>
  );
}

/**
 * Footer line on a card that has no feedback to show again: a teach card, or
 * an exercise answered before this run started keeping answers.
 */
function ReviewHint({ unsaved = false }: { unsaved?: boolean }) {
  return (
    <p className="text-sm leading-7 text-gray-400">
      {unsaved ? "Your answer to this one wasn't saved." : "You read this one already."}
      <span className="hidden [@media(pointer:fine)]:inline">
        {" "}
        <Kbd>&larr;</Kbd> <Kbd>&rarr;</Kbd> move between cards
      </span>
    </p>
  );
}

/** What the keys do on this card, for screens with a keyboard and pointer. */
function KeyHint({ step, resumedHere, canBack }: { step: CourseStep; resumedHere: boolean; canBack: boolean }) {
  let hint: React.ReactNode;
  switch (step.type) {
    case "teach":
      hint = (
        <>
          <Kbd>Enter</Kbd> to continue
        </>
      );
      break;
    case "choice":
      hint = (
        <>
          <Kbd>1</Kbd>-<Kbd>{String(Math.min(step.choices.length, 9))}</Kbd> to pick, <Kbd>Enter</Kbd> to check
        </>
      );
      break;
    case "blank":
      hint = step.bank ? (
        <>
          A tile&apos;s key places it, <Kbd>Backspace</Kbd> takes one back, <Kbd>Enter</Kbd> to check
        </>
      ) : (
        <>
          Type, <Kbd>Tab</Kbd> to the next blank, <Kbd>Enter</Kbd> to check
        </>
      );
      break;
    case "order":
      hint = (
        <>
          Press the keys in order, drag or <Kbd>Alt</Kbd>+<Kbd>&uarr;</Kbd><Kbd>&darr;</Kbd> to reorder, <Kbd>Enter</Kbd> to check
        </>
      );
      break;
    case "match":
      hint = <>Press a key on each side to pair them</>;
      break;
    case "recite":
      hint = (
        <>
          Type it in your own words, <Kbd>Enter</Kbd> to check, <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> for a new line
        </>
      );
      break;
  }
  return (
    <p className="hidden text-sm leading-7 text-gray-400 [@media(pointer:fine)]:block">
      {resumedHere ? <span className="text-gray-300">Picked up where you left off. </span> : null}
      {hint}.{" "}
      {canBack ? (
        <>
          <Kbd>&larr;</Kbd> goes back.{" "}
        </>
      ) : null}
      <Kbd>?</Kbd> for every key
    </p>
  );
}

/**
 * SHAN-653: the words a learner can select for Add note and Explain. Each
 * piece is named `<lesson id>.<step index>.<part>` (b body, h heading, x
 * explanation, y<n> the why of choice n), so a note finds its text again on
 * the next visit and on the second try of the same card. Answers and tiles are
 * buttons and are left out.
 */
function StepCard({
  step,
  noteKey,
  promptRef,
  attempt,
  review = false,
  lessonTitle,
  children,
}: {
  step: CourseStep;
  noteKey: string;
  promptRef: React.RefObject<HTMLHeadingElement | null>;
  /** 1 on a step's first showing, then 2, 3, ... each time a miss brings it back. */
  attempt: number;
  /** An earlier card shown again by Back: locked, labelled as such. */
  review?: boolean;
  lessonTitle: string;
  children: React.ReactNode;
}) {
  const h = heading(step);
  const isRetry = attempt > 1;
  // A screen reader announces each card as it arrives. A typed blank keeps
  // focus in its first input instead, so the learner can just type.
  // A recital types straight away too (ReciteExercise focuses itself).
  const typesFirst = (step.type === "blank" && !step.bank && !step.tiles) || step.type === "recite";
  useEffect(() => {
    if (review || !typesFirst) promptRef.current?.focus({ preventScroll: true });
    // Mount only: StepCard is keyed per card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <article data-note-heading={h ?? undefined}>
      {/* The kicker says what to do; when there is no prompt it becomes the
          heading instead, so it is never printed twice. */}
      {(h || isRetry || review) && (
        <p className="text-sm text-gray-400">
          {review ? <span className="text-gray-200">Looking back. </span> : null}
          {isRetry ? <span className="text-amber-200/90">{tryLabel(attempt)}. </span> : null}
          {h ? kicker(step) : null}
        </p>
      )}
      <h2
        ref={promptRef}
        tabIndex={-1}
        className="mt-2 text-balance text-2xl font-semibold leading-tight tracking-tight text-white outline-none md:text-[28px]"
      >
        {h ? (
          <LessonText inline noteTarget={`${noteKey}.h`}>
            {h}
          </LessonText>
        ) : step.type === "teach" ? (
          lessonTitle
        ) : (
          kicker(step)
        )}
      </h2>
      {step.type === "teach" ? (
        <div className="mt-6 space-y-6">
          {/* An emoji leads the card; a diagram or image follows the words it illustrates. */}
          {step.visual?.kind === "emoji" && <TeachVisualView visual={step.visual} />}
          <LessonText noteTarget={`${noteKey}.b`} className="max-w-[62ch] text-[17px] leading-relaxed text-gray-300">
            {step.body}
          </LessonText>
          {step.visual && step.visual.kind !== "emoji" && <TeachVisualView visual={step.visual} />}
          {step.code && <CodeBlock code={step.code} language={step.language} />}
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {step.code && <CodeBlock code={step.code} language={step.language} />}
          {children}
        </div>
      )}
    </article>
  );
}

function Feedback({
  step,
  noteKey,
  correct,
  streak,
  picked,
  comesBack,
  misses,
  verdict,
}: {
  step: Exclude<CourseStep, { type: "teach" }>;
  noteKey: string;
  correct: boolean;
  streak: number;
  picked: { index: number; why: string } | null;
  comesBack: boolean;
  misses: number;
  /** A graded recital's one-line feedback; null when the learner graded it. */
  verdict: ReciteVerdict | null;
}) {
  let answer: React.ReactNode = null;
  if (!correct) {
    if (step.type === "choice") answer = step.choices.filter((c) => c.correct).map((c) => c.text).join(", ");
    else if (step.type === "blank") answer = filledSentence(step.text);
    else if (step.type === "order")
      answer = (
        <ol className="mt-1 list-decimal space-y-0.5 pl-5">
          {step.items.map((it) => (
            <li key={it}>{it}</li>
          ))}
        </ol>
      );
    else if (step.type === "match") answer = `All pairs placed, with ${misses} miss${misses === 1 ? "" : "es"} on the way.`;
    else if (step.type === "recite") answer = step.answer ?? null;
  }
  const why = [
    picked && { target: `${noteKey}.y${picked.index}`, text: picked.why },
    step.explanation && { target: `${noteKey}.x`, text: step.explanation },
  ].filter(Boolean) as { target: string; text: string }[];
  return (
    <div className={correct ? "text-teal-50" : "text-rose-50"} data-note-heading={heading(step) ?? undefined}>
      <p className={`text-lg font-semibold ${correct ? "text-teal-200" : "text-rose-200"}`}>
        {correct ? (streak >= 3 ? `Correct. ${streak} in a row.` : "Correct") : "Not quite"}
      </p>
      {verdict && <p className="mt-0.5 text-sm text-white/80">{verdict.feedback}</p>}
      {answer && (
        <div className="mt-1 text-sm">
          <span className="text-rose-200/80">{step.type === "match" ? "" : "Answer: "}</span>
          {answer}
        </div>
      )}
      {why.length > 0 && (
        <div className="mt-1.5 max-w-[68ch] space-y-1 text-sm text-white/80">
          {why.map((w) => (
            <LessonText key={w.target} noteTarget={w.target}>
              {w.text}
            </LessonText>
          ))}
        </div>
      )}
      {comesBack && (
        <p className="mt-1.5 text-xs text-rose-200/70">This one comes back at the end until you get it right.</p>
      )}
    </div>
  );
}

function FinishScreen({
  lesson,
  score,
  ms,
  graded,
  firstTry,
  save,
  position,
  next,
  onNext,
  onExit,
  onRetrySave,
}: {
  lesson: CourseLesson;
  score: number;
  ms: number;
  graded: number;
  firstTry: Record<number, boolean>;
  save: SaveState;
  position: { index: number; total: number };
  next: { title: string } | null;
  onNext: () => void;
  onExit: () => void;
  onRetrySave: () => void;
}) {
  const reduce = useReducedMotion() ?? false;
  const numberRef = useRef<HTMLSpanElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  // A short count-up is the one celebration here. It writes the DOM directly
  // so it never re-renders React, and reduced motion gets the number at once.
  useEffect(() => {
    primaryRef.current?.focus({ preventScroll: true });
    if (reduce || !numberRef.current) return;
    const el = numberRef.current;
    const controls = animate(0, score, {
      duration: 0.9,
      ease,
      onUpdate: (v) => {
        el.textContent = String(Math.round(v));
      },
    });
    return () => controls.stop();
  }, [score, reduce]);

  const right = Object.values(firstTry).filter(Boolean).length;
  const missed = lesson.steps
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => isGraded(s) && firstTry[i] === false)
    .slice(0, 5);

  const saveLine: Record<SaveState, string> = {
    saving: "Saving your progress...",
    saved: "Saved to your progress.",
    local: "Saved on this device. Sign in to keep progress everywhere.",
    preview: "Preview run. Nothing was saved.",
    failed: "Could not save your progress.",
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-xl px-4 pb-16 pt-10 md:pt-20">
        <p className="text-sm text-gray-400">
          Lesson {position.index + 1} of {position.total} complete
        </p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white">{lesson.title}</h2>

        <p className="mt-10 flex items-baseline gap-3">
          <span className="text-7xl font-semibold tabular-nums tracking-tighter text-teal-300 md:text-8xl">
            <span ref={numberRef}>{reduce ? score : 0}</span>%
          </span>
          <span className="text-sm text-gray-400">right on the first try</span>
        </p>

        <dl className="mt-8 grid grid-cols-3 divide-x divide-white/10 border-y border-white/10 py-4 text-center">
          <div>
            <dt className="text-xs text-gray-400">Exercises</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-white">{graded}</dd>
          </div>
          <div>
            <dt className="text-xs text-gray-400">First try</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-white">{right}</dd>
          </div>
          <div>
            <dt className="text-xs text-gray-400">Time</dt>
            <dd className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">{clock(ms)}</dd>
          </div>
        </dl>

        {missed.length > 0 && (
          <section className="mt-10">
            <h3 className="text-sm font-semibold text-white">Worth another look</h3>
            <ul className="mt-3 space-y-3">
              {missed.map(({ s, i }) => (
                <li key={i} className="rounded-xl bg-white/[0.03] px-4 py-3 text-sm">
                  <p className="text-gray-200">{heading(s) ?? kicker(s)}</p>
                  <p className="mt-1 text-gray-400">
                    {s.type === "choice" && s.choices.filter((c) => c.correct).map((c) => c.text).join(", ")}
                    {s.type === "blank" && filledSentence(s.text)}
                    {s.type === "order" && s.items.join(", then ")}
                    {s.type === "match" && s.pairs.map((p) => `${p[0]}: ${p[1]}`).join("; ")}
                    {s.type === "recite" && s.answer}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className={`mt-8 text-sm ${save === "failed" ? "text-rose-300" : "text-gray-400"}`} aria-live="polite">
          {saveLine[save]}{" "}
          {save === "failed" && (
            <button type="button" onClick={onRetrySave} className="underline underline-offset-2 hover:text-rose-200">
              Try again
            </button>
          )}
        </p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          {next ? (
            <button
              ref={primaryRef}
              type="button"
              onClick={onNext}
              className="min-h-12 rounded-xl bg-teal-300 px-6 text-[15px] font-semibold text-teal-950 transition-[transform,background-color] hover:bg-teal-200 active:translate-y-px"
            >
              Next lesson
            </button>
          ) : null}
          <button
            ref={next ? undefined : primaryRef}
            type="button"
            onClick={onExit}
            className={
              next
                ? "min-h-12 rounded-xl bg-white/[0.08] px-6 text-[15px] text-gray-200 transition-colors hover:bg-white/[0.14]"
                : "min-h-12 rounded-xl bg-teal-300 px-6 text-[15px] font-semibold text-teal-950 transition-[transform,background-color] hover:bg-teal-200 active:translate-y-px"
            }
          >
            Back to course
          </button>
        </div>
        {next && <p className="mt-3 text-sm text-gray-400">Up next: {next.title}</p>}
      </div>
    </div>
  );
}
