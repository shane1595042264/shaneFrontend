import { getAuthHeaders } from "@/lib/auth-api";
import { API_URL } from "@/lib/api-url";

// The Humor element's joke bank (/api/humor). Every route, reads included,
// needs a signed-in browser session or a PAT with `humor:write`, and every row
// belongs to the caller: someone else's id is a 404, never a 403.

export type HumorPlatform = "youtube" | "instagram" | "bilibili" | "tiktok" | "x" | "other";
/** `bank`: a clip Shane saved. `research`: a trending meme an agent found. */
export type HumorSource = "bank" | "research";
/** `pending` until the watcher pipeline has run on the clip. */
export type HumorStatus = "pending" | "watched" | "failed";

export interface HumorEntry {
  id: string;
  url: string;
  platform: HumorPlatform;
  source: HumorSource;
  title: string | null;
  note: string | null;
  status: HumorStatus;
  summary: string | null;
  tags: string[];
  /** Free-form JSON the watcher writes. Known keys are read in app/humor/page.tsx. */
  analysis: Record<string, unknown> | null;
  /** "YYYY-MM", the month a researched meme was trending. */
  trendMonth: string | null;
  watchedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HumorPage {
  entries: HumorEntry[];
  /** Opaque keyset cursor; send it back verbatim. Null on the last page. */
  nextCursor: string | null;
}

export interface HumorListParams {
  source?: HumorSource;
  status?: HumorStatus;
  q?: string;
  /** 1..200, server default 100. */
  limit?: number;
  cursor?: string | null;
}

export interface HumorCreateInput {
  url: string;
  note?: string | null;
  title?: string | null;
  source?: HumorSource;
  trendMonth?: string | null;
}

/** `url` is not editable: a different link is a different entry. */
export type HumorPatch = Partial<{
  note: string | null;
  title: string | null;
  source: HumorSource;
  trendMonth: string | null;
  status: HumorStatus;
  summary: string | null;
  tags: string[];
  analysis: Record<string, unknown> | null;
  watchedAt: string | null;
}>;

/** How the agent's last pass over a playlist went; null until it has run once. */
export type HumorPlaylistSyncStatus = "ok" | "failed";

/**
 * A playlist or saved collection (/api/humor/playlists). The site only stores
 * it and the agent's report of its last sync: a local agent opens `url`, posts
 * every clip in it through POST /api/humor, then PATCHes the four `lastSync*` /
 * `itemCount` fields. The site never fetches the playlist itself.
 */
export interface HumorPlaylist {
  id: string;
  /** Stored canonical, by normalizePlaylistUrl (an entry's normalizeHumorUrl, no trailing "/" on the path). */
  url: string;
  platform: HumorPlatform;
  title: string | null;
  note: string | null;
  lastSyncedAt: string | null;
  lastSyncStatus: HumorPlaylistSyncStatus | null;
  /** Why the last sync failed, up to 1000 chars. */
  lastSyncError: string | null;
  /** Clips the agent found in the playlist on its last sync. */
  itemCount: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface HumorPlaylistList {
  /** Newest first, at most 200; the route does not page. */
  playlists: HumorPlaylist[];
}

export interface HumorPlaylistCreateInput {
  url: string;
  title?: string | null;
  note?: string | null;
}

/** `url` is not editable, as on an entry: a different link is a different playlist. */
export type HumorPlaylistPatch = Partial<{
  title: string | null;
  note: string | null;
  lastSyncedAt: string | null;
  lastSyncStatus: HumorPlaylistSyncStatus | null;
  lastSyncError: string | null;
  itemCount: number | null;
}>;

/** A non-OK response, carrying the status for callers that branch on it. */
export class HumorApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "HumorApiError";
  }
}

/**
 * The 409 from POST /api/humor: the same link (after the server's URL
 * normalization) is already in the caller's bank. Carries the existing entry's
 * id so the page can take the user to it instead of a dead-end error string.
 * POST /api/humor/playlists answers a repeat the same way, and there `id` is
 * the existing playlist's.
 */
