import type { PageActionId, PageSummary } from "@pikos/core";
import { isOpen, pageActions, toggledStatus } from "@pikos/core";
import { CircleCheck, CircleMinus, Ellipsis, RotateCcw, Sun, Sunrise } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ICON_BUTTON_CLASS } from "@/shared/components/TooltipIconButton";
import { usePageRowActions } from "@/shared/hooks/usePageRowActions";
import { useRecurringStatusToggle } from "@/shared/hooks/useRecurringStatusToggle";

/**
 * The toolbar's More: the menu bar's Page items, acting on the open page alone. The menu bar acts
 * on the list's selection first, but a button on the page means that page, and it has to work in
 * focus mode, where the list isn't there to carry the menu bar's items out. Rename and Move
 * to folder are left out, since the title and the folder chip under it do both.
 */
export function PageMoreMenu({ page }: { page: PageSummary }) {
  const { sendToDay } = usePageRowActions();
  const togglePageStatus = useRecurringStatusToggle();
  const offered = new Set<PageActionId>(
    pageActions(page)
      .filter((a) => a.offered)
      .map((a) => a.id)
  );
  const isOpenPage = isOpen(page);

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button aria-label="More" className={ICON_BUTTON_CLASS} type="button">
              <Ellipsis aria-hidden="true" size={16} />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">More</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        {offered.has("complete") && (
          <DropdownMenuItem onSelect={() => togglePageStatus(page, toggledStatus(page))}>
            {isOpenPage ? <CircleCheck aria-hidden /> : <RotateCcw aria-hidden />}
            {isOpenPage ? "Complete" : "Reopen"}
          </DropdownMenuItem>
        )}
        {offered.has("skip") && isOpenPage && (
          <DropdownMenuItem onSelect={() => togglePageStatus(page, "skipped")}>
            <CircleMinus aria-hidden />
            Skip
          </DropdownMenuItem>
        )}
        {offered.has("send-today") && (
          <DropdownMenuItem onSelect={() => sendToDay([page], "send-today")}>
            <Sun aria-hidden />
            Today
          </DropdownMenuItem>
        )}
        {offered.has("send-tomorrow") && (
          <DropdownMenuItem onSelect={() => sendToDay([page], "send-tomorrow")}>
            <Sunrise aria-hidden />
            Tomorrow
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
