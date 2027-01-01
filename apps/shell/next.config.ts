import path from "node:path";
import type { NextConfig } from "next";
import { COURSE_HOST } from "./lib/course-launch-url";
import { SETTINGS_SECTIONS } from "./lib/settings-sections";
import { assertCrawlerDisallowCoverage } from "./lib/seo-routes-guard";
import { assertContrastFloor } from "./lib/contrast-guard";
import { assertNoHardCodedOgImages } from "./lib/og-image-guard";
import { assertFormControlsAreNamed } from "./lib/form-control-name-guard";
import { assertSingleMainLandmark } from "./lib/main-landmark-guard";
import { assertCursorDocsUseCompoundShape } from "./lib/docs/cursor-doc-guard";
import { assertHeadingsNameThemselves } from "./lib/heading-name-guard";
import { assertTransitionNavigation } from "./lib/transition-link-guard";
import { assertErrorBoundariesAreSafe } from "./lib/error-boundary-guard";
import { assertPrivateFrame } from "./lib/private-frame-guard";

// SHAN-497: fail the build if an auth-gated page is missing from
// CRAWLER_DISALLOW, which would leak it into robots.txt and sitemap.xml as a
// soft-404. This file is evaluated only by the Node build/dev process, never by
// the serverless runtime, so the check cannot affect production requests.
assertCrawlerDisallowCoverage(path.join(process.cwd(), "app"));

// SHAN-500: fail the build if a gray text utility that cannot reach WCAG AA on
// the site's near-black background creeps back in. Same execution story as the
// guard above: build-time only. packages/ui/src is included because its
// markdown editor ships into every authoring surface, and `turbo build` runs
// this from apps/shell, so the monorepo root is two levels up.
assertContrastFloor([
  path.join(process.cwd(), "app"),
  path.join(process.cwd(), "components"),
  path.join(process.cwd(), "lib"),
  path.join(process.cwd(), "..", "..", "packages", "ui", "src"),
]);

// SHAN-522: fail the build if a route names its own opengraph-image path in
// metadata, which suppresses the :alt/:type/:width/:height tags and the
// cache-busting content hash that the file convention emits for free. Same
// execution story as the two guards above: build-time only.
assertNoHardCodedOgImages(path.join(process.cwd(), "app"));

// SHAN-532 / SHAN-539: fail the build if a <select>, <input> or <textarea>
// ships with no accessible name. Unlike the three guards above this one cannot
// be replaced by auditing the deployed page, for two separate reasons. Four of
// the seven selects it first caught render only inside a "+ Connect" form, and
// Lighthouse scores the tree it loads, so a control one click away is invisible
// to it forever. And axe-core's `label` rule counts a non-empty placeholder as
// a name, so the 23 placeholder-only inputs SHAN-539 found had been scoring
// green the whole time, including through the sweep that filed SHAN-532. Same
// build-time-only execution story.
assertFormControlsAreNamed([
  path.join(process.cwd(), "app"),
  path.join(process.cwd(), "components"),
  path.join(process.cwd(), "..", "..", "packages", "ui", "src"),
]);

// SHAN-534: fail the build if a second <main> appears anywhere. app/layout.tsx
// wraps {children} in <main id="main-content"> on every route, so any other one
// is nested inside it rather than beside it: invalid HTML, and two overlapping
// "main" entries in the landmark list. app/not-found.tsx had documented the rule
// in a comment since it was written and SHAN-533 fixed four layouts, and the
// codebase still had 19 more across 16 files, /blog and /docs among them. Same
// build-time-only execution story as the four guards above.
assertSingleMainLandmark(
  [
    path.join(process.cwd(), "app"),
    path.join(process.cwd(), "components"),
    path.join(process.cwd(), "..", "..", "packages", "ui", "src"),
  ],
  path.join(process.cwd(), "app", "layout.tsx"),
);

// SHAN-535: fail the build if an API doc page describes a keyset `cursor` as a
// bare timestamp. SHAN-513 replaced that shape with `<iso-timestamp>_<row-id>`
// because a bare timestamp silently drops rows, updated content/conventions.ts,
// and left the five per-module pages (trips, courses, scoreboard, blog, journal
// activity) advertising the old contract for four months. The legacy form is
// still accepted, so following those pages produced a 200 and a short page, and
// three of them told the caller to build the cursor out of a response field. The
// house rule that public API changes touch the matching doc module is only as
// good as something checking it. Same build-time-only execution story as the
// five guards above.
assertCursorDocsUseCompoundShape(
  path.join(process.cwd(), "lib", "docs", "content"),
  path.join(process.cwd(), "lib", "docs", "content", "conventions.ts"),
);

// SHAN-550: fail the build if a heading self-link's aria-label can be
// concatenated into the accessible name of the heading around it. SHAN-542 and
// SHAN-543 gave each `#` anchor a descriptive label so a screen reader's link
// list is not 25 identical rows, which was right, and nobody checked the heading:
// accname takes a descendant's own accessible name, and aria-label beats
// content, so Chrome was reporting `heading "Endpoints Link to section:
// Endpoints"` for 27 of 29 headings on the first real blog post and 7 of 8 on
// /docs/journal-api. Unlike most of the guards above, auditing the deployed page
// cannot replace this one: a doubled name is a correct name, so there is no axe
// rule for it and that post scores accessibility 100 with 0 failed audits both
// before and after the fix. Same build-time-only execution story.
assertHeadingsNameThemselves([
  path.join(process.cwd(), "app"),
  path.join(process.cwd(), "components"),
  path.join(process.cwd(), "..", "..", "packages", "ui", "src"),
]);

