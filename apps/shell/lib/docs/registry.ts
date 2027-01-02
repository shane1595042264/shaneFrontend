// apps/shell/lib/docs/registry.ts
// Single source of truth for the Documentation element. Every surface
// (/docs, /docs/[slug], /llms.txt, /llms-full.txt, /docs/raw/[slug],
// sitemap) derives from DOC_PAGES. House rule (root CLAUDE.md): public
// API changes update the matching content module in the same commit.
import overview from "./content/overview";
import auth from "./content/auth";
import conventions from "./content/conventions";
import mcp from "./content/mcp";
import journalApi from "./content/journal-api";
import blogApi from "./content/blog-api";
import imagesApi from "./content/images-api";
import coursesApi from "./content/courses-api";
import scoreboardApi from "./content/scoreboard-api";
import tripsApi from "./content/trips-api";
import knowledgeApi from "./content/knowledge-api";
import aiApi from "./content/ai-api";
import vocabularyApi from "./content/vocabulary-api";
import trainingPlansApi from "./content/training-plans-api";
import humorApi from "./content/humor-api";
import wheelsApi from "./content/wheels-api";
import jaysRoomApi from "./content/jays-room-api";
import elementsDirectory from "./content/elements-directory";

export interface DocPage {
  slug: string;
  title: string;
  description: string;
  body: string;
  /**
   * When this page's content last changed, as an ISO-8601 date (SHAN-516).
   *
   * Doc bodies are static TS modules in this repo, so the commit that last
   * touched `content/<slug>.ts` is the content's real modification date —
   * there is no row to read it from. Seeded from `git log -1 --format=%cI`
   * per module. sitemap.ts is the only consumer: it used to stamp every doc
   * URL with sitemap-generation time, which is the kind of always-now lastmod
   * Google discards (and, worse, discards sitemap-wide, taking the accurate
   * trip and course dates down with it).
   *
   * Bumping it by hand was a comment-only rule until SHAN-689, and it was
   * missed on 10 of 14 pages (courses-api claimed 2026-09-26 while SHAN-681
   * had rewritten it on 2026-11-10). `bodyFingerprint` below now enforces it.
   */
  lastModified: string;
  /**
   * `fingerprint(body)` as of `lastModified` (SHAN-689). The check under
   * DOC_PAGES throws at import when they differ, which fails `npm run build`,
   * so a body cannot change without this page's date being looked at. When it
   * fires, set `lastModified` to now and paste the fingerprint from the error.
   * The hash is over the rendered body, so a change that reaches a page
   * indirectly (elements-directory is generated from lib/element-registry.ts)
   * trips it too.
   */
  bodyFingerprint: string;
}

