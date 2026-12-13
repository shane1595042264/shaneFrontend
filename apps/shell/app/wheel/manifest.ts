import type { ElementConfig } from "@shane/types";

const manifest: ElementConfig = {
  id: "wheel",
  symbol: "Sw",
  name: "Spin Wheel",
  category: "tools",
  type: "internal",
  route: "/wheel",
  status: "live",
  description: "Spin a wheel of options to decide, and save wheels to spin again.",
  authRequired: true,
};

export default manifest;
