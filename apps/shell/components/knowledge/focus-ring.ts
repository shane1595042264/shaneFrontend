/**
 * The site's keyboard focus ring (components/home-view.tsx), for /knowledge,
 * its card panel and recite, kept here so they can't drift apart. It shows on
 * focus-visible only, so a pointer press never draws it. On a control with
 * its own ring-1 ring-inset border it stays inset, inside the control's edge.
 */
export const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40";

/** For a solid white button: the ring stands off it, or it would vanish into the white. */
export const FOCUS_RING_OFFSET = "focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950";
