/**
 * GET /art-desk/page/<commit>/<file>: the art desk's own page, straight from mayorly-assets (desk/ on
 * main), for the frame art-desk.tsx shows while no desk runs on this computer. One build: the desk on a
 * computer serves the very same files, so the site can never show less than it does.
 *
 * Only the commit main is at is served. Any other would do as an address on GitHub, a stranger's fork
 * included, and this is our domain. And what is served runs walled off: the sandbox header gives it an
 * origin of its own, with no way to the site's sign-in or storage, and it may talk to GitHub's raw files
 * and nobody else.
 */
import { BACKEND_ORIGIN } from "@/lib/api-url";

const RAW = "https://raw.githubusercontent.com/shane1595042264/mayorly-assets";
const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
};
const POLICY = [
  "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox",
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://raw.githubusercontent.com",
  "connect-src https://raw.githubusercontent.com",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

/** Commits main was at while this instance ran: a page opened just before a push still gets all its files. */
const seen = new Set<string>();

async function isMain(sha: string) {
  if (seen.has(sha)) return true;
  const res = await fetch(`${BACKEND_ORIGIN}/api/art-desk/heads`, { cache: "no-store" }).catch(() => null);
  const head = res?.ok ? ((await res.json()) as { main?: { sha?: string } | null }).main?.sha : null;
  if (head) seen.add(head);
  return head === sha;
}

const no = (status: number, why: string) =>
  new Response(`${why}\n`, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export async function GET(_: Request, { params }: { params: Promise<{ sha: string; file: string }> }) {
  const { sha, file } = await params;
  const type = /^[\w-]+\.(html|css|js)$/.exec(file)?.[1];
  if (!type || !/^[0-9a-f]{40}$/.test(sha)) return no(404, "There is no such file.");
  if (!(await isMain(sha))) return no(404, "The art desk has moved on. Reload the page.");
  const res = await fetch(`${RAW}/${sha}/desk/${file}`, { cache: "force-cache" }).catch(() => null);
  if (!res?.ok) return no(res?.status === 404 ? 404 : 502, "GitHub did not give the file.");
  return new Response(await res.text(), {
    headers: {
      "content-type": TYPES[type],
      // A commit never changes.
      "cache-control": "public, max-age=31536000, immutable",
      // The page has an origin of its own, so its own files are another's to it.
      "access-control-allow-origin": "*",
      ...(type === "html" ? { "content-security-policy": POLICY } : {}),
    },
  });
}