export class DuplicateHumorError extends HumorApiError {
  constructor(
    message: string,
    readonly id: string,
  ) {
    super(message, 409);
    this.name = "DuplicateHumorError";
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}/api/humor${path}`, {
    ...init,
    headers: {
      ...getAuthHeaders(),
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: unknown; id?: unknown };
    // No `{ error }` body (a gateway 502 serves HTML) leaves the message empty,
    // so the caller's humanizeActionError fallback shows instead of a bare "502".
    const message = typeof err.error === "string" ? err.error : "";
    if (res.status === 409 && typeof err.id === "string") {
      throw new DuplicateHumorError(message || "Already in your bank", err.id);
    }
    throw new HumorApiError(message, res.status);
  }
  // DELETE returns 204 with no body.
  if (res.status === 204) return undefined as T;
  return res.json();
}

export function listHumor(params: HumorListParams = {}, signal?: AbortSignal): Promise<HumorPage> {
  const qs = new URLSearchParams();
  if (params.source) qs.set("source", params.source);
  if (params.status) qs.set("status", params.status);
  const q = params.q?.trim();
  if (q) qs.set("q", q);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  const query = qs.toString();
  return api<HumorPage>(query ? `?${query}` : "", { cache: "no-store", signal });
}

/** Null when the entry does not exist or is not the caller's (both are a 404). */
export async function getHumorEntry(id: string): Promise<HumorEntry | null> {
  try {
    return await api<HumorEntry>(`/${encodeURIComponent(id)}`, { cache: "no-store" });
  } catch (e) {
    if (e instanceof HumorApiError && e.status === 404) return null;
    throw e;
  }
}

/** 201 with the new entry, status `pending`. Throws DuplicateHumorError on a 409. */
export const createHumorEntry = (input: HumorCreateInput) =>
  api<HumorEntry>("", { method: "POST", body: JSON.stringify(input) });

export const updateHumorEntry = (id: string, patch: HumorPatch) =>
  api<HumorEntry>(`/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });

export const deleteHumorEntry = (id: string) =>
  api<void>(`/${encodeURIComponent(id)}`, { method: "DELETE" });

// ---- Playlists ----

export function listHumorPlaylists(signal?: AbortSignal): Promise<HumorPlaylistList> {
  return api<HumorPlaylistList>("/playlists", { cache: "no-store", signal });
}

/** 201 with the new playlist, never synced. Throws DuplicateHumorError (the existing playlist's id) on a 409. */
export const createHumorPlaylist = (input: HumorPlaylistCreateInput) =>
  api<HumorPlaylist>("/playlists", { method: "POST", body: JSON.stringify(input) });

