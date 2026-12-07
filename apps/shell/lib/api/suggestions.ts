// apps/shell/lib/api/suggestions.ts
import { getAuthHeaders } from "@/lib/auth-api";
import { revalidateJournalEntry } from "@/lib/journal-revalidate";
import { API_URL } from "@/lib/api-url";

export interface SuggestionProposer {
  id: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface Suggestion {
  id: string;
  entryId: string;
  proposerId: string;
  proposer: SuggestionProposer | null;
  baseVersionId: string;
  /**
   * versionNum of `baseVersionId`. Only `GET /suggestions/:id` populates it
   * (SHAN-461) — the list endpoint does not — so it is optional. It exists so
   * the detail page can fetch that one version's body instead of downloading
   * the whole version history to look the row up by id.
   */
  baseVersionNum?: number | null;
  proposedContent: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  decidedBy: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InboxItem {
  suggestion: Suggestion;
  entry: {
    id: string;
    date: string;
    authorId: string;
    status: string;
    editCount: number;
    pendingSuggestionCount: number;
    currentVersionId: string | null;
    createdAt: string;
    updatedAt: string;
  };
}

export async function createSuggestion(date: string, baseVersionNum: number, content: string) {
  const res = await fetch(`${API_URL}/api/journal/entries/${date}/suggestions`, {
    method: "POST",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ base_version_num: baseVersionNum, proposed_content: content }),
  });
  if (res.status === 403) throw new Error("CANNOT_SUGGEST_OWN");
  // SHAN-771: a proposal identical to its base version files nothing.
  if (res.status === 422) throw new Error("SUGGESTION_UNCHANGED");
  if (!res.ok) throw new Error("Failed to create suggestion");
  return (await res.json()).suggestion as Suggestion;
}

export async function listSuggestions(date: string, status?: string): Promise<Suggestion[]> {
  const qs = status ? `?status=${status}` : "";
  const res = await fetch(`${API_URL}/api/journal/entries/${date}/suggestions${qs}`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error("Failed to list suggestions");
  return (await res.json()).suggestions;
}

/**
 * null means the suggestion does not exist: a 404, or a 400 for an id that is
 * not a uuid. Anything else throws, so a failed load is never reported as
 * "not found" (SHAN-634).
 */
export async function getSuggestion(id: string): Promise<Suggestion | null> {
  const res = await fetch(`${API_URL}/api/journal/suggestions/${id}`, {
    headers: getAuthHeaders(),
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error("Failed to fetch suggestion");
  return (await res.json()).suggestion;
}

/**
 * `ifMatch` goes out as X-If-Match, not If-Match — see revertEntry in
 * lib/api/journal.ts for why (SHAN-489). A real If-Match from the browser is
 * turned into a 412 by Vercel's edge after the approve has already committed.
 */
export async function approveSuggestion(id: string, ifMatch: number, date: string) {
  const res = await fetch(`${API_URL}/api/journal/suggestions/${id}/approve`, {
    method: "PATCH",
    headers: { ...getAuthHeaders(), "X-If-Match": String(ifMatch) },
  });
  if (res.status === 409) {
    const body = await res.json().catch(() => ({}));
    const e = new Error("VERSION_CONFLICT");
    (e as any).currentVersionNum = body.currentVersionNum;
    throw e;
  }
  if (!res.ok) throw new Error("Failed to approve");
  const json = (await res.json()) as { versionNum: number; versionId: string };
  await revalidateJournalEntry(date).catch(() => {});
  return json;
}

export async function rejectSuggestion(id: string, reason: string | undefined, date: string) {
  const res = await fetch(`${API_URL}/api/journal/suggestions/${id}/reject`, {
    method: "PATCH",
    headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
  });
  if (!res.ok) throw new Error("Failed to reject");
  const suggestion = (await res.json()).suggestion as Suggestion;
  await revalidateJournalEntry(date).catch(() => {});
  return suggestion;
}

export async function withdrawSuggestion(id: string, date: string) {
  const res = await fetch(`${API_URL}/api/journal/suggestions/${id}/withdraw`, {
    method: "PATCH",
    headers: getAuthHeaders(),
  });
  // SHAN-536: the route answered 403 for every failure until now, so there was
  // nothing here worth branching on. It separates them, and 409 is the one a
  // human can act on: the author approved or rejected the suggestion while this
  // dialog was open, so the right response is to say so and re-read, not to
  // offer a retry that can never succeed.
  if (res.status === 409) {
    const body = await res.json().catch(() => ({}));
    const e = new Error("ALREADY_DECIDED");
    (e as any).currentStatus = body.currentStatus;
    throw e;
  }
  if (!res.ok) throw new Error("Failed to withdraw");
  const suggestion = (await res.json()).suggestion as Suggestion;
  await revalidateJournalEntry(date).catch(() => {});
  return suggestion;
}

export async function fetchInbox(): Promise<InboxItem[]> {
  const res = await fetch(`${API_URL}/api/journal/inbox`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error("Failed to fetch inbox");
  return (await res.json()).items;
}
