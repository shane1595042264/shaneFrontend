import type { Metadata } from "next";

const TITLE = "Art Desk";
const DESCRIPTION =
  "Every sprite Mayorly needs, what is drawn and what is next, read live from GitHub. Start opens the desk on this computer.";
const URL = "https://shanejli.com/art-desk";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESCRIPTION, url: URL, siteName: "Shane — Periodic Table of Life", type: "website" },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
};

export default function ArtDeskLayout({ children }: { children: React.ReactNode }) {
  return children;
}
