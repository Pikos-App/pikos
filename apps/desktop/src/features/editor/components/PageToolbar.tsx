import type { PageActionId, PageSummary } from "@pikos/core";
import { isDone, pageActions, writableFolders } from "@pikos/core";
import { CircleCheck, Ellipsis, FolderOpen, RotateCcw, Sun, Sunrise } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { usePages } from "@/shared/context/PagesContext";
import { usePageRowActions } from "@/shared/hooks/usePageRowActions";
import { useRecurringStatusToggle } from "@/shared/hooks/useRecurringStatusToggle";

/** The open page's folder at the toolbar's leading end: its swatch and name, or the Inbox. */
export function PageBreadcrumb({ page }: { page: PageSummary }) {
  const { folders } = usePages();
  const folder = folders.find((f) => f.id === page.folderId);

  return (
    <span
      className="type-ui flex min-w-0 items-center gap-1.5 px-1 font-normal! text-text-secondary"
      data-testid="page-breadcrumb"
    >
      {folder && (
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-sm"
          style={{ backgroundColor: folder.color ?? "hsl(var(--muted-foreground) / 0.4)" }}
        />
      )}
      <span className="truncate">{folder?.name ?? "Inbox"}</span>
    </span>
  );
}

/**
 * The toolbar's More: the menu bar's Page items, acting on the open page alone. The menu bar acts
 * on the list's selection first, but a button on the page means that page, and it has to work in
 * focus mode, where the list isn't there to carry the menu bar's items out. Rename is left out,
 * since the page's title is edited in place beside it.
 */
export function PageMoreMenu({ page }: { page: PageSummary }) {
  const { folders } = usePages();
  const { moveToFolder, sendToDay } = usePageRowActions();
  const togglePageStatus = useRecurringStatusToggle();
  const offered = new Set<PageActionId>(
    pageActions(page)
      .filter((a) => a.offered)
      .map((a) => a.id)
  );
  const done = isDone(page);

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              aria-label="More"
              className="ui-control flex items-center justify-center rounded-md text-text-tertiary transition-[background-color,color] duration-[var(--transition-fast)] hover:bg-surface-content-hover hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              type="button"
            >
              <Ellipsis aria-hidden="true" size={16} />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">More</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        {offered.has("complete") && (
          <DropdownMenuItem onSelect={() => togglePageStatus(page, done ? "not_started" : "done")}>
            {done ? <RotateCcw aria-hidden /> : <CircleCheck aria-hidden />}
            {done ? "Reopen" : "Complete"}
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
        {offered.has("move-to-folder") && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="gap-2">
                <FolderOpen aria-hidden />
                Move to folder
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem
                  className={cn(page.folderId === null && "font-medium")}
                  onSelect={() => moveToFolder([page], null)}
                >
                  Inbox
                </DropdownMenuItem>
                {writableFolders(folders).map((folder) => (
                  <DropdownMenuItem
                    className={cn(page.folderId === folder.id && "font-medium")}
                    key={folder.id}
                    onSelect={() => moveToFolder([page], folder.id)}
                  >
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: folder.color ?? "hsl(var(--muted-foreground) / 0.4)",
                      }}
                    />
                    {folder.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
