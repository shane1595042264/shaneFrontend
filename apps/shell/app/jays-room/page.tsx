"use client";

import { AuthGate } from "@/components/auth-gate";
import { OwnerOnly } from "@/components/owner-only";
import { FreshPageAfter } from "@/components/jays-room/fresh-page-after";
import { Room } from "@/components/jays-room/room";

/** A private page for the site's owner. The server renders none of it. */
export default function JaysRoomPage() {
  return (
    <FreshPageAfter>
      <AuthGate>
        <OwnerOnly message="This page is private." backHref="/" backLabel="Home">
          <Room />
        </OwnerOnly>
      </AuthGate>
    </FreshPageAfter>
  );
}
