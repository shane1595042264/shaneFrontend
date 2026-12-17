import { NextResponse } from "next/server";

// The downloads on /mayorly: each name goes to that file in Mayorly's latest GitHub release, so the
// page never needs changing when a new version ships. The release list is cached for ten minutes.
const REPO = "shane1595042264/mayorly-app";
const LATEST = `https://github.com/${REPO}/releases/latest`;

const FILES: Record<string, RegExp> = {
  "mac-arm64": /^Mayorly-[\d.]+-arm64\.dmg$/,
  "mac-x64": /^Mayorly-[\d.]+-x64\.dmg$/,
  windows: /^Mayorly-Setup-[\d.]+\.exe$/,
  extension: /^mayorly-chrome-extension\.zip$/,
};

interface Release { assets?: { name: string; browser_download_url: string }[] }

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const match = FILES[file];
  if (!match) return NextResponse.json({ error: "No such download" }, { status: 404 });
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
      next: { revalidate: 600 },
    });
    if (res.ok) {
      const release = (await res.json()) as Release;
      const asset = release.assets?.find((a) => match.test(a.name));
      if (asset) return NextResponse.redirect(asset.browser_download_url, 302);
    }
  } catch {
    // GitHub unreachable: the release page still lists every file.
  }
  return NextResponse.redirect(LATEST, 302);
}
