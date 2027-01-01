"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "@/components/transition-link";
import { useTransitionRouter as useRouter } from "@/lib/view-transition";
import { useAuth } from "@/lib/auth-context";
import {
  courseByline,
  clearCourseRating,
  coursePath,
  deleteCourse,
  getCourse,
  getCourseContent,
  rateCourse,
  reclassifyCourse,
  removeCourseCover,
  uploadCourseCover,
  type Course,
} from "@/lib/api/courses";
import { courseLaunchUrl } from "@/lib/course-launch-url";
import { revalidateCourse } from "@/lib/courses-revalidate";
import { humanizeActionError, humanizeError } from "@/lib/humanize-error";
import { LoadError } from "@/components/load-error";
import { categoryStyle, DIFFICULTY_STYLES } from "./category-styles";
import { GeneratedCover } from "./generated-cover";
import { StarRating } from "./star-rating";
import { EditCourseDialog } from "./edit-course-dialog";
import { CourseCommentsThread } from "./comments-thread";
import { CertificateBadge, PrivateBadge } from "./course-card";
import { FocusTrappedDiv } from "@/components/focus-trapped-div";
import { useEscapeKey } from "@/lib/use-escape-key";
import { useHydrated } from "@/lib/use-hydrated";
import { useScrollLock } from "@/lib/use-scroll-lock";
import type { CourseContent } from "@/lib/course-lessons";
import { CourseLessons } from "./lessons/course-lessons";
import { LessonEditor } from "./lessons/lesson-editor";
import { NotedMarkdown, ReaderNotesScope } from "@/components/notes/reader-notes-scope";

