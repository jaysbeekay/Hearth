import Link from "next/link";
import { buttonClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";

export function NotFoundMessage() {
  return (
    <PageShell width="auth" className="text-center">
      <div className="flex flex-col items-center gap-2">
        <h1 className="text-2xl font-medium">Page not found</h1>
        <p className="text-sm text-muted">
          The page you&apos;re looking for doesn&apos;t exist or may have moved.
        </p>
      </div>
      <Link
        href="/"
        className={buttonClass("primary")}
      >
        Back to Hearth
      </Link>
    </PageShell>
  );
}
