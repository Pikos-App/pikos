import type { PageStatus } from "@pikos/core";
import { Check, Minus } from "lucide-react";

import { cn } from "@/lib/utils";

/** A dragged page's checkbox, drawn as its block's was when the drag began. */
export function GhostCheckbox({ status }: { status: PageStatus | undefined }) {
  const isDone = status === "done";
  const isSkipped = status === "skipped";

  return (
    <span
      className={cn(
        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border",
        isDone ? "border-foreground/40 bg-foreground/10" : "border-current/30"
      )}
    >
      {isDone && <Check size={8} strokeWidth={2.5} />}
      {isSkipped && <Minus size={8} strokeWidth={2.5} />}
    </span>
  );
}
