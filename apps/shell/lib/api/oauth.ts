// The consent step of MCP connector sign-in (backend modules/oauth). An MCP
// client such as Claude sends the owner to /oauth/authorize?<OAuth query>;
// the page asks the backend what is being requested, the owner signs in with
// Google and answers, and the backend hands back where to send the browser.

import { API_URL } from "@/lib/api-url";
import { getAuthHeaders } from "@/lib/auth-api";

/** The OAuth parameters the page passes through untouched. */
export const AUTHORIZE_PARAMS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "scope",
  "state",
  "resource",
] as const;

export type AuthorizeQuery = Partial<Record<(typeof AUTHORIZE_PARAMS)[number], string>>;

export interface AuthorizeRequest {
  client: { name: string | null; redirectHost: string };
  scopes: string[];
}

/** An error from the backend. `redirectTo` is set only when the client's own redirect is known good. */
export class AuthorizeError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly redirectTo: string | null,
  ) {
    super(message);
  }
}

export function pickAuthorizeQuery(params: URLSearchParams): AuthorizeQuery {
  const out: AuthorizeQuery = {};
  for (const k of AUTHORIZE_PARAMS) {
    const v = params.get(k);
    if (v !== null) out[k] = v;
  }
  return out;
}

async function readError(res: Response): Promise<AuthorizeError> {
  const body = (await res.json().catch(() => null)) as {
    error?: string;
    error_description?: string;
    redirect_to?: string | null;
  } | null;
  return new AuthorizeError(
    body?.error_description ?? `Request failed (${res.status})`,
    body?.error ?? "server_error",
    body?.redirect_to ?? null,
  );
}

export async function describeAuthorize(query: AuthorizeQuery): Promise<AuthorizeRequest> {
  const qs = new URLSearchParams(query as Record<string, string>).toString();
  const res = await fetch(`${API_URL}/api/oauth/authorize?${qs}`);
  if (!res.ok) throw await readError(res);
  return res.json();
}

/** Returns the URL to send the browser to: the client's redirect with a code, or with access_denied. */
export async function answerAuthorize(query: AuthorizeQuery, decision: "allow" | "deny"): Promise<string> {
  const res = await fetch(`${API_URL}/api/oauth/authorize`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ ...query, decision }),
  });
  if (!res.ok) throw await readError(res);
  const body = (await res.json()) as { redirect_to: string };
  return body.redirect_to;
}
