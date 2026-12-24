import { ChevronsUpDown } from "lucide-react";

/** The up-down chevron after a row's value, which marks it as a pop-up rather than text. */
export function RowValueChevron() {
  return <ChevronsUpDown aria-hidden className="size-[11px] shrink-0 text-text-tertiary" />;
}