export const updateHumorPlaylist = (id: string, patch: HumorPlaylistPatch) =>
  api<HumorPlaylist>(`/playlists/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });

/** 204. The clips the playlist brought into the bank stay there. */
export const deleteHumorPlaylist = (id: string) =>
  api<void>(`/playlists/${encodeURIComponent(id)}`, { method: "DELETE" });

// ---- Canonical clip URL, v2 ----
//
// A line-for-line port of shaneBackend/src/modules/humor/url.ts
// (normalizeHumorUrl, normalizePlaylistUrl, and platformForUrl as
// detectHumorPlatform). The contract
// requires identical results on both sides, so the add form's platform badge
// and its "Already in your bank" hint agree with the platform the server
// derives and the url it stores and 409s on. Port changes from that file; do
// not reinterpret them. The `url` and `platform` on an entry are always the
// server's answer, not this copy's.
//
// The same clip reaches the bank in many spellings: every share adds its own
// `?igsh=` / `?si=` / `?_t=`, Instagram's saved-collection page links
// `/<user>/reel/<code>/`, and youtu.be, m.*, mobile.* and twitter.com are
// aliases. normalizeHumorUrl rewrites a known platform's link to one https form
// that keeps only what picks the clip. A link on any other host only loses the
// generic tracking parameters. A playlist link is stored through
// normalizePlaylistUrl: the same, plus no trailing "/" on the path.

type KnownPlatform = Exclude<HumorPlatform, "other">;

// Hosts after lowercasing and stripping a leading "www.". A Map, not an object
// literal: a host such as "constructor" must not find Object.prototype.
const PLATFORM_HOSTS = new Map<string, KnownPlatform>([
  ["youtube.com", "youtube"],
  ["m.youtube.com", "youtube"],
  ["music.youtube.com", "youtube"],
  ["youtu.be", "youtube"],
  ["instagram.com", "instagram"],
  ["m.instagram.com", "instagram"],
  ["bilibili.com", "bilibili"],
  ["m.bilibili.com", "bilibili"],
  ["b23.tv", "bilibili"],
  ["tiktok.com", "tiktok"],
  ["m.tiktok.com", "tiktok"],
  ["vm.tiktok.com", "tiktok"],
  ["vt.tiktok.com", "tiktok"],
  ["x.com", "x"],
  ["twitter.com", "x"],
  ["mobile.twitter.com", "x"],
  ["mobile.x.com", "x"],
]);

// Query parameters a share sheet or a tracker adds, compared lowercase, plus
// any utm_*. This is the whole query filter for "other" hosts and for
// Bilibili's non-video pages; the platform forms below keep an explicit list
// instead and drop everything else.
const TRACKING_PARAMS = new Set([
  "igsh",
  "igshid",
  "si",
  "feature",
  "spm_id_from",
  "share_source",
  "share_medium",
  "vd_source",
  "is_from_webapp",
  "sender_device",
  "fbclid",
  "gclid",
]);

// YouTube video ids and Instagram shortcodes. Checking the charset keeps a
// stray "&" or "=" in a path segment out of a rebuilt query string.
const CLIP_ID = /^[A-Za-z0-9_-]+$/;

// Instagram first path segments that are routes, not usernames: /share/reel/<token>/
// is a share link whose token is not the shortcode, and /stories/<user>/<id>/
// would read a user named "p" or "reel" as a clip. Compared lowercase.
const INSTAGRAM_ROUTES = new Set(["share", "stories", "explore"]);

interface QueryParam {
  /** The decoded name, for matching. */
  name: string;
  /** The value exactly as written (still percent-encoded); "" if none. */
  value: string;
  /** The whole `name=value` pair exactly as written. */
  pair: string;
}

// One leading "www." goes, as the contract says, but never the whole host:
// "www." alone stays, or the stored url would have no host and not parse.
function hostKey(hostname: string): string {
  const host = hostname.toLowerCase();
  return host.startsWith("www.") && host.length > 4 ? host.slice(4) : host;
}

// "|" and "^" are the path characters URL parsers disagree on: Chrome encodes
// "|" and Bun does not, Bun and Chrome encode "^" and Node does not. Encoding
// both here gives one spelling whichever parser (or the browser's href) saw
// the link first.
function canonicalPath(pathname: string): string {
  return pathname.replace(/\|/g, "%7C").replace(/\^/g, "%5E");
}

function decodeName(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return raw;
  }
}

// Split as raw `key=value` pairs, not through URLSearchParams, so whatever is
// kept keeps its original spelling and encoding.
function parseQuery(search: string): QueryParam[] {
  return search
    .replace(/^\?/, "")
    .split("&")
    .filter((pair) => pair.length > 0)
    .map((pair) => {
      const eq = pair.indexOf("=");
      return {
        name: decodeName(eq === -1 ? pair : pair.slice(0, eq)),
        value: eq === -1 ? "" : pair.slice(eq + 1),
        pair,
      };
    });
}

function isTrackingParam(name: string): boolean {
  const key = name.toLowerCase();
  return TRACKING_PARAMS.has(key) || key.startsWith("utm_");
}

/** The first non-empty value of `name` (matched exactly), as written; null if none. */
function firstValue(params: QueryParam[], name: string): string | null {
  for (const param of params) {
    if (param.name === name && param.value !== "") return param.value;
  }
  return null;
}

/** `?a=1&b=2` from the entries that have a value, in the order given; "" if none do. */
function buildQuery(entries: Array<[string, string | null]>): string {
  const pairs = entries.flatMap(([name, value]) => (value === null ? [] : [`${name}=${value}`]));
  return pairs.length ? `?${pairs.join("&")}` : "";
}

/** The query without the generic tracking params; kept pairs in their original order and spelling. */
function genericQuery(params: QueryParam[]): string {
  const kept = params.filter((param) => !isTrackingParam(param.name)).map((param) => param.pair);
  return kept.length ? `?${kept.join("&")}` : "";
}

function trimTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, "");
}

/** The segment of a `/<segment>` or `/<segment>/` path, else null. */
function soleSegment(path: string): string | null {
  const match = /^\/([^/]+)\/*$/.exec(path);
  return match ? match[1] : null;
}

// A link shaped like a clip but with no usable id (youtu.be/ with nothing
// after it, /watch without v, a short link with no code) is not a clip: it
// takes its platform's "any other path" rule, like a channel page would.

function youtubeForm(host: string, path: string, params: QueryParam[]): string {
  const list = firstValue(params, "list");
  const t = firstValue(params, "t") ?? firstValue(params, "start");
  const watch = (id: string) => `https://youtube.com/watch${buildQuery([["v", id], ["list", list], ["t", t]])}`;

  if (host === "youtu.be") {
    const id = soleSegment(path);
    if (id !== null && CLIP_ID.test(id)) return watch(id);
  }
  // youtu.be falls through to the youtube.com paths too: its "any other path"
  // output is a youtube.com link, which must normalize to itself.
  if (/^\/watch\/*$/.test(path)) {
    const id = firstValue(params, "v");
    if (id !== null && CLIP_ID.test(id)) return watch(id);
  }
  const video = /^\/(shorts|live|embed)\/([^/]+)\/*$/.exec(path);
  // /embed/videoseries?list= is a playlist player, not a video.
  if (video && CLIP_ID.test(video[2]) && !(video[1] === "embed" && video[2] === "videoseries")) {
    if (video[1] === "shorts") {
      return `https://youtube.com/shorts/${video[2]}${buildQuery([["list", list], ["t", t]])}`;
    }
    return watch(video[2]);
  }
  // A channel, @handle, playlist or any other page: only the playlist survives.
  return `https://youtube.com${trimTrailingSlashes(path)}${buildQuery([["list", list]])}`;
}

// /reel/<c>, /reels/<c>, /tv/<c>, /p/<c>, each optionally behind a username
// segment (the saved-collection page links /<user>/reel/<c>/).
function instagramForm(path: string): string {
  const match = /^\/(?:([^/]+)\/)?(reel|reels|tv|p)\/([^/]+)\/*$/.exec(path);
  const user = match?.[1];
  if (match && CLIP_ID.test(match[3]) && !(user !== undefined && INSTAGRAM_ROUTES.has(user.toLowerCase()))) {
    return `https://instagram.com/${match[2] === "p" ? "p" : "reel"}/${match[3]}/`;
  }
  return `https://instagram.com${path}`;
}

function tiktokForm(host: string, path: string): string {
  if (host === "vm.tiktok.com" || host === "vt.tiktok.com") {
    const code = soleSegment(path);
    if (code !== null) return `https://${host}/${code}/`;
  }
  const match = /^\/(@[^/]+)\/(video|photo)\/([^/]+)\/*$/.exec(path);
  if (match) return `https://tiktok.com/${match[1]}/${match[2]}/${match[3]}`;
  return `https://tiktok.com${path}`;
}

function xForm(path: string): string {
  // Anything after the status id (/photo/1, /video/1, /analytics) is cut.
  const match = /^\/([^/]+)\/status\/([^/]+)/.exec(path);
  if (match) return `https://x.com/${match[1]}/status/${match[2]}`;
  return `https://x.com${trimTrailingSlashes(path)}`;
}

function bilibiliForm(host: string, path: string, params: QueryParam[]): string {
  if (host === "b23.tv") {
    // No code: b23.tv is not one of the hosts that become bilibili.com, so
    // "any other path" keeps it.
    const code = soleSegment(path);
    return code === null ? `https://b23.tv${path}${genericQuery(params)}` : `https://b23.tv/${code}`;
  }
  const video = /^\/video\/(BV[0-9A-Za-z]+|av[0-9]+)\/*$/i.exec(path);
  if (video) {
    const query = buildQuery([
      ["p", firstValue(params, "p")],
      ["t", firstValue(params, "t")],
    ]);
    return `https://bilibili.com/video/${video[1]}${query}`;
  }
  return `https://bilibili.com${path}${genericQuery(params)}`;
}

function platformForm(platform: KnownPlatform, host: string, path: string, params: QueryParam[]): string {
  switch (platform) {
    case "youtube":
      return youtubeForm(host, path, params);
    case "instagram":
      return instagramForm(path);
    case "tiktok":
      return tiktokForm(host, path);
    case "x":
      return xForm(path);
    case "bilibili":
      return bilibiliForm(host, path, params);
  }
}

/**
 * The stored form of a clip link. Always: trimmed, host lowercased without
 * a leading "www.", no credentials, no "#fragment".
 *
 * - Known platform: the platform's canonical https form, no port (the
 *   per-platform rules are in the backend's modules/humor/CLAUDE.md and the
 *   docs page).
 * - Any other host: the original scheme, host, port and path, the query
 *   minus the generic tracking params (kept pairs in their original order and
 *   spelling), an emptied "?" removed.
 *
 * The path is the parsed one (`new URL(...).pathname`), so a non-ASCII path
 * comes back percent-encoded, and "|" and "^" in it always do. Anything
 * `new URL` rejects throws; the add form only passes what
 * normalizeClipUrlInput accepted.
 */
export function normalizeHumorUrl(raw: string): string {
  const url = new URL(raw.trim());
  const host = hostKey(url.hostname);
  const path = canonicalPath(url.pathname);
  const params = parseQuery(url.search);
  const platform = PLATFORM_HOSTS.get(host);
  if (platform === undefined) {
    const port = url.port ? `:${url.port}` : "";
    return `${url.protocol}//${host}${port}${path}${genericQuery(params)}`;
  }
  return platformForm(platform, host, path, params);
}

/**
 * The stored form of a playlist link: normalizeHumorUrl, then every trailing
 * "/" of the path removed. The query is never touched, and neither is the
 * "//" or the host: only slashes after the host go, so "https://instagram.com/"
 * becomes "https://instagram.com" and a lone "www." host stays.
 *
 * The clip contract keeps the trailing slash on most "other paths" (an
 * Instagram saved collection, a TikTok or Bilibili page, any other host),
 * which for a playlist meant the same list pasted from two share sheets
 * (`.../17906349777035052/?igsh=x` and `.../17906349777035052`) was two rows.
 * Clips keep normalizeHumorUrl exactly.
 *
 * Every output is a fixed point and keeps normalizeHumorUrl's platform (the
 * host is not touched), with normalizeHumorUrl's one exception: a host with
 * two leading "www." labels loses one per pass. Never throws: a string
 * `new URL` rejects (which normalizeHumorUrl throws on) comes back trimmed and
 * otherwise as given, still a fixed point. The playlists panel only passes
 * what normalizeClipUrlInput accepted, so it never sees one.
 */
export function normalizePlaylistUrl(raw: string): string {
  let url: string;
  try {
    url = normalizeHumorUrl(raw);
  } catch {
    return raw.trim();
  }
  // normalizeHumorUrl always gives `<scheme>//<host>[:<port>]<path>[?<query>]`
  // with no "#fragment". The host and port hold no "/" or "?", and a "?" in
  // the path is always percent-encoded, so the first "?" starts the query and
  // the first "/" after the "//" starts the path.
  const queryAt = url.indexOf("?");
  const head = queryAt === -1 ? url : url.slice(0, queryAt);
  const query = queryAt === -1 ? "" : url.slice(queryAt);
  const authorityAt = head.indexOf("//");
  const pathAt = authorityAt === -1 ? -1 : head.indexOf("/", authorityAt + 2);
  if (pathAt === -1) return url;
  return `${head.slice(0, pathAt)}${trimTrailingSlashes(head.slice(pathAt))}${query}`;
}

/**
 * The platform a link is from, by host (the backend's platformForUrl), for the
 * add form's live badge. Anything unlisted is "other".
 */
export function detectHumorPlatform(raw: string): HumorPlatform {
  let hostname: string;
  try {
    hostname = new URL(raw.trim()).hostname;
  } catch {
    return "other";
  }
  return PLATFORM_HOSTS.get(hostKey(hostname)) ?? "other";
}

// ---- Input helpers for the add form ----

/** The longest URL the server stores. */
export const HUMOR_URL_MAX = 2048;

/**
 * Turns what was typed or pasted into an http(s) URL, or null. A bare
 * `youtu.be/abc` gets `https://` in front; any other scheme is refused, the
 * same as the server's httpUrlSchema.
 */
export function normalizeClipUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed.replace(/^\/\//, "")}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".")) return null;
    return u.href;
  } catch {
    return null;
  }
}

/**
 * The first http(s) link inside pasted share text. Instagram, TikTok and
 * Bilibili all copy a caption around the link ("【title】 https://b23.tv/x"),
 * so the CJK brackets and full-width punctuation end a match, as does
 * sentence punctuation trailing the link.
 */
export function extractFirstUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"'　-〿！-～]+/i);
  if (!match) return null;
  return match[0].replace(/[.,;:!?)\]]+$/, "");
}
