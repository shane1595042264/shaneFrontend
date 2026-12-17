import type { Metadata } from "next";
import { Barlow_Condensed } from "next/font/google";

// Mayorly's own face, the one its app is set in, so the page and the screenshots read as one thing.
const barlow = Barlow_Condensed({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-barlow", display: "swap" });

const TITLE = "Mayorly";
const DESCRIPTION =
  "A desk timer that pays in coins. A pixel tomato in the corner of your screen times your work; every tomato pays a coin, and the couch spends them. For Mac and Windows, with a Chrome extension.";
const URL = "https://shanejli.com/mayorly";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESCRIPTION, url: URL, siteName: "Shane — Periodic Table of Life", type: "website" },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
};

export default function MayorlyLayout({ children }: { children: React.ReactNode }) {
  return <div className={barlow.variable}>{children}</div>;
}
