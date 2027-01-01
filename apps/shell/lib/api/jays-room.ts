import { API_URL } from "@/lib/api-url";

/** What is stored, without the document: its size in bytes, its hash and when it was put there. */
export interface PageStamp {
  size: number;
  sha256: string;
  updatedAt: string;
}

export class JaysRoomError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "JaysRoomError";
  }
}

// The token is the caller's, so that an answer can be matched to the session
// that asked for it.
async function ask<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}/api/jays-room${path}`, {
    ...init,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) {
    throw new JaysRoomError(typeof body?.error === "string" ? body.error : "", res.status);
  }
  return body.page;
}

export const checkPage = (token: string) => ask<PageStamp | null>(token, "/check");

export const readPage = (token: string) => ask<(PageStamp & { html: string }) | null>(token, "");

export function replacePage(token: string, file: File, sha256: string): Promise<PageStamp> {
  const form = new FormData();
  form.set("file", file);
  form.set("sha256", sha256);
  return ask(token, "", { method: "PUT", body: form });
}
