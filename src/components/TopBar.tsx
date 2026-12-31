import { Search } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { TopBarBackLink } from "@/components/BackLink";
import { openGlobalSearch } from "@/components/GlobalSearch";
import { AddButton } from "@/components/AddButton";
import { buttonClass } from "@/lib/ui";

// Phones only. Navigation lives in the bottom bar and its More sheet (#407),
// so this bar carries just the name, Search and Add (#204). On a page with a BackLink, Back
// takes the name's place (#816).
export function TopBar() {
  return (
    <header className="flex items-center justify-between border-b border-border bg-surface px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] md:hidden">
      <TopBarBackLink>
        <div className="flex items-center gap-2">
          <BrandMark />
          <span className="font-display font-medium">Hearth</span>
        </div>
      </TopBarBackLink>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={openGlobalSearch}
          aria-label="Search"
          className={buttonClass("quiet", { icon: true }, "text-muted")}
        >
          <Search size={20} />
        </button>
        <AddButton iconOnly className={buttonClass("quiet", { icon: true }, "text-muted")} />
      </div>
    </header>
  );
}
