import type { Metadata } from "next";
import { NotFoundMessage } from "@/components/NotFoundMessage";
import { centeredPageClass } from "@/lib/ui";

export const metadata: Metadata = { title: "Page not found" };

/** A record that doesn't exist. The app layout already provides <main> (#837). */
export default function NotFound() {
  return (
    <div className={centeredPageClass}>
      <NotFoundMessage />
    </div>
  );
}
