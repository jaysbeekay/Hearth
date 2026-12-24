import type { Metadata } from "next";
import { NotFoundMessage } from "@/components/NotFoundMessage";
import { centeredPageClass } from "@/lib/ui";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className={centeredPageClass}>
      <NotFoundMessage />
    </main>
  );
}
