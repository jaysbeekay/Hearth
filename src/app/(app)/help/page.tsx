import type { Metadata } from "next";
import { FAQ_SECTIONS, splitFaqAnswer } from "@/lib/help/faq";
import { FOOTER_NAV } from "@/components/nav-items";
import { buttonClass, cardClass, inlineLinkClass, sectionHeadingClass, proseClass } from "@/lib/ui";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";

export const metadata: Metadata = { title: FOOTER_NAV.help.label };

export default function HelpPage() {
  return (
    <PageShell width="detail">
      <div>
        <h1 className="text-2xl font-medium">{FOOTER_NAV.help.label}</h1>
        <p className={proseClass("mt-1 text-muted")}>
          Answers to common questions about using Hearth. For the full user
          manual, with setup, self-hosting and every feature in more depth,
          see the{" "}
          <a
            href="https://github.com/jaysbeekay/Hearth#readme"
            target="_blank"
            rel="noopener noreferrer"
            className={inlineLinkClass}
          >
            README on GitHub
          </a>
          . Can&apos;t find what you need? Report it on GitHub below.
        </p>
      </div>

      {FAQ_SECTIONS.map((section) => (
        <div key={section.heading} className="space-y-4">
          <h2 className="border-b border-border pb-2 text-sm font-medium text-muted">
            {section.heading}
          </h2>
          <div className="space-y-2">
            {section.entries.map((entry) => (
              <details
                key={entry.q}
                className={cardClass({}, "group open:pb-4")}
              >
                <summary className="cursor-pointer list-none text-sm font-medium marker:content-none pointer-coarse:-my-3 pointer-coarse:py-3">
                  <span className="flex items-center justify-between gap-3">
                    {entry.q}
                    <span className="text-muted transition-colors group-open:rotate-45">+</span>
                  </span>
                </summary>
                <p className={proseClass("mt-2")}>
                  {splitFaqAnswer(entry.a).map((part, i) =>
                    i % 2 === 1 ? <strong key={i} className="font-medium">{part}</strong> : part,
                  )}
                </p>
              </details>
            ))}
          </div>
        </div>
      ))}

      <Card as="section">
        <div className="mb-4">
          <h2 className={sectionHeadingClass()}>Privacy</h2>
          <p className="mt-1 text-sm text-muted">
            What Hearth keeps, what it sends where, and how to delete it.
          </p>
        </div>
        <a
          href="https://github.com/jaysbeekay/Hearth/blob/main/PRIVACY.md"
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass("secondary")}
        >
          Read the privacy policy
        </a>
      </Card>

      <Card as="section">
        <div className="mb-4">
          <h2 className={sectionHeadingClass()}>Share feedback</h2>
          <p className="mt-1 text-sm text-muted">
            Found a bug, or have an idea for an improvement? Report it
            directly on Hearth&apos;s GitHub repository. Pick &quot;Bug
            report&quot; or &quot;Feature request&quot; and fill in the
            template. You&apos;ll need a free GitHub account to submit it.
          </p>
        </div>
        <a
          href="https://github.com/jaysbeekay/Hearth/issues/new/choose"
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass("primary")}
        >
          Report a bug or suggestion
        </a>
      </Card>
    </PageShell>
  );
}
