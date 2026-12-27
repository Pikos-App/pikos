import { format } from "date-fns";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ChoiceCard } from "@/shared/components/ChoiceCard";
import { useRecurringGapDialog } from "@/shared/context/RecurringGapDialogContext";

/** "Tue May 5" form of a YYYY-MM-DD, built at noon local so parseISO cannot read a bare date as UTC. */
function formatDateLabel(yyyymmdd: string): string {
  const [y, m, d] = yyyymmdd.split("-").map(Number);
  if (!y || !m || !d) return yyyymmdd;
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  return format(dt, "EEE MMM d");
}

function MissedDaysSummary({ dates }: { dates: string[] }) {
  if (dates.length <= 3) {
    return <>{dates.map(formatDateLabel).join(", ")}</>;
  }
  const head = dates.slice(0, 2).map(formatDateLabel).join(", ");
  return (
    <>
      {head}, and {dates.length - 2} more
    </>
  );
}

/** Scope prompt for a recurring gesture that lands on a backlog. Escape or an outside click dismisses. */
export function RecurringGapDialog() {
  const { cancel, confirm, pending } = useRecurringGapDialog();
  const open = pending !== null;
  const others = pending?.missedDates.length ?? 0;
  const isDelete = pending?.kind === "delete";
  const isSkip = pending?.kind === "skip";
  // The title names the page and the day the gesture acts on (a native series' head, not the day
  // clicked); the body lists every day the bulk option acts on, so the count is checkable.
  const name = pending ? `“${pending.pageTitle}”` : "";
  const day = pending ? formatDateLabel(pending.occurrenceDate) : "";
  const allDates = pending ? [pending.occurrenceDate, ...pending.missedDates].sort() : [];
  const title = isDelete
    ? pending?.syncedActive
      ? `Remove ${name} on ${day} from Pikos?`
      : `Delete ${name} on ${day}?`
    : isSkip
      ? `Skip ${name} on ${day}?`
      : `Complete ${name} for ${day}?`;
  const oneHelper = isDelete ? `Deletes ${day}.` : isSkip ? `Skips ${day}.` : `Marks ${day} done.`;
  const allHelper = isDelete
    ? `Deletes all ${allDates.length} days.`
    : isSkip
      ? `Skips all ${allDates.length} days.`
      : `Marks all ${allDates.length} days done.`;
  const othersStay =
    others === 1 ? "The other day stays open." : `The other ${others} days stay open.`;

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) cancel();
      }}
      open={open}
    >
      <DialogContent className="sm:max-w-[calc(420px*var(--ui-text-scale,1))]">
        <DialogTitle>{title}</DialogTitle>
        {pending ? (
          <DialogDescription className="type-ui-sm text-muted-foreground">
            {allDates.length} days before today are still open:{" "}
            <MissedDaysSummary dates={allDates} />.
          </DialogDescription>
        ) : null}

        <div className="flex flex-col gap-1.5 pt-1">
          <ChoiceCard
            helper={`${oneHelper} ${othersStay}`}
            isDefault
            onClick={() => confirm("one")}
            title="This date"
          />
          <ChoiceCard
            helper={allHelper}
            onClick={() => confirm("all")}
            title={`All ${allDates.length} open days`}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          {isDelete && pending?.syncedActive ? (
            <p className="type-ui-sm text-subtle">
              Removes the local copy. Your calendar isn’t touched.
            </p>
          ) : (
            <span />
          )}
          <Button onClick={cancel}>Cancel</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