/**
 * FNV-1a over the UTF-16 code units, as 8 hex digits. Not a security hash; it
 * only has to notice that a doc body changed. Pure JS rather than node:crypto
 * so the registry stays free of Node imports wherever a route bundles it.
 */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export const DOC_PAGES: DocPage[] = [
  {
    slug: "overview",
    title: "Overview",
    description:
      "What shanejli.com is, the architecture, base URLs, and how to discover the rest of these docs.",
    body: overview,
    lastModified: "2027-01-01T10:00:00-06:00",
    bodyFingerprint: "43f14531",
  },
  {
    slug: "auth",
    title: "Auth and Tokens",
    description:
      "JWTs vs personal access tokens, minting, scopes, rate limits, and identifying yourself.",
    body: auth,
    lastModified: "2027-01-01T01:38:15-06:00",
    bodyFingerprint: "0bc6b097",
  },
  {
    slug: "conventions",
    title: "API Conventions",
    description:
      "Error shape, validation, pagination cursors, ETag conditional GET, If-Match concurrency, and wire-format rules shared by every module.",
    body: conventions,
    lastModified: "2027-01-02T03:30:00-06:00",
    bodyFingerprint: "d3315096",
  },
  {
    slug: "mcp",
    title: "MCP Server",
    description:
      "Use the whole API from Claude, Claude Code or any MCP client: one endpoint, sign in with Google as a custom connector or use your personal access token, typed tools for knowledge, journal and blog, and generic read and write tools for the rest.",
    body: mcp,
    lastModified: "2027-01-02T03:30:00-06:00",
    bodyFingerprint: "c690cff5",
  },
  {
    slug: "journal-api",
    title: "Journal API",
    description:
      "The full collaborative journal write surface: entries, appends, versions, suggestions, comments, reactions.",
    body: journalApi,
    lastModified: "2026-12-07T09:10:00-06:00",
    bodyFingerprint: "4e4ae18a",
  },
  {
    slug: "blog-api",
    title: "Blog API",
    description:
      "The public blog: slug-keyed posts, versioned titles and bodies, drafts, tags, and revert.",
    body: blogApi,
    lastModified: "2026-12-31T22:20:00-06:00",
    bodyFingerprint: "6a78bd42",
  },
  {
    slug: "images-api",
    title: "Images API",
    description:
      "Uploading and serving journal images: caps, sniffing, quotas, and embedding rules.",
    body: imagesApi,
    lastModified: "2026-10-20T09:05:52-05:00",
    bodyFingerprint: "9474f814",
  },
  {
    slug: "courses-api",
    title: "Courses API",
    description:
      "The course catalog: AI classification on create, covers, star ratings, comments, lessons, recite steps, exams, the recall check and certificates.",
    body: coursesApi,
    lastModified: "2027-01-01T01:38:15-06:00",
    bodyFingerprint: "70d34f99",
  },
  {
    slug: "scoreboard-api",
    title: "Scoreboard API",
    description:
      "The IRL game scoreboard: games, players, live matches, scoring, and the game-icons search.",
    body: scoreboardApi,
    lastModified: "2026-12-31T22:20:00-06:00",
    bodyFingerprint: "e1efe4e2",
  },
  {
    slug: "trips-api",
    title: "Trips API",
    description:
      "Public trip HTML upload, update, and delete, plus the trip-groups planning surface.",
    body: tripsApi,
    lastModified: "2027-01-01T01:38:15-06:00",
    bodyFingerprint: "058213c9",
  },
  {
    slug: "knowledge-api",
    title: "Knowledge API",
    description:
      "Free-text note ingest with AI classification, plus knowledge entries, vocabulary, and comments.",
    body: knowledgeApi,
    lastModified: "2027-01-01T00:11:09-06:00",
    bodyFingerprint: "d022bd40",
  },
  {
    slug: "ai-api",
    title: "AI and Reader Notes API",
    description:
      "Bring-your-own-key Explain: key detection and checks, the fixed explain prompt, usage, and private inline notes on blog posts and knowledge cards.",
    body: aiApi,
    lastModified: "2026-12-09T15:10:00-06:00",
    bodyFingerprint: "a3188a7a",
  },
  {
    slug: "vocabulary-api",
    title: "Vocabulary API",
    description:
      "The word list and its typed connection graph: filters, enrichment, ownership rules, and how it differs from the Knowledge API.",
    body: vocabularyApi,
    lastModified: "2027-01-01T00:11:09-06:00",
    bodyFingerprint: "876c7303",
  },
  {
    slug: "training-plans-api",
    title: "Training Plans API",
    description:
      "Goal-driven training plans for the Practice element: days, blocks, steps, the one-call nested create, and the completion tally.",
    body: trainingPlansApi,
    lastModified: "2026-12-03T09:20:00-06:00",
    bodyFingerprint: "e575cfc4",
  },
  {
    slug: "humor-api",
    title: "Humor API",
    description:
      "The private joke bank: clip links with server-side URL normalization and duplicate detection, the watch queue, the analysis fields the page renders, and playlists an agent pulls clips from.",
    body: humorApi,
    lastModified: "2026-12-13T09:45:00-06:00",
    bodyFingerprint: "944f90ea",
  },
  {
    slug: "wheels-api",
    title: "Spin Wheel API",
    description:
      "Saved spin wheels: named lists of options to load and spin again, with case-insensitive name clashes answered as a 409.",
    body: wheelsApi,
    lastModified: "2026-12-13T03:30:00-06:00",
    bodyFingerprint: "311898ec",
  },
  {
    slug: "jays-room-api",
    title: "Jay's room API",
    description: "A private page for the site's owner: reading, checking, replacing and editing its one document.",
    body: jaysRoomApi,
    lastModified: "2027-01-02T02:10:00-06:00",
    bodyFingerprint: "50e4b5d9",
  },
  {
    slug: "elements-directory",
    title: "Elements Directory",
    description:
      "Every element on the periodic table with its route, backend mount, and auth model.",
    body: elementsDirectory,
    lastModified: "2027-01-01T09:40:00-06:00",
    bodyFingerprint: "152b4ac1",
  },
];

const staleDates = DOC_PAGES.filter((p) => fingerprint(p.body) !== p.bodyFingerprint);
if (staleDates.length > 0) {
  throw new Error(
    "Docs body changed without its lastModified moving: " +
      staleDates
        .map((p) => `${p.slug} (bodyFingerprint is now "${fingerprint(p.body)}")`)
        .join(", ") +
      ". In apps/shell/lib/docs/registry.ts set each page's lastModified to the time of this change " +
      "and bodyFingerprint to the value above; /sitemap.xml reports lastModified as the page's lastmod (SHAN-689).",
  );
}

export function getDocPage(slug: string): DocPage | undefined {
  return DOC_PAGES.find((p) => p.slug === slug);
}
