import { getAuthHeaders } from "@/lib/auth-api";
import { API_URL } from "@/lib/api-url";

export interface KnowledgeEntrySource {
  app: string | null;
  book: string | null;
  author: string | null;
  location: string | null;
  rawContext: string | null;
}

export interface KnowledgeEntry {
  id: string;
  word: string;
  language: string;
  category: string;
  definition: string | null;
  pronunciation: string | null;
  partOfSpeech: string | null;
  exampleSentence: string | null;
  labels: string[];
  aiMetadata: Record<string, unknown> | null;
  source: KnowledgeEntrySource | null;
  // Location-memorization technique (SHAN-339): distinct places this card has been
  // practiced. Once 7 are marked, longTermMemorized flips true (derived server-side).
  memorizationLocations: string[];
  longTermMemorized: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Distinct locations required before a knowledge card is long-term memorized. */
export const LONG_TERM_THRESHOLD = 7;

/**
 * Dance cards are danced in recite, not typed: their definition is a video
 * link and some notes, which nobody can recite word for word. The category is
 * the switch (set by hand in Quick add or the edit form; the note classifier
 * never says "dance"), trimmed and in any casing, matching the backend's
 * isDanceCategory.
 */
export const DANCE_CATEGORY = "dance";

export function isDanceCard(entry: Pick<KnowledgeEntry, "category">): boolean {
  return (entry.category ?? "").trim().toLowerCase() === DANCE_CATEGORY;
}

/** What recite can bring up: any dance card, or a card with a definition to type. */
export function canReciteEntry(entry: Pick<KnowledgeEntry, "category" | "definition">): boolean {
  return isDanceCard(entry) || !!entry.definition?.trim();
}

/** Whether the card is already memorized at this place (names compare trimmed, case-insensitively). */
export function isMemorizedAt(entry: Pick<KnowledgeEntry, "memorizationLocations">, place: string): boolean {
  const key = place.trim().toLowerCase();
  if (!key) return false;
  return (entry.memorizationLocations ?? []).some((l) => l.trim().toLowerCase() === key);
}

const STALE_KEY = "knowledge:stale";

/**
 * Recite writes memory meters behind /knowledge's back. /knowledge renders
 * from an ISR seed and Next keeps that page in its client router cache, so
 * coming back from a sitting would show the old meters. Every recite write
 * sets this flag; /knowledge's first load takes it and refetches.
 */
export function markKnowledgeStale(): void {
  try {
    window.sessionStorage.setItem(STALE_KEY, "1");
  } catch {
    // Storage blocked: the list catches up at the next revalidation.
  }
}

/** Reads and clears the flag set by markKnowledgeStale. */
export function takeKnowledgeStale(): boolean {
  try {
    const stale = window.sessionStorage.getItem(STALE_KEY) === "1";
    if (stale) window.sessionStorage.removeItem(STALE_KEY);
    return stale;
  } catch {
    return false;
  }
}

export interface KnowledgeConnection {
  id: string;
  fromWordId: string;
  toWordId: string;
  connectionType: string;
  note: string | null;
  createdAt: string;
}

// Smart note input — AI classifies, optionally records provenance, creates entry.
// Returns the first (and only) created entry. The endpoint also accepts a batch
// shape ({ notes: [...] }) for external clients like Nibbler.
export async function submitNote(
  text: string,
  source?: string | KnowledgeEntrySource
): Promise<{ entry: KnowledgeEntry }> {
  const body: Record<string, unknown> = { text };
  if (source !== undefined) body.source = source;

  const res = await fetch(`${API_URL}/api/knowledge/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to classify note");
  }
  const data = (await res.json()) as { entries: KnowledgeEntry[] };
  return { entry: data.entries[0] };
}

export interface PaginatedKnowledgeEntries {
  entries: KnowledgeEntry[];
  total: number;
  limit: number;
  offset: number;
}

export interface KnowledgeEntryFilters {
  language?: string;
  label?: string;
  search?: string;
  category?: string;
  /** SHAN-485: match cards practiced at this memorization location (case-insensitive). */
  location?: string;
  /** SHAN-555: match cards NOT yet memorized at this location (case-insensitive). */
  excludeLocation?: string;
}

export async function fetchEntries(params?: KnowledgeEntryFilters & {
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}): Promise<PaginatedKnowledgeEntries> {
  const query = new URLSearchParams();
  if (params?.language) query.set("language", params.language);
  if (params?.label) query.set("label", params.label);
  if (params?.search) query.set("search", params.search);
  if (params?.category) query.set("category", params.category);
  if (params?.location) query.set("location", params.location);
  if (params?.excludeLocation) query.set("excludeLocation", params.excludeLocation);
  if (params?.limit) query.set("limit", String(params.limit));
  if (params?.offset) query.set("offset", String(params.offset));

  const res = await fetch(`${API_URL}/api/knowledge/entries?${query}`, {
    signal: params?.signal,
  });
  if (!res.ok) throw new Error("Failed to fetch entries");
  return res.json();
}

/** Fetch all knowledge entries by paging through the API (100 per page). */
export async function fetchAllEntries(
  params?: KnowledgeEntryFilters & { signal?: AbortSignal }
): Promise<KnowledgeEntry[]> {
  const PAGE_SIZE = 100;
  const first = await fetchEntries({ ...params, limit: PAGE_SIZE, offset: 0 });
  const all = [...first.entries];

  let offset = first.entries.length;
  while (offset < first.total) {
    const page = await fetchEntries({ ...params, limit: PAGE_SIZE, offset });
    all.push(...page.entries);
    offset += page.entries.length;
    if (page.entries.length === 0) break;
  }

  return all;
}

/**
 * Thrown when the entry id is well-formed but no longer resolves - a deleted
 * entry, or a shared ?entry= link that outlived its row (SHAN-501). Callers
 * need this apart from a generic failure: a 404 is terminal, so there is
 * nothing to retry. Every call on one card throws it for a 404, so callers
 * test the type and never the server's wording. The message is written for a
 * person, because some banners show a caught error's message as it is
 * (humanizeActionError).
 */
export class KnowledgeEntryNotFoundError extends Error {
  constructor(message = "This card no longer exists.") {
    super(message);
    this.name = "KnowledgeEntryNotFoundError";
  }
}

export async function fetchEntry(
  id: string
): Promise<{ entry: KnowledgeEntry; connections: KnowledgeConnection[]; connectedEntries: KnowledgeEntry[] }> {
  const res = await fetch(`${API_URL}/api/knowledge/entries/${id}`);
  if (res.status === 404) throw new KnowledgeEntryNotFoundError();
  if (!res.ok) throw new Error("Failed to fetch entry");
  return res.json();
}

export async function createEntry(input: {
  word: string;
  language: string;
  category?: string;
  definition?: string;
  pronunciation?: string;
  partOfSpeech?: string;
  exampleSentence?: string;
  labels?: string[];
  autoEnrich?: boolean;
}): Promise<KnowledgeEntry> {
  const res = await fetch(`${API_URL}/api/knowledge/entries`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to create entry");
  }
  const data = await res.json();
  return data.entry;
}

export async function updateEntry(
  id: string,
  body: {
    word?: string;
    language?: string;
    category?: string;
    /** SHAN-693: null clears these four; "" is ignored by the API. */
    definition?: string | null;
    pronunciation?: string | null;
    partOfSpeech?: string | null;
    exampleSentence?: string | null;
    labels?: string[];
    memorizationLocations?: string[];
    /** SHAN-556: applied to the stored list under a row lock; prefer these to a full list. */
    addMemorizationLocations?: string[];
    removeMemorizationLocations?: string[];
  }
): Promise<KnowledgeEntry> {
  const res = await fetch(`${API_URL}/api/knowledge/entries/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    if (res.status === 404) throw new KnowledgeEntryNotFoundError();
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to update entry");
  }
  const data = await res.json();
  return data.entry;
}

export async function deleteEntry(id: string): Promise<void> {
  const res = await fetch(`${API_URL}/api/knowledge/entries/${id}`, {
    method: "DELETE",
    headers: { ...getAuthHeaders() },
  });
  if (!res.ok) {
    if (res.status === 404) throw new KnowledgeEntryNotFoundError();
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to delete entry");
  }
}

export interface BulkDeleteResult {
  deleted: string[];
  denied: string[];
  notFound: string[];
}

export async function bulkDeleteEntries(ids: string[]): Promise<BulkDeleteResult> {
  const res = await fetch(`${API_URL}/api/knowledge/entries/bulk-delete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ ids }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to delete entries");
  }
  return res.json();
}

export async function enrichEntryApi(id: string): Promise<KnowledgeEntry> {
  const res = await fetch(`${API_URL}/api/knowledge/entries/${id}/enrich`, {
    method: "POST",
    headers: { ...getAuthHeaders() },
  });
  if (!res.ok) {
    if (res.status === 404) throw new KnowledgeEntryNotFoundError();
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to enrich entry");
  }
  const data = await res.json();
  return data.entry;
}

export async function createConnection(input: {
  fromWordId: string;
  toWordId: string;
  connectionType: string;
  note?: string;
}): Promise<KnowledgeConnection> {
  const res = await fetch(`${API_URL}/api/knowledge/connections`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to create connection");
  }
  const data = await res.json();
  return data.connection;
}

export async function deleteConnection(id: string): Promise<void> {
  const res = await fetch(`${API_URL}/api/knowledge/connections/${id}`, {
    method: "DELETE",
    headers: { ...getAuthHeaders() },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to delete connection");
  }
}

export async function fetchLabels(): Promise<string[]> {
  const res = await fetch(`${API_URL}/api/knowledge/labels`);
  if (!res.ok) throw new Error("Failed to fetch labels");
  const data = await res.json();
  return data.labels;
}

export async function fetchLanguages(): Promise<string[]> {
  const res = await fetch(`${API_URL}/api/knowledge/languages`);
  if (!res.ok) throw new Error("Failed to fetch languages");
  const data = await res.json();
  return data.languages;
}

/**
 * Distinct memorization locations across every card (SHAN-485) — the option list
 * for the browse-by-location filter. Deduped case-insensitively server-side.
 */
export async function fetchMemorizationLocations(): Promise<string[]> {
  const res = await fetch(`${API_URL}/api/knowledge/locations`);
  if (!res.ok) throw new Error("Failed to fetch locations");
  const data = await res.json();
  return data.locations;
}

export async function fetchCategories(): Promise<string[]> {
  const res = await fetch(`${API_URL}/api/knowledge/categories`);
  if (!res.ok) throw new Error("Failed to fetch categories");
  const data = await res.json();
  return data.categories;
}

// ---------------------------------------------------------------------------
// SHAN-575: recite
// ---------------------------------------------------------------------------

export interface ReciteCategoryCount {
  category: string;
  /** Your cards in this category that have something to recite. */
  total: number;
  /** Of those, the ones not yet memorized at the deck's location. */
  remaining: number;
}

export interface ReciteDeck {
  /** The saved location, under its canonical name ("MIRRA" comes back "Mirra"). */
  location: { id: string; name: string };
  /** Not memorized at the location (unless includeMemorized), already shuffled. */
  cards: KnowledgeEntry[];
  total: number;
  /** Your cards matching the deck's filters, memorized at the location or not. */
  matched: number;
  categories: ReciteCategoryCount[];
}

/** Narrows a deck the way /knowledge's filters narrow the list. Every field is optional. */
export interface ReciteDeckFilter {
  /** Category names, matched in any casing (categories are stored lowercase). */
  categories?: string[];
  /** The same match as GET /entries?search=. */
  search?: string;
  /** Keeps only cards already memorized at this place. */
  memorizedAt?: string;
  /** Also deals cards already memorized at the deck's location (random picks). */
  includeMemorized?: boolean;
}

export interface ReciteHint {
  kind: "example" | "topics" | "opening" | "shape";
  label: string;
  text: string;
}

interface ReciteVerdict {
  score: number;
  feedback: string;
  judge: "match" | "ai" | "similarity";
}

export type ReciteResult =
  | (ReciteVerdict & { correct: true; memorizedAt: string; entry: KnowledgeEntry })
  | (ReciteVerdict & {
      correct: false;
      hint: ReciteHint | null;
      hintNumber: number;
      hintsTotal: number;
    });

/**
 * `onCard`: the path names one card, so a 404 means that card is gone. The
 * deck's path names none, so a 404 there is an ordinary failure.
 */
async function reciteFetch<T>(path: string, body: unknown, fallback: string, onCard = false): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    if (onCard && res.status === 404) throw new KnowledgeEntryNotFoundError();
    const err = await res.json().catch(() => ({}));
    throw new Error(typeof err.error === "string" ? err.error : fallback);
  }
  return res.json();
}

/**
 * Saves the location if it is new, then returns your cards there, shuffled:
 * the ones not yet memorized at it, narrowed by the filter. Only non-empty
 * filter fields are sent.
 */
export function fetchReciteDeck(location: string, filter: ReciteDeckFilter = {}): Promise<ReciteDeck> {
  const body: Record<string, unknown> = { location };
  const categories = (filter.categories ?? []).map((c) => c.trim()).filter(Boolean);
  if (categories.length) body.categories = categories;
  const search = filter.search?.trim();
  if (search) body.search = search;
  const memorizedAt = filter.memorizedAt?.trim();
  if (memorizedAt) body.memorizedAt = memorizedAt;
  if (filter.includeMemorized) body.includeMemorized = true;
  return reciteFetch("/api/knowledge/recite/deck", body, "Couldn't load your cards");
}

/** Grades one recital. A pass records the location on the card; a miss returns the next hint. */
export async function submitRecital(
  id: string,
  input: { location: string; answer: string; attempt: number }
): Promise<ReciteResult> {
  const result = await reciteFetch<ReciteResult>(
    `/api/knowledge/entries/${id}/recite`,
    input,
    "Couldn't grade that",
    true
  );
  if (result.correct) markKnowledgeStale();
  return result;
}

export interface DanceMark {
  /** The place's canonical name. */
  memorizedAt: string;
  /** False when the card was already memorized there, so nothing changed. */
  added: boolean;
  entry: KnowledgeEntry;
}

/** "Nailed it": records the place on a dance card you own. */
export async function markDanced(id: string, location: string): Promise<DanceMark> {
  const mark = await reciteFetch<DanceMark>(
    `/api/knowledge/entries/${id}/dance`,
    { location },
    "Couldn't save that. Try again.",
    true
  );
  markKnowledgeStale();
  return mark;
}

/** Undo for a dance mark: takes the place back off, under the same row lock as any edit. */
export async function unmarkDanced(id: string, place: string): Promise<KnowledgeEntry> {
  const entry = await updateEntry(id, { removeMemorizationLocations: [place] });
  markKnowledgeStale();
  return entry;
}