export function CourseInteractive({
  initialCourse,
  initialContent,
}: {
  initialCourse: Course;
  /**
   * SHAN-652. The lesson document when the server already fetched it (the
   * public, ISR page); undefined means fetch it here (the private page).
   */
  initialContent?: CourseContent | null;
}) {
  const { user: authUser } = useAuth();
  const hydrated = useHydrated();
  // SHAN-504: the page is server-rendered signed out, so every auth-dependent
  // node below has to be absent from this component's own hydration render.
  // `canRate` alone swaps each star from a <span> to a <button>, and the auth
  // context can resolve between the provider committing and this subtree
  // hydrating, which client-rendered the whole subtree (React #418). See
  // lib/use-hydrated.ts.
  const user = hydrated ? authUser : null;
  const router = useRouter();
  const [course, setCourse] = useState(initialCourse);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [showEdit, setShowEdit] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [adminBusy, setAdminBusy] = useState<string | null>(null);
  const [content, setContent] = useState<CourseContent | null | undefined>(initialContent);
  const [contentError, setContentError] = useState<string | null>(null);
  // SHAN-680: Retry bumps this so the load runs again without a page reload.
  const [contentAttempt, setContentAttempt] = useState(0);
  const [showEditor, setShowEditor] = useState(false);
  useScrollLock(showDelete);
  useEscapeKey(() => setShowDelete(false), showDelete && adminBusy !== "delete");

  const isOwner = !!user && user.id === course.ownerId;
  const hasLessons = course.lessonCount > 0;

  // The private page has no server render, so its lessons load here.
  useEffect(() => {
    if (!hasLessons || content !== undefined) return;
    let cancelled = false;
    getCourseContent(course.id)
      .then((c) => {
        if (!cancelled) setContent(c?.content ?? null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setContentError(humanizeError(e, "The lessons did not load."));
      });
    return () => {
      cancelled = true;
    };
  }, [hasLessons, content, course.id, contentAttempt]);

  // SHAN-721: learners are sent an exam without its answers, and the server
  // render is signed out, so the author's copy of any exam is stripped too.
  // The editor needs the real document, so the author fetches it again with
  // their token, and the editor waits for it.
  const hasExam = !!content?.units.some((u) => u.lessons.some((l) => l.exam));
  const [authorCopyFor, setAuthorCopyFor] = useState<string | null>(null);
  const needsAuthorCopy = isOwner && hasExam && authorCopyFor !== course.id;
  useEffect(() => {
    if (!needsAuthorCopy) return;
    let cancelled = false;
    getCourseContent(course.id)
      .then((c) => {
        if (cancelled) return;
        if (c) setContent(c.content);
        setAuthorCopyFor(course.id);
      })
      .catch((e: unknown) => {
        if (!cancelled) flash(humanizeError(e, "Could not load your exam answers to edit. Reload to try again."));
      });
    return () => {
      cancelled = true;
    };
  }, [needsAuthorCopy, course.id]);

  // A new lessons course lands here with ?edit=lessons, straight in the editor.
  useEffect(() => {
    if (!isOwner) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("edit") !== "lessons") return;
    url.searchParams.delete("edit");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    setShowEditor(true);
  }, [isOwner]);
  const style = categoryStyle(course.category);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const refresh = async () => {
    try {
      setCourse(await getCourse(course.slug));
    } catch {
      /* keep current state */
    }
  };

  // SHAN-504: this page is ISR now, so a mutation has to drop the cached
  // render or the next visitor (and any router.refresh() below) keeps seeing
  // the pre-edit HTML for up to the revalidate window. Fire-and-forget: the
  // write already committed and `course` above is already correct locally, so
  // a revalidation failure must not surface to the author as a failed edit.
  const bustServerCache = () => revalidateCourse(course.slug).catch(() => {});

  // SHAN-723: the certification review lands while the editor is open. Stable,
  // because the review panel refetches whenever it changes.
  const slug = course.slug;
  const onCertifiedChange = useCallback(
    (certified: boolean) => {
      setCourse((c) => ({ ...c, certified }));
      revalidateCourse(slug).catch(() => {});
    },
    [slug],
  );

  const handleRate = async (stars: number) => {
    if (!user || ratingBusy) return;
    const prev = course;
    setRatingBusy(true);
    setCourse({ ...course, myStars: stars });
    try {
      const rating = await rateCourse(course.id, stars);
      setCourse((c) => ({
        ...c,
        myStars: rating.mine,
        rating: { average: rating.average, count: rating.count },
      }));
      bustServerCache();
    } catch (e: unknown) {
      setCourse(prev);
      flash(humanizeActionError(e, "Rating failed"));
    } finally {
      setRatingBusy(false);
    }
  };

  const handleClearRating = async () => {
    if (!user || ratingBusy) return;
    const prev = course;
    setRatingBusy(true);
    setCourse({ ...course, myStars: null });
    try {
      const rating = await clearCourseRating(course.id);
      setCourse((c) => ({
        ...c,
        myStars: null,
        rating: { average: rating.average, count: rating.count },
      }));
      bustServerCache();
    } catch (e: unknown) {
      setCourse(prev);
      flash(humanizeActionError(e, "Rating failed"));
    } finally {
      setRatingBusy(false);
    }
  };

  const handleCoverPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      flash("Cover too large (max 5MB)");
      return;
    }
    setAdminBusy("cover");
    try {
      await uploadCourseCover(course.id, file);
      await refresh();
      await bustServerCache();
      router.refresh();
    } catch (err: unknown) {
      flash(humanizeActionError(err, "Upload failed"));
    } finally {
      setAdminBusy(null);
    }
  };

  const handleRemoveCover = async () => {
    setAdminBusy("cover");
    try {
      await removeCourseCover(course.id);
      await refresh();
      await bustServerCache();
      router.refresh();
    } catch (err: unknown) {
      flash(humanizeActionError(err, "Failed to remove cover"));
    } finally {
      setAdminBusy(null);
    }
  };

  const handleReclassify = async () => {
    setAdminBusy("reclassify");
    try {
      setCourse(await reclassifyCourse(course.id));
      bustServerCache();
      flash("Reclassified.");
    } catch (err: unknown) {
      flash(humanizeActionError(err, "Reclassify failed"));
    } finally {
      setAdminBusy(null);
    }
  };

  const handleDelete = async () => {
    setAdminBusy("delete");
    try {
      await deleteCourse(course.id);
      // Drop the cached page too, otherwise the deleted course keeps serving
      // its prerendered HTML until the revalidate window expires.
      await bustServerCache();
      router.push("/courses");
    } catch (err: unknown) {
      flash(humanizeActionError(err, "Delete failed"));
      setAdminBusy(null);
      setShowDelete(false);
    }
  };

  const rating = (
    <div className="flex flex-col items-end gap-1">
      <StarRating
        average={course.rating.average}
        count={course.rating.count}
        mine={course.myStars}
        canRate={!!user}
        busy={ratingBusy}
        onRate={handleRate}
        onClear={handleClearRating}
      />
      {!user && <span className="text-xs text-gray-400">Sign in to rate</span>}
    </div>
  );

  // SHAN-653: select words on the page or inside a lesson to add a private
  // note or Explain them with the reader's own AI key, as on blog posts.
  return (
    <ReaderNotesScope surface="course" resourceId={course.id} title={course.title}>
      <div className="mx-auto max-w-4xl px-4 pb-16">
        <nav className="flex items-center gap-3 py-4 text-sm">
          <Link href="/courses" className="text-gray-400 hover:text-gray-300">
            &larr; Courses
          </Link>
        </nav>

        {/* Hero */}
        <div className={`relative aspect-[2/1] overflow-hidden rounded-xl border ${style.border}`}>
          {course.coverUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={course.coverUrl}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
            </>
          ) : (
            <GeneratedCover
              title={course.title}
              category={course.category}
              slug={course.slug}
              hideTitle
            />
          )}
          <div className="absolute inset-x-0 bottom-0 space-y-3 p-6">
            <h1 className="text-3xl font-bold leading-tight tracking-tight text-white drop-shadow sm:text-4xl">
              {course.title}
            </h1>
            {courseByline(course) && <p className="text-sm text-gray-200">{courseByline(course)}</p>}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {course.visibility === "private" && <PrivateBadge />}
              {course.certified && <CertificateBadge />}
              <span className={`rounded border px-1.5 py-0.5 ${style.border} ${style.bg} ${style.text}`}>
                {course.category}
              </span>
              <span className={`rounded border px-1.5 py-0.5 ${DIFFICULTY_STYLES[course.difficulty] ?? DIFFICULTY_STYLES.intermediate}`}>
                {course.difficulty}
              </span>
              {course.lessonCount > 0 && (
                <span className="rounded border border-teal-400/30 bg-teal-400/[0.08] px-1.5 py-0.5 text-teal-200">
                  {course.lessonCount} lesson{course.lessonCount === 1 ? "" : "s"}
                </span>
              )}
              {course.durationMinutes !== null && (
                <span className="rounded border border-white/20 px-1.5 py-0.5 text-gray-200">
                  {course.durationMinutes} min
                </span>
              )}
              {course.tags.map((t) => (
                <span key={t} className="rounded border border-white/10 px-1.5 py-0.5 text-gray-400">
                  {t}
                </span>
              ))}
            </div>
          </div>
        </div>

        {hasLessons ? (
          <>
            {course.description && (
              <NotedMarkdown
                target="description"
                content={course.description}
                className="mt-6 max-w-[68ch] text-sm leading-relaxed text-gray-300"
              />
            )}
            {content ? (
              <CourseLessons
                course={course}
                content={content}
                deckHref={course.url ? courseLaunchUrl(course.url) : null}
                aside={rating}
              />
            ) : contentError ? (
              <div className="mt-8">
                <LoadError
                  message={contentError}
                  onRetry={() => {
                    setContentError(null);
                    setContentAttempt((n) => n + 1);
                  }}
                />
              </div>
            ) : content === null ? (
              // A 404: the lessons are gone, so a Retry could not bring them back.
              <p role="alert" className="mt-8 text-sm text-red-400">
                These lessons are no longer available.
              </p>
            ) : (
              <div className="mt-8 space-y-3" aria-busy={true} aria-label="Loading lessons">
                <div className="h-12 w-40 animate-pulse rounded-xl bg-white/[0.08]" />
                <div className="h-1.5 animate-pulse rounded-full bg-white/[0.06]" />
                <div className="mt-10 h-14 animate-pulse rounded-xl bg-white/[0.04]" />
                <div className="h-14 animate-pulse rounded-xl bg-white/[0.04]" />
              </div>
            )}
          </>
        ) : (
          <>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
              {course.url && (
                <a
                  href={courseLaunchUrl(course.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-11 rounded-md bg-white px-5 py-2.5 text-sm font-semibold text-black hover:bg-gray-200"
                >
                  Launch course
                </a>
              )}
              {rating}
            </div>

            {course.description && (
              <NotedMarkdown
                target="description"
                content={course.description}
                className="mt-6 text-sm leading-relaxed text-gray-300"
              />
            )}
          </>
        )}

        {toast && (
          <p role="alert" className="mt-4 text-sm text-red-400">
            {toast}
          </p>
        )}

        {/* Admin toolbar */}
        {isOwner && (
          <div className="mt-6 flex flex-wrap gap-2 rounded-lg border border-white/10 bg-black/20 p-3">
            <button
              onClick={() => setShowEdit(true)}
              className="min-h-11 rounded-md bg-white/10 px-3 text-sm text-gray-200 hover:bg-white/20"
            >
              Edit
            </button>
            <button
              onClick={() => setShowEditor(true)}
              className="min-h-11 rounded-md bg-white/10 px-3 text-sm text-gray-200 hover:bg-white/20"
            >
              {hasLessons ? "Edit lessons" : "Add lessons"}
            </button>
            {course.url && (
            <button
              onClick={handleReclassify}
              disabled={adminBusy !== null}
              className="min-h-11 rounded-md bg-white/10 px-3 text-sm text-gray-200 hover:bg-white/20 disabled:opacity-50"
            >
              {adminBusy === "reclassify" ? "Reclassifying..." : "Reclassify with AI"}
            </button>
            )}
            <label className="flex min-h-11 cursor-pointer items-center rounded-md bg-white/10 px-3 text-sm text-gray-200 hover:bg-white/20">
              {adminBusy === "cover" ? "Working..." : course.coverUrl ? "Replace cover" : "Upload cover"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                onChange={handleCoverPick}
                className="sr-only"
                disabled={adminBusy !== null}
              />
            </label>
            {course.coverUrl && (
              <button
                onClick={handleRemoveCover}
                disabled={adminBusy !== null}
                className="min-h-11 rounded-md bg-white/10 px-3 text-sm text-gray-200 hover:bg-white/20 disabled:opacity-50"
              >
                Remove cover
              </button>
            )}
            <button
              onClick={() => setShowDelete(true)}
              disabled={adminBusy !== null}
              className="min-h-11 rounded-md bg-red-950/60 px-3 text-sm text-red-300 hover:bg-red-900/60 disabled:opacity-50"
            >
              Delete
            </button>
          </div>
        )}

        {/* Comments (thread renders its own heading with a live count) */}
        <CourseCommentsThread courseId={course.id} courseOwnerId={course.ownerId} />

        {showEditor && (hasLessons ? content !== undefined : true) && !needsAuthorCopy && (
          <LessonEditor
            course={course}
            initial={content ?? null}
            onClose={() => setShowEditor(false)}
            onSaved={(saved, updated) => {
              setContent(saved);
              setCourse(updated);
              bustServerCache();
            }}
            onCertifiedChange={onCertifiedChange}
          />
        )}

        {showEdit && (
          <EditCourseDialog
            key={course.updatedAt}
            open={showEdit}
            course={course}
            onClose={() => setShowEdit(false)}
            onSaved={async (updated) => {
              const moved = updated.visibility !== course.visibility;
              setCourse(updated);
              setShowEdit(false);
              await bustServerCache();
              // SHAN-617: public and private courses read at different paths, so a
              // visibility flip moves the page. replace, not push: the old path
              // 404s now, so it is not worth a Back entry.
              if (moved) router.replace(coursePath(updated));
              else router.refresh();
            }}
          />
        )}

        {showDelete && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="course-delete-prompt"
          >
            <FocusTrappedDiv className="w-full max-w-sm space-y-4 rounded-lg border border-white/15 bg-gray-950 p-5">
              <p id="course-delete-prompt" className="text-sm text-gray-200">
                Delete &quot;{course.title}&quot;? Ratings and comments go with it.
              </p>
              <div className="flex justify-end gap-3">
                <button
                  onClick={() => setShowDelete(false)}
                  disabled={adminBusy === "delete"}
                  className="min-h-11 rounded-md bg-white/10 px-4 text-sm text-gray-200 hover:bg-white/20"
                >
                  Cancel
                </button>
                <button
                  onClick={handleDelete}
                  disabled={adminBusy === "delete"}
                  className="min-h-11 rounded-md bg-red-600 px-4 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-50"
                >
                  {adminBusy === "delete" ? "Deleting..." : "Delete"}
                </button>
              </div>
            </FocusTrappedDiv>
          </div>
        )}
      </div>
    </ReaderNotesScope>
  );
}
