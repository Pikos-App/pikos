import { CalendarSync } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { NOTICE_TONES } from "@/shared/components/noticeTones";

interface CalendarDescriptionNoticeProps {
  text: string;
  onAppend: () => void;
  onDismiss: () => void;
}

/**
 * Shown when the event's description changed upstream but the user had already edited the body:
 * the reconciler parks the change (`page_sync.pending_description`) rather than clobber it.
 *
 * Append adds the parked text to the end of the body; Dismiss drops it. There is no "replace": the
 * notice only appears because the user edited the body, so replacing destroys what raised it.
 * Dismiss is final, since keeping it retrievable would rebuild the parked state the actions clear.
 */
export function CalendarDescriptionNotice({
  onAppend,
  onDismiss,
  text,
}: CalendarDescriptionNoticeProps) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className={cn("mt-10 rounded-md px-3 py-2 text-text-primary", NOTICE_TONES.info.className)}
    >
      <div className="flex items-center gap-2">
        <CalendarSync
          aria-hidden="true"
          className={cn("shrink-0", NOTICE_TONES.info.iconClassName)}
          size={14}
        />
        <span className="type-ui-sm flex-1">The calendar description changed.</span>
        <Button aria-expanded={open} onClick={() => setOpen((v) => !v)} variant="link">
          {open ? "Hide" : "Show"}
        </Button>
        <Button onClick={onAppend} variant="link">
          Append
        </Button>
        <Button onClick={onDismiss} variant="link">
          Dismiss
        </Button>
      </div>
      {open && (
        <p className="type-ui-sm mt-2 border-t border-border-hairline pt-2 whitespace-pre-wrap text-subtle">
          {text}
        </p>
      )}
    </div>
  );
}
