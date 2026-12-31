"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Files, ScanBarcode, X } from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { ADD_OPEN_EVENT } from "@/components/AddButton";
import { TakePhotoButton } from "@/components/TakePhotoButton";
import { blankFormChoices, type AddChoice } from "@/lib/addChoices";
import { buttonClass, dialogPanelClass, cardClass, sectionHeadingClass } from "@/lib/ui";
import { uploadHref } from "@/lib/uploadOrigin";
import { cn } from "@/lib/utils";

function ChoiceLink({ choice, onChoose }: { choice: AddChoice; onChoose: () => void }) {
  return (
    <Link href={choice.href} onClick={onChoose} className={cardClass({ interactive: true }, "flex items-start gap-3")}>
      <choice.icon size={16} className="mt-0.5 shrink-0 text-accent" />
      <div className="min-w-0">
        <p className="text-sm font-medium">{choice.label}</p>
        <p className="text-xs text-muted">{choice.description}</p>
      </div>
    </Link>
  );
}

// #204 — the one Add sheet, mounted in the app layout and opened from the
// sidebar, the phone's top bar and the dashboard. Start with what you have
// (a photo, a file, a barcode) or from a blank form. Through the shared
// Dialog (#297): Escape closes it, focus is kept inside and goes back to the
// button that opened it, and the page behind stays where it was.
export function AddSheet({ enabledModules, itemsCanonical }: { enabledModules: string[]; itemsCanonical: boolean }) {
  // Open only on the page it was opened from, so any change of page closes
  // it: Back, or Search opened over it, as well as its own links.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const titleId = useId();
  const pathname = usePathname();
  // Forgotten once the page changes, so coming back to that page doesn't reopen it.
  if (openedOn !== null && openedOn !== pathname) setOpenedOn(null);
  const open = openedOn === pathname;
  const close = () => {
    setOpenedOn(null);
  };

  useEffect(() => {
    const onOpen = () => {
      setOpenedOn(pathname);
    };
    window.addEventListener(ADD_OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener(ADD_OPEN_EVENT, onOpen);
    };
  }, [pathname]);

  const startWith: AddChoice[] = [
    {
      label: "Upload a document",
      description: "A photo or PDF. Hearth scans it and you confirm what it is.",
      href: uploadHref(pathname),
      icon: Files,
    },
    {
      label: "Scan a barcode",
      description: itemsCanonical ? "Scan a product's barcode and add it as an item." : "Scan a product's barcode and add its warranty.",
      href: itemsCanonical ? "/items/new?scan=1" : "/products/new?scan=1",
      icon: ScanBarcode,
    },
  ];

  return (
    <Dialog open={open} onClose={close} labelledBy={titleId} panelClassName={dialogPanelClass("max-h-[85dvh] max-w-md overflow-y-auto")}>
      <div className="mb-3 flex items-center justify-between">
        <h2 id={titleId} className={sectionHeadingClass()}>
          What are you adding?
        </h2>
        <button type="button" onClick={close} aria-label="Close" className={buttonClass("quiet", { icon: true }, "text-muted")}>
          <X size={16} />
        </button>
      </div>
      <div className="space-y-2">
        {/* Phones only: straight to the camera, and the photo waits in the Inbox. */}
        <div className="flex md:hidden [&>label]:w-full">
          <TakePhotoButton onCapture={close} />
        </div>
        {startWith.map((choice) => (
          <ChoiceLink key={choice.href} choice={choice} onChoose={close} />
        ))}
      </div>
      <h3 className={cn(sectionHeadingClass(), "mb-2 mt-4")}>Start from a blank form</h3>
      <div className="space-y-2">
        {blankFormChoices(enabledModules, itemsCanonical).map((choice) => (
          <ChoiceLink key={choice.href} choice={choice} onChoose={close} />
        ))}
      </div>
    </Dialog>
  );
}
