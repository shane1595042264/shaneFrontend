/**
 * The /knowledge view filter, shared by /knowledge and /knowledge/recite so the
 * two pages parse and build the same URLs (the same caps, the same uuid check)
 * and a round trip between them loses nothing.
 *
 * Read from a search string rather than `useSearchParams()`, for the same
 * reason blog-index.tsx (SHAN-493) and courses/catalog.tsx (SHAN-498) do:
 * `useSearchParams()` in a client component forces the nearest Suspense
 * boundary to render its fallback during prerender.
 */

// The backend's own caps on these query params (src/modules/knowledge/routes.ts).
// Applied when reading the URL so a hand-edited or truncated link degrades into
// a shorter filter rather than a 400.
export const MAX_SEARCH_LEN = 255;
export const MAX_CATEGORY_LEN = 100;
export const MAX_LOCATION_LEN = 120;

// SHAN-555: "" keeps cards memorized AT the location, "not" keeps the ones not
// yet memorized there - what still needs practice wherever the reader is.
export type LocationMode = "" | "not";

/** What the card list shows. "" means "no filter". */
export interface ViewFilter {
  category: string;
  q: string;
  location: string;
  locationMode: LocationMode;
}

/** The view plus the id of the entry whose detail panel is open ("" for none). */
export interface Filter extends ViewFilter {
  entry: string;
}

export const EMPTY_VIEW: ViewFilter = { category: "", q: "", location: "", locationMode: "" };

export const EMPTY_FILTER: Filter = { ...EMPTY_VIEW, entry: "" };

// Entry ids are database uuids. Anything else in ?entry= came from a hand-edit
// or a truncated link, and is dropped rather than turned into a doomed fetch.
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** SHAN-499's readFilter rules, for any search string ("?category=dance&q=x"). */
export function parseFilter(search: string): Filter {
  const params = new URLSearchParams(search);
  const read = (key: string, max: number) => (params.get(key) ?? "").trim().slice(0, max);
  const entry = (params.get("entry") ?? "").trim();
  return {
    // Categories are stored lowercase, so ?category=Dance names the same view
    // as ?category=dance and lights the same pill.
    category: read("category", MAX_CATEGORY_LEN).toLowerCase(),
    location: read("location", MAX_LOCATION_LEN),
    locationMode: params.get("locationMode") === "not" ? "not" : "",
    q: read("q", MAX_SEARCH_LEN),
    entry: UUID_RE.test(entry) ? entry.toLowerCase() : "",
  };
}

/** Drops the open entry: the part of a Filter that decides the list. */
export function toView(f: ViewFilter): ViewFilter {
  return { category: f.category, q: f.q, location: f.location, locationMode: f.locationMode };
}

export function hasViewFilter(v: ViewFilter): boolean {
  return !!(v.category || v.q.trim() || v.location);
}

/** Whether two views list the same cards: equal as the URL writes them (viewParams). */
export function sameView(a: ViewFilter, b: ViewFilter): boolean {
  return viewParams(a).toString() === viewParams(b).toString();
}

/**
 * The view as query params, non-empty keys only, in a fixed order (category,
 * q, location, locationMode). `locationMode=not` only travels with a location:
 * on its own it filters nothing.
 */
export function viewParams(v: ViewFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (v.category) params.set("category", v.category);
  const q = v.q.trim();
  if (q) params.set("q", q);
  if (v.location) {
    params.set("location", v.location);
    if (v.locationMode === "not") params.set("locationMode", "not");
  }
  return params;
}

/** "/knowledge/recite?category=dance&random=1". `entry` wins over `random` on the recite page. */
export function reciteHref(v: ViewFilter, o: { random?: boolean; entry?: string } = {}): string {
  const params = viewParams(v);
  if (o.random) params.set("random", "1");
  if (o.entry) params.set("entry", o.entry);
  const qs = params.toString();
  return qs ? `/knowledge/recite?${qs}` : "/knowledge/recite";
}

/** "/knowledge?category=dance&entry=<id>": the same view, with that card's panel open. */
export function knowledgeHref(v: ViewFilter, entry?: string): string {
  const params = viewParams(v);
  if (entry) params.set("entry", entry);
  const qs = params.toString();
  return qs ? `/knowledge?${qs}` : "/knowledge";
}

/**
 * The view as a noun phrase, with no count: "dance cards", "dance card
 * matching “combo”", "cards not memorized at Mirra". The category reads as
 * stored (the pills capitalize it with CSS; prose keeps it lowercase).
 */
export function viewNoun(v: ViewFilter, plural: boolean): string {
  const parts = [`${v.category ? `${v.category} ` : ""}${plural ? "cards" : "card"}`];
  const q = v.q.trim();
  if (q) parts.push(`matching \u201c${q}\u201d`);
  if (v.location) parts.push(`${v.locationMode === "not" ? "not memorized" : "memorized"} at ${v.location}`);
  return parts.join(" ");
}
