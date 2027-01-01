// How /jays-room shows its document. The document is trusted less than an
// uploaded trip: it runs its own script, so the frame is built as if somebody
// hostile had written it. lib/private-frame-guard.ts fails the build if any of
// this is loosened. No imports, so that the guard can load it.

/** Scripts and nothing else: no same origin, pop-ups, forms, modals, downloads or top navigation. */
export const FRAME_SANDBOX = "allow-scripts";

/** The one permission it is handed. */
export const FRAME_ALLOW = "clipboard-write";

/** What the document may load, in the document itself. */
export const DOCUMENT_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/**
 * What the page around it may frame. A sandboxed document can still send its
 * own frame to another address, with anything it likes in the query, and no
 * policy inside the document can forbid that. The page that holds the frame
 * can. The hosts are the ones the rest of the site frames, because the policy
 * stays for as long as the tab does: sign-in, reference videos, bank linking.
 */
export const HOLDER_POLICY =
  "frame-src https://accounts.google.com https://www.youtube-nocookie.com https://cdn.plaid.com";

const POLICY_TAG = `<meta http-equiv="Content-Security-Policy" content="${DOCUMENT_POLICY}">`;

/**
 * The document with its policy in front of everything that could run. Right
 * after the doctype when the document opens with one, which keeps it in
 * standards mode; otherwise first. Only whitespace the HTML parser itself skips
 * may come before the doctype: behind anything else the tag would land in the
 * body, where a policy is ignored.
 */
export function framedDocument(html: string): string {
  const text = html.replace(/^\uFEFF/, "");
  const doctype = /^[\t\n\f\r ]*<!doctype[^>]*>/i.exec(text)?.[0] ?? "";
  return doctype + POLICY_TAG + text.slice(doctype.length);
}
