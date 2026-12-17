import type { Metadata } from "next";

// Where an MCP client (Claude's custom connectors) sends the owner to sign in
// with Google and approve it. Single-purpose and auth-gated, so keep it out of
// every index (also listed in lib/seo-routes CRAWLER_DISALLOW).
export const metadata: Metadata = {
  title: "Connect an app — Shane",
  description: "Sign in with Google to let an app use your shanejli.com account.",
  robots: { index: false, follow: false },
};

export default function OAuthAuthorizeLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen text-white">{children}</div>;
}
