import type { Metadata } from "next";
import { privatePageMetadata } from "@/lib/private-page-metadata";

export const metadata: Metadata = privatePageMetadata("Jay's room — Shane", "/jays-room");

export default function JaysRoomLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
