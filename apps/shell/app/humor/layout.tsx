import type { Metadata } from "next";

const TITLE = "Humor — Shane";
const DESCRIPTION = "Joke bank: clips that make me laugh, watched and tagged for edits.";
const URL = "https://shanejli.com/humor";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  // Private to the signed-in owner. /humor is in CRAWLER_DISALLOW too, but
  // robots.txt is a request, not a guarantee (see lib/private-page-metadata.ts).
  robots: { index: false, follow: false },
  // No `images` key on purpose: the opengraph-image.tsx file convention emits
  // og:image plus :alt/:type/:width/:height and a cache-busting content hash,
  // and naming the route here would collapse all of that to one bare URL. See
  // lib/og-image-guard.ts, which fails the build if it comes back.
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: URL,
    siteName: "Shane — Periodic Table of Life",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
  },
};

export default function HumorLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
