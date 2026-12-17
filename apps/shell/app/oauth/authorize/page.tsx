"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AuthGate } from "@/components/auth-gate";
import { SCOPE_OPTIONS } from "@/components/settings/mint-token-dialog";
import { useAuth } from "@/lib/auth-context";
import {
  answerAuthorize,
  AuthorizeError,
  describeAuthorize,
  pickAuthorizeQuery,
  type AuthorizeQuery,
  type AuthorizeRequest,
} from "@/lib/api/oauth";

const SCOPE_TEXT = new Map<string, string>(SCOPE_OPTIONS.map((s) => [s.value, s.description]));

type State =
  | { kind: "loading" }
  | { kind: "ready"; req: AuthorizeRequest }
  | { kind: "leaving"; to: string; approved: boolean }
  | { kind: "error"; message: string };

function Consent({ query, req, onLeave, onError }: {
  query: AuthorizeQuery;
  req: AuthorizeRequest;
  onLeave: (to: string, approved: boolean) => void;
  onError: (message: string) => void;
}) {
  const { user, logout } = useAuth();
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const name = req.client.name || "An app";

  async function answer(decision: "allow" | "deny") {
    setBusy(decision);
    try {
      onLeave(await answerAuthorize(query, decision), decision === "allow");
    } catch (err) {
      if (err instanceof AuthorizeError && err.redirectTo) onLeave(err.redirectTo, false);
      else onError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">Connect {name}</h1>
        <p className="text-gray-400 text-sm">
          <span className="text-gray-200">{name}</span> wants to use your shanejli.com account through MCP. It
          will be sent back to <span className="font-mono text-gray-200">{req.client.redirectHost}</span>.
        </p>
      </div>

      <div className="rounded-lg border border-white/10 p-4 text-sm">
        <p className="text-gray-400 mb-2">It acts as you through the site&apos;s API, with these permissions:</p>
        <ul className="list-disc pl-5 space-y-1 text-gray-200">
          {req.scopes.map((s) => (
            <li key={s}>{SCOPE_TEXT.get(s) ?? s}</li>
          ))}
        </ul>
      </div>

      <p className="text-gray-400 text-xs">
        Signed in as <span className="text-gray-200">{user?.email}</span>.{" "}
        <button type="button" onClick={logout} className="underline hover:text-white">
          Not you?
        </button>{" "}
        You can disconnect it any time by revoking its token in Settings → API tokens.
      </p>

      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => answer("allow")}
          className="rounded-full bg-white px-5 py-2 text-sm font-medium text-black transition hover:bg-gray-200 disabled:opacity-50"
        >
          {busy === "allow" ? "Connecting…" : "Allow"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => answer("deny")}
          className="rounded-full px-5 py-2 text-sm font-medium text-gray-300 ring-1 ring-white/20 transition hover:text-white disabled:opacity-50"
        >
          {busy === "deny" ? "Cancelling…" : "Deny"}
        </button>
      </div>
    </div>
  );
}

function AuthorizeBody() {
  const params = useSearchParams();
  const query = useMemo(() => pickAuthorizeQuery(new URLSearchParams(params.toString())), [params]);
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    describeAuthorize(query)
      .then((req) => live && setState({ kind: "ready", req }))
      .catch((err: unknown) => {
        if (!live) return;
        // Past the redirect check the client is told, not the visitor: send
        // the browser back with the error, as OAuth asks.
        if (err instanceof AuthorizeError && err.redirectTo) {
          setState({ kind: "leaving", to: err.redirectTo, approved: false });
        } else {
          setState({ kind: "error", message: err instanceof Error ? err.message : "This sign-in link is not valid." });
        }
      });
    return () => {
      live = false;
    };
  }, [query]);

  useEffect(() => {
    if (state.kind === "leaving") window.location.assign(state.to);
  }, [state]);

  if (state.kind === "loading") {
    return (
      <p className="text-gray-400 text-sm" role="status">
        Checking the request…
      </p>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="space-y-2" role="alert">
        <h1 className="text-2xl font-bold">Can't connect</h1>
        <p className="text-red-400 text-sm">{state.message}</p>
        <p className="text-gray-400 text-sm">Start the connection again from the app you were using.</p>
      </div>
    );
  }
  if (state.kind === "leaving") {
    return (
      <div className="space-y-2" role="status">
        <h1 className="text-2xl font-bold">{state.approved ? "Connected" : "Returning…"}</h1>
        <p className="text-gray-400 text-sm">
          {state.approved ? "Taking you back to finish connecting." : "Taking you back to the app."}
        </p>
      </div>
    );
  }
  return (
    <AuthGate>
      <Consent
        query={query}
        req={state.req}
        onLeave={(to, approved) => setState({ kind: "leaving", to, approved })}
        onError={(message) => setState({ kind: "error", message })}
      />
    </AuthGate>
  );
}

export default function OAuthAuthorizePage() {
  return (
    <div className="mx-auto max-w-lg px-6 py-16">
      <Suspense fallback={null}>
        <AuthorizeBody />
      </Suspense>
    </div>
  );
}
