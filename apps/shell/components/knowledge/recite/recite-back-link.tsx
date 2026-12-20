"use client";

import { useEffect, useState } from "react";
import { GateBackLink } from "@/components/auth-gate";
import { knowledgeHref, parseFilter, toView } from "@/lib/knowledge-filter";

/**
 * The recite page's way out of its sign-in prompt. "Sign in to recite" on
 * /knowledge opens the filtered recite URL, so going back means that same
 * Knowledge view (and the card, for a recite opened from a card's panel), not
 * the home page. The URL is read after hydration: the page is prerendered
 * without its query (SHAN-492/509), and the prompt waits for auth anyway.
 */
export function ReciteBackLink() {
  const [href, setHref] = useState("/knowledge");
  useEffect(() => {
    const f = parseFilter(window.location.search);
    setHref(knowledgeHref(toView(f), f.entry || undefined));
  }, []);
  return <GateBackLink href={href}>← Knowledge</GateBackLink>;
}
