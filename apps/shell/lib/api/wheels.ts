import { getAuthHeaders } from "@/lib/auth-api";
import { API_URL } from "@/lib/api-url";

/** A saved wheel (GET /api/wheels). */
export interface WheelTemplate {
  id: string;
  name: string;
  entries: string[];
  createdAt: string;
  updatedAt: string;
}

// Bounds the backend enforces (modules/wheels/routes.ts); the inputs use them
// as maxLength so a 400 is never the first the user hears of a limit.
export const WHEEL_NAME_MAX = 100;
export const WHEEL_ENTRY_MAX = 200;
export const WHEEL_ENTRIES_MAX = 100;

/** A non-OK response, carrying the status for callers that branch on it. */
export class WheelApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "WheelApiError";
  }
}

/** 409: the caller already has a wheel with this name (any case). */
export class DuplicateWheelError extends WheelApiError {
  constructor(
    message: string,
    readonly id: string,
  ) {
    super(message, 409);
    this.name = "DuplicateWheelError";
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}/api/wheels${path}`, {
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
      throw new DuplicateWheelError(message || "You already have a wheel with this name", err.id);
    }
    throw new WheelApiError(message, res.status);
  }
  // DELETE returns 204 with no body.
  if (res.status === 204) return undefined as T;
  return res.json();
}

/** The caller's saved wheels, most recently saved first. */
export const listWheels = () =>
  api<{ templates: WheelTemplate[] }>("").then((r) => r.templates);

/** 201 with the new wheel. Throws DuplicateWheelError on a name clash. */
export const createWheel = (input: { name: string; entries: string[] }) =>
  api<WheelTemplate>("", { method: "POST", body: JSON.stringify(input) });

/** Rename and/or replace the entries. Throws DuplicateWheelError on a rename clash. */
export const updateWheel = (id: string, patch: { name?: string; entries?: string[] }) =>
  api<WheelTemplate>(`/${id}`, { method: "PATCH", body: JSON.stringify(patch) });

export const deleteWheel = (id: string) => api<void>(`/${id}`, { method: "DELETE" });
