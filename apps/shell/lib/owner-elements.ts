import type { ElementConfig } from "@shane/types";
import jaysRoomManifest from "@/app/jays-room/manifest";

/**
 * Tiles only the site's owner gets. They stay out of allElements, which the
 * home page sends to every visitor and which the search box, the menu,
 * /elements/<symbol> and the sitemap all read. The browser adds these after the
 * session says who is looking (components/home-view.tsx).
 */
export const OWNER_ELEMENTS: ElementConfig[] = [jaysRoomManifest];
