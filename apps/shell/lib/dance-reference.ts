import {
  detectHumorPlatform,
  extractFirstUrl,
  normalizeHumorUrl,
  type HumorPlatform,
} from "@/lib/api/humor";
import { safeHref } from "@/components/humor/clip-card";
import { stripMarkdown } from "@/lib/journal-text";

/**
 * What a dance card's definition holds, pulled apart for the recite card: the
 * reference link (most cards are a YouTube Short or an Instagram reel), a
 * YouTube video id when the link can be played inline, and whatever notes were
 * written around the link ("How to: ...", "Why it wins: ...").
 */
export interface DanceReference {
  url: string | null;
  platform: HumorPlatform | null;
  youtube: YoutubeVideo | null;
  notes: string;
}

export interface YoutubeVideo {
  id: string;
  /** Seconds into the video, from ?t= ("90", "90s", "1m30s", "1h2m3s"). */
  start: number | null;
  /** A Short: played in a 9:16 frame. */
  vertical: boolean;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;

/** "90", "90s", "1m30s", "1h2m3s" in seconds; anything else is null. */
export function parseYoutubeStart(raw: string | null): number | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  if (/^\d+$/.test(t)) return Number(t);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/** The playable video behind a YouTube link, or null for a channel, playlist or anything else. */
export function youtubeVideo(url: string): YoutubeVideo | null {
  let canonical: URL;
  let hashStart: string | null = null;
  try {
    // The canonical form drops "#t=30", which some share sheets use.
    hashStart = new URLSearchParams(new URL(url).hash.slice(1)).get("t");
    canonical = new URL(normalizeHumorUrl(url));
  } catch {
    return null;
  }
  const start = parseYoutubeStart(canonical.searchParams.get("t")) ?? parseYoutubeStart(hashStart);
  if (canonical.pathname === "/watch") {
    const id = canonical.searchParams.get("v");
    return id && VIDEO_ID.test(id) ? { id, start, vertical: false } : null;
  }
  const short = /^\/shorts\/([^/]+)$/.exec(canonical.pathname);
  if (short && VIDEO_ID.test(short[1])) return { id: short[1], start, vertical: true };
  return null;
}

/** Markdown images: a pasted still is never the move's reference. */
const IMAGE_MD = /!\[[^\]]*\]\([^)]*\)/g;
/** Markdown links, kept as their text. */
const LINK_MD = /\[([^\]]*)\]\(([^)]*)\)/g;
/** Every raw http(s) link, with the sentence punctuation that trails it (extractFirstUrl's rule). */
const ANY_URL = /https?:\/\/[^\s<>"'\u3000-\u303f\uff01-\uff5e]+/gi;
/** What separates a title from what follows it, or hangs off the end once a link is gone. */
const SEPARATORS = /^[\s:;,|\-\u2013\u2014\u2022\u00b7]+|[\s:;,|\-\u2013\u2014\u2022\u00b7]+$/g;
/**
 * The space before a label that opens a sentence: a capitalized phrase of up
 * to four words and a colon ("How to:", "Why it wins:"), right after a
 * sentence ends. A time like "2:30" is not a label: a label's colon is
 * followed by a space. Nor does a sentence end at an abbreviation ("ask
 * Mr. Wiggles: ...").
 */
const LABEL_AFTER_SENTENCE =
  /((?<!\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|No|Vol|vs|etc|feat|ft|e\.g|i\.e))[.!?]["'\u201d\u2019)\]]*|[)\]])[ \t]+(?=\p{Lu}[\p{L}\p{N}'\u2019]*(?:[ \t]+[\p{L}\p{N}'\u2019]+){0,3}:\s)/gu;

export function parseDanceReference(word: string, definition: string | null | undefined): DanceReference {
  const text = (definition ?? "").replace(IMAGE_MD, " ");
  const found = extractFirstUrl(text);
  const url = found ? safeHref(found) : null;
  const platform = url ? detectHumorPlatform(url) : null;
  const youtube = url && platform === "youtube" ? youtubeVideo(url) : null;

  // Links come out before the markdown pass, which would otherwise read the
  // underscores in an id like "_4uy2_sROdYQ" as emphasis and mangle it. Every
  // link goes, not just the reference: the card shows the reference as a
  // badge or a player, and a second raw URL is noise.
  let notes = text.replace(LINK_MD, (_, label: string) => label).replace(ANY_URL, " ");
  notes = stripMarkdown(notes)
    .replace(/<\s*>|\(\s*\)|\[\s*\]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ +([.,;:!?])/g, "$1")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(SEPARATORS, "")
    .trim();
  // "5 step combo: <link>" leaves "5 step combo", which only repeats the title.
  const title = word.trim().toLowerCase();
  if (title && notes.toLowerCase().startsWith(title)) {
    const rest = notes.slice(title.length);
    if (!rest.trim()) notes = "";
    else if (/^\s*[:;,|\-\u2013\u2014]/.test(rest)) notes = rest.replace(SEPARATORS, "").trim();
  }
  // A lone "." or ":" left where a link was is not a note.
  if (/^[\p{P}\s]*$/u.test(notes)) notes = "";
  // Notes written as labelled parts on one line ("How to: ... Why it wins:
  // ...", as all of the owner's are) start each label on its own line, so a
  // glance mid-practice finds the part it needs. The recite card keeps line
  // breaks, as does the panel for a card with a link (without one, the panel
  // renders the definition itself); the grid's two-line preview folds them
  // back into spaces.
  notes = notes.replace(LABEL_AFTER_SENTENCE, "$1\n");

  return { url, platform, youtube, notes };
}

/**
 * What the card's reference control opens, shared by the card and its key
 * hints: "reference" for a player, or a link that has notes to read with it;
 * "notes" for notes alone. null when there is nothing to open in place: no
 * reference at all, or a link that can't play here and has no notes, which
 * the card shows as the link itself.
 */
export function referenceToggle(ref: DanceReference): "reference" | "notes" | null {
  if (ref.youtube) return "reference";
  if (ref.url) return ref.notes ? "reference" : null;
  return ref.notes ? "notes" : null;
}

/**
 * The privacy-enhanced player, inline on iOS. A whole video (a Short, a
 * single routine) loops, which needs the playlist param. A link into a longer
 * tutorial at the move's timestamp plays once from there: YouTube's loop
 * would restart the tutorial from 0:00, not from the move. Mounted only while
 * the reference is open, so closing it stops playback.
 */
export function youtubeEmbedSrc(v: YoutubeVideo): string {
  const params = new URLSearchParams({ autoplay: "1", playsinline: "1", rel: "0" });
  if (v.start) {
    params.set("start", String(v.start));
  } else {
    params.set("loop", "1");
    params.set("playlist", v.id);
  }
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?${params.toString()}`;
}
