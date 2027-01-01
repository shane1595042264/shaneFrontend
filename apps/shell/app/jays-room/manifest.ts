import type { ElementConfig } from "@shane/types";

// Not in lib/element-registry.ts: see lib/owner-elements.ts.
const manifest: ElementConfig = {
  id: "jays-room",
  symbol: "Jr",
  name: "Jay's room",
  category: "tools",
  type: "internal",
  route: "/jays-room",
  status: "live",
  description: "A private page for the site's owner.",
  authRequired: true,
};

export default manifest;