// SHAN-559: fail the build if a file imports next/link, or useRouter from
// next/navigation, instead of the SHAN-558 wrappers. The page transition is
// wired by swapping those imports, so a file using the originals builds and
// navigates fine and just cuts instead of animating: no error, no console line,
// no audit, and the hidden Claude-in-Chrome tab never animates anyway, so an
// E2E there passes either way. Same build-time-only execution story.
assertTransitionNavigation(
  [
    path.join(process.cwd(), "app"),
    path.join(process.cwd(), "components"),
    path.join(process.cwd(), "lib"),
  ],
  path.join(process.cwd(), "components", "transition-link.tsx"),
  path.join(process.cwd(), "lib", "view-transition.tsx"),
);

// SHAN-651: fail the build if an error.tsx renders error.message (Next's
// redaction paragraph in production) or retries with a bare reset(), which
// re-throws a Server Component error from the cached payload. Same
// build-time-only execution story.
assertErrorBoundariesAreSafe(path.join(process.cwd(), "app"));

// Fail the build if the frame on the owner's private page is loosened, or the
// page is named in a list every visitor is sent.
assertPrivateFrame(process.cwd());

const nextConfig: NextConfig = {
  transpilePackages: ["@shane/ui", "@shane/types"],
  // SHAN-504: turn OFF Next's streaming metadata. With it on, every
  // dynamically rendered route emits its metadata as
  // `<div hidden><Suspense fallback={null}>...</Suspense></div>` injected as the
  // FIRST child of <body> (next/dist/lib/metadata/metadata.js,
  // createMetadataComponents), and Fizz only fills it from the last script in
  // the document. Our three `cache: "no-store"` routes (/courses/[slug],
  // /trips, /trips/[slug]) were the only ones shipping that, so they served a
  // <head> with no <title> at all and eleven <meta> tags stranded in <body>,
  // which any head-only consumer outside Next's bot list reads as an untitled
  // page. This is the fix for that. `htmlLimitedBots` is the one switch Next
  // 15.5 exposes: base-server.js tests it against the request User-Agent and a
  // match means "this client cannot run JS, send blocking metadata", so a regex
  // matching every UA renders metadata into <head> for everyone. Next converts
  // the RegExp to its `.source` at config load (server/config.js) and re-tests
  // it per request (server/lib/streaming-metadata.ts).
  //
  // It is NOT the fix for the intermittent hydration discard (React #418) that
  // SHAN-504 was opened for, even though that bug is confined to the same three
  // routes. Measured on prod with cold-chunk hard reloads of
  // /courses/pi2-heist: 7 hits in 27 loads before this change, 3 in 19 after.
  // Removing the metadata boundary took the route from three pending Suspense
  // boundaries to one, and the survivor (the page-content boundary that
  // app/courses/loading.tsx creates, dehydrated until the end of the stream) is
  // the remaining suspect. Do not re-litigate auth: the error reproduces with
  // auth_token removed from localStorage and zero /api/auth/me requests.
  htmlLimitedBots: /.*/,
  async redirects() {
    return [
      // SHAN-598: /settings has no page of its own (it 404'd), but the settings
      // layout's canonical URL points at it. A page-level redirect() would be
      // prerendered as a 200 carrying a client-side NEXT_REDIRECT, because the
      // layout above it is a client shell; this answers a real 307 at the edge.
      { source: "/settings", destination: SETTINGS_SECTIONS[0].href, permanent: false },
    ];
  },
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080"}/api/:path*` },
      // MCP connector sign-in: the OAuth discovery documents live on the
      // backend (modules/oauth) but clients look for them at the root of the
      // site that hosts /api/mcp. The authorize page itself is app/oauth.
      // The bare paths get their own rules: on Vercel a zero-segment :path*
      // did not match them, and the authorization-server one is the URL
      // every client fetches.
      {
        source: "/.well-known/oauth-protected-resource",
        destination: `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080"}/.well-known/oauth-protected-resource`,
      },
      {
        source: "/.well-known/oauth-authorization-server",
        destination: `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080"}/.well-known/oauth-authorization-server`,
      },
      {
        source: "/.well-known/oauth-protected-resource/:path*",
        destination: `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080"}/.well-known/oauth-protected-resource/:path*`,
      },
      {
        source: "/.well-known/oauth-authorization-server/:path*",
        destination: `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080"}/.well-known/oauth-authorization-server/:path*`,
      },
      // SHAN-477: hosted courses are proxied through shanejli.com so corporate
      // DNS filters never see the Railway hostname. See lib/course-launch-url.ts
      // for why. The trailing slash on the first destination is load-bearing:
      // the origin answers the slashless form with a 308 to an absolute Railway
      // URL, which would put the blocked host right back in the address bar.
      { source: "/learn/:slug", destination: `https://${COURSE_HOST}/courses/:slug/` },
      { source: "/learn/:slug/:path*", destination: `https://${COURSE_HOST}/courses/:slug/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};
export default nextConfig;
