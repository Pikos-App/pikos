import type { Page } from "@pikos/core";
import { formatDateDone, viewerStart } from "@pikos/core";
import { useState } from "react";

import { cn } from "@/lib/utils";
import { NOTICE_TONES } from "@/shared/components/noticeTones";
import { useRecurringGapDialog } from "@/shared/context/RecurringGapDialogContext";
import { useNow } from "@/shared/hooks/useNow";

/** Says a repeating page now shows its next date, once one is ticked while the page is open. Any
 *  other change of date, such as an Undo, takes it away. */
export function DateDoneNote({ page }: { page: Page }) {
  const { lastCompletion } = useRecurringGapDialog();
  const [completionAtOpen] = useState(lastCompletion);
  const now = useNow();
  const nextStart = viewerStart(page);

  const isTickedHere = lastCompletion !== completionAtOpen && lastCompletion?.pageId === page.id;
  const showsNextDate = lastCompletion?.nextStart === page.scheduledStart;
  if (!isTickedHere || !showsNextDate || !nextStart) return null;

  const { className, icon: Icon, iconClassName } = NOTICE_TONES.done;

  return (
    <div
      className={cn(
        "mb-4 flex items-center gap-2 rounded-md px-3 py-2 text-text-primary ease-out motion-safe:animate-in motion-safe:duration-(--motion-base) motion-safe:fade-in-0",
        className
      )}
    >
      <Icon aria-hidden="true" className={cn("shrink-0", iconClassName)} size={14} />
      <span className="type-ui-sm">{formatDateDone(lastCompletion, nextStart, now)}</span>
    </div>
  );
}
