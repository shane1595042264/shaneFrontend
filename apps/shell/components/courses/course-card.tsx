"use client";

import Link from "@/components/transition-link";
import { motion } from "framer-motion";
import { courseByline, coursePath, type Course } from "@/lib/api/courses";
import { categoryStyle, DIFFICULTY_STYLES } from "./category-styles";
import { GeneratedCover } from "./generated-cover";
import { StarRating } from "./star-rating";

const cardVariants = {
  hidden: { opacity: 0, y: 20, scale: 0.9 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { type: "spring" as const, stiffness: 260, damping: 20 },
  },
};

/** SHAN-617. Amber matches the blog's draft banner, the site's other "only you see this". */
export function PrivateBadge() {
  return (
    <span className="rounded border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 text-amber-200">
      private
    </span>
  );
}

/** SHAN-720. Finishing the course earns a certificate. */
export function CertificateBadge() {
  return (
    <span className="rounded border border-amber-300/40 bg-amber-300/10 px-1.5 py-0.5 text-amber-100">
      certificate
    </span>
  );
}

export function CourseCard({ course }: { course: Course }) {
  const style = categoryStyle(course.category);
  const byline = courseByline(course);
  return (
    <motion.li
      variants={cardVariants}
      whileHover={{ scale: 1.03, y: -4 }}
      whileTap={{ scale: 0.97 }}
      className="list-none"
    >
      <Link
        href={coursePath(course)}
        className={`spot block overflow-hidden rounded-xl border ${style.border} bg-white/[0.02] transition-shadow duration-500 hover:shadow-[0_18px_40px_-18px_rgb(45_212_191/0.35)] focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-none`}
      >
        <div className="relative aspect-video">
          {course.coverUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={course.coverUrl}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <span className="absolute inset-x-0 bottom-0 p-4">
                <span data-vt-title className="line-clamp-2 text-xl font-semibold leading-tight tracking-[-0.03em] text-white drop-shadow">
                  {course.title}
                </span>
              </span>
            </>
          ) : (
            <GeneratedCover
              title={course.title}
              category={course.category}
              slug={course.slug}
            />
          )}
        </div>
        <div className="space-y-3 p-4">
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
              <span className="rounded border border-white/15 px-1.5 py-0.5 text-gray-300">
                {course.durationMinutes} min
              </span>
            )}
          </div>
          {byline && <p className="truncate text-sm text-gray-300">{byline}</p>}
          {course.description && (
            <p className="line-clamp-2 text-sm text-gray-400">{course.description}</p>
          )}
          <div className="flex items-center justify-between">
            <StarRating
              average={course.rating.average}
              count={course.rating.count}
              mine={course.myStars}
              canRate={false}
            />
            <span className="text-xs tabular-nums text-gray-400">
              {course.commentCount} comment{course.commentCount === 1 ? "" : "s"}
            </span>
          </div>
        </div>
      </Link>
    </motion.li>
  );
}
