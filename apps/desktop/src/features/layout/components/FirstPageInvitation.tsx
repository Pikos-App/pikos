import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EmptyState } from "@/shared/components/EmptyState";
import { KeyboardShortcut } from "@/shared/components/KeyboardShortcut";
import { useUI } from "@/shared/context/UIContext";

/** What Today shows on a first launch, until the first page is added. */
export function FirstPageInvitation() {
  const { setOpenDialog } = useUI();

  return (
    <EmptyState message="What’s coming up this week?">
      <p>Try “Call the dentist today 3pm”</p>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            className="mt-[calc(12px*var(--ui-text-scale,1))]"
            onClick={() => setOpenDialog("quick-add")}
            variant="primary"
          >
            Add a page
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <KeyboardShortcut shortcut="Mod+N" />
        </TooltipContent>
      </Tooltip>
    </EmptyState>
  );
}
