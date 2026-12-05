/**
 * GET /art-desk/install.ps1: the art desk's Windows setup, for
 *   irm https://shanejli.com/art-desk/install.ps1 | iex
 * Served from mayorly-assets on GitHub (launcher/install.ps1 on main), so the script changes with
 * the repo it installs, never with a deploy of this site. Cached for five minutes.
 */
const SOURCE = "https://raw.githubusercontent.com/shane1595042264/mayorly-assets/main/launcher/install.ps1";

export const revalidate = 300;

export async function GET() {
  const res = await fetch(SOURCE, { next: { revalidate: 300 } });
  if (!res.ok) {
    return new Response(`Write-Host 'The Art desk setup could not be fetched from GitHub (${res.status}). Try again in a minute.' -ForegroundColor Red\n`, {
      status: 502,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return new Response(await res.text(), {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}
