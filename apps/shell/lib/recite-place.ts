/**
 * Where this device last recited, so Recite and "Pick one at random" from
 * /knowledge, and the bare /knowledge/recite, can skip "Where are you?"
 * mid-sitting and go straight to a card, or to the What step.
 *
 * Kept per device on purpose: the account-wide practice_locations.last_used_at
 * is also bumped by marking a place by hand and by practice sessions on other
 * devices, so it can't say where you are now (Where only offers it, as "Still
 * at X?"). The window is three hours: a class and the practice after it at the
 * same studio share one place without asking twice, while a place older than
 * that is asked about again, because a wrong place recorded without a word is
 * worse than one tap. The window slides: every deck, pass or dance mark renews
 * it.
 */

const KEY = "knowledge.recite.place";
const FRESH_MS = 3 * 60 * 60 * 1000;
/** A clock that moved back a little shouldn't throw the place away. */
const SKEW_MS = 60 * 1000;
const MAX_NAME_LEN = 120;

interface StoredPlace {
  userId: string;
  name: string;
  at: number;
}

/** The place this device recited at in the last three hours, for this user, or null. */
export function freshPlace(userId: string, now: number = Date.now()): string | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<StoredPlace> | null;
    if (!v || typeof v !== "object") return null;
    if (v.userId !== userId || typeof v.name !== "string" || typeof v.at !== "number") return null;
    const name = v.name.trim();
    if (!name || name.length > MAX_NAME_LEN) return null;
    const age = now - v.at;
    if (!Number.isFinite(age) || age < -SKEW_MS || age >= FRESH_MS) return null;
    return name;
  } catch {
    return null;
  }
}

/** Records (or renews) the place, under its canonical name from the server. */
export function rememberPlace(userId: string, name: string, now: number = Date.now()): void {
  const trimmed = name.trim();
  if (!userId || !trimmed || trimmed.length > MAX_NAME_LEN) return;
  try {
    const value: StoredPlace = { userId, name: trimmed, at: now };
    window.localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // Private mode or a full quota: the place question just comes back.
  }
}

// "Where are you?" lists your places once they load. How many it listed last
// time on this device lets its placeholder hold about the room the list will
// take, so the field under the list doesn't drop when the places arrive.
const COUNT_KEY = "knowledge.recite.placeCount";
const MAX_COUNT = 1000;

/** How many places Where listed last time on this device, for this user, or null if it never has. */
export function lastPlaceCount(userId: string): number | null {
  try {
    const raw = window.localStorage.getItem(COUNT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { userId?: unknown; count?: unknown } | null;
    if (!v || typeof v !== "object" || v.userId !== userId) return null;
    const { count } = v;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > MAX_COUNT) return null;
    return count;
  } catch {
    return null;
  }
}

export function rememberPlaceCount(userId: string, count: number): void {
  if (!userId || !Number.isInteger(count) || count < 0) return;
  try {
    window.localStorage.setItem(COUNT_KEY, JSON.stringify({ userId, count: Math.min(count, MAX_COUNT) }));
  } catch {
    // Storage blocked: the placeholder falls back to its usual shape.
  }
}
