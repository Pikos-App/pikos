import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

/** A dialog's choice that acts at once: the chip fill, a 6pt corner, no border and a trailing
 *  chevron. Only ghost controls take a hover fill, so the chevron is what answers the pointer. */
export function ChoiceCard({
  disabled,
  helper,
  icon,
  isDefault = false,
  onClick,
  title,
}: {
  disabled?: boolean;
  helper?: string;
  /** A 16pt glyph in secondary ink. */
  icon?: ReactNode;
  /** The answer Return picks. It takes focus on open, and wears the ring however the dialog was
   *  opened, where another card shows it only for the keyboard. */
  isDefault?: boolean;
  onClick: () => void;
  title: string;
}) {
  return (
    <button
      className="group flex items-center gap-3 rounded-md bg-surface-chip px-3 py-2 text-left focus-ring disabled:opacity-50 data-default:focus:outline-2 data-default:focus:outline-ring"
      data-default={isDefault || undefined}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="type-body-sm font-medium! text-foreground">{title}</span>
        {helper && <span className="type-ui-sm text-pretty text-text-secondary">{helper}</span>}
      </span>
      <ChevronRight
        aria-hidden
        className="size-[14px] shrink-0 text-text-tertiary transition-colors group-hover:text-text-secondary group-disabled:text-text-tertiary"
      />
    </button>
  );
}
