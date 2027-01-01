import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CourseInteractive } from "@/components/courses/course-interactive";
import { courseByline, type Course } from "@/lib/api/courses";
import type { CourseContent } from "@/lib/course-lessons";
import { API_URL } from "@/lib/api-url";

const SITE_URL = "https://shanejli.com";

// Escape `<` so a title containing "</script>" cannot break out of the
// JSON-LD tag. Mirrors trips/[slug]/page.tsx.
function jsonLdSafe(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

// SHAN-685: a search snippet shows ~155 characters and link previews fewer, so
// a 396-character course description got cut wherever the crawler chose,
// usually mid-word. Clip to 160 (ellipsis included) on a word boundary, the
// same budget blog/[slug] and trips/[slug] use. The JSON-LD keeps the full text.
function metaDescription(text: string, maxLen = 160): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  if (chars.length <= maxLen) return chars.join("");
  const cut = chars.slice(0, maxLen - 1).join("");
  const atWord = /\s/.test(chars[maxLen - 1]) ? cut : cut.replace(/\s+\S*$/, "");
  return `${(atWord || cut).replace(/[\s,;:.–—-]+$/, "")}…`;
}

// SHAN-504: ISR, not cache:"no-store". 300s matches blog/[slug], and every
// mutation calls revalidateCourse() so an author's edit shows up immediately
// rather than after the window. This is the pattern CLAUDE.md mandates over
// no-store and it swaps a per-request backend round trip for an edge cache
// hit, which is why it stays.
//
// It was originally shipped to chase the intermittent hydration discard
// (Minified React error #418) and it did not fix that. Do not re-litigate
// the #418 from this file: pass 5 measured 9 hits in 26 cold hard reloads
// spread across /, /docs/elements-directory and this page, so it fires
// site-wide on cold-chunk loads and is not a property of this route at all.
// See the known-issue note in CLAUDE.md and SHAN-504 for the mechanism.
export const revalidate = 300;

// `export const revalidate` alone is not enough: a dynamic segment with no
// generateStaticParams is never ISR-eligible, so Next keeps marking it ƒ and
// serving Cache-Control: no-store. Listing the slugs prerenders the known
// courses at build time; dynamicParams stays on (the default) so a course
// added afterwards still renders on demand and is cached from then on.
// Failing soft to [] keeps a backend blip mid-deploy from failing the build —
// the same hazard /trips/page.tsx documents.
export async function generateStaticParams(): Promise<{ slug: string }[]> {
  try {
    const res = await fetch(`${API_URL}/api/courses?limit=100`, {
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { courses: { slug: string }[] };
    return data.courses.map((c) => ({ slug: c.slug }));
  } catch {
    return [];
  }
}

async function fetchCourse(slug: string): Promise<Course | null> {
  const res = await fetch(`${API_URL}/api/courses/${encodeURIComponent(slug)}`, {
    next: { revalidate },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to load course: ${res.status}`);
  const data = (await res.json()) as { course: Course };
  const c = data.course;
  return c.coverUrl && c.coverUrl.startsWith("/")
    ? { ...c, coverUrl: `${API_URL}${c.coverUrl}` }
    : c;
}

// SHAN-652: lessons render into the server HTML too (their titles are the
// course's outline), on the same revalidate window as the course itself.
async function fetchContent(courseId: string): Promise<CourseContent | null> {
  const res = await fetch(`${API_URL}/api/courses/${courseId}/content`, {
    next: { revalidate },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { content: CourseContent };
  return data.content;
}

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const course = await fetchCourse(slug).catch(() => null);
  if (!course) return { title: "Course not found" };
  const title = `${course.title} — Courses — Shane`;
  const description = course.description?.trim()
    ? metaDescription(course.description)
    : `An interactive ${course.category} course.`;
  const url = `${SITE_URL}/courses/${slug}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    // No `images` key on purpose: the opengraph-image.tsx file convention emits
    // og:image plus :alt/:type/:width/:height and a cache-busting content hash,
    // and naming the route here would collapse all of that to one bare URL. See
    // lib/og-image-guard.ts, which fails the build if it comes back.
    openGraph: {
      title,
      description,
      url,
      siteName: "Shane — Periodic Table of Life",
      type: "article",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function CoursePage({ params }: PageProps) {
  const { slug } = await params;
  const course = await fetchCourse(slug);
  if (!course) notFound();
  const content = course.lessonCount > 0 ? await fetchContent(course.id).catch(() => null) : null;

  const courseUrl = `${SITE_URL}/courses/${slug}`;
  // Google requires hasCourseInstance or offers for Course rich results;
  // both are included. courseWorkload is an ISO-8601 duration.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Course",
    name: course.title,
    ...(course.description ? { description: course.description } : {}),
    url: courseUrl,
    // Someone else's course names them as its provider, never the site's owner.
    ...(!courseByline(course)
      ? { provider: { "@type": "Person", name: "Shane Li", url: SITE_URL } }
      : course.author?.name
        ? { provider: { "@type": "Person", name: course.author.name } }
        : {}),
    ...(course.rating.count > 0 && course.rating.average !== null
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: Number(course.rating.average.toFixed(2)),
            ratingCount: course.rating.count,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
    image: {
      "@type": "ImageObject",
      url: `${SITE_URL}/courses/${slug}/opengraph-image`,
      width: 1200,
      height: 630,
    },
    hasCourseInstance: {
      "@type": "CourseInstance",
      courseMode: "online",
      ...(course.durationMinutes
        ? { courseWorkload: `PT${course.durationMinutes}M` }
        : {}),
    },
    offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
  };
  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Shane", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: "Courses", item: `${SITE_URL}/courses` },
      { "@type": "ListItem", position: 3, name: course.title, item: courseUrl },
    ],
  };

  return (
    <div className="min-h-screen">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdSafe(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdSafe(breadcrumbJsonLd) }}
      />
      <CourseInteractive
        initialCourse={course}
        // null with lessons = the server fetch failed; let the client retry.
        initialContent={course.lessonCount > 0 && !content ? undefined : content}
      />
    </div>
  );
}
