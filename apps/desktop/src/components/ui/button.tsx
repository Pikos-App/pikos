import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import * as React from "react";

import { cn } from "@/lib/utils";

/** A control lifted off a tinted ground: the raised fill on a hairline and a small shadow. The
 *  pressed segment of a segmented control draws the same way. */
export const RAISED_CLASS =
  "bg-surface-raised shadow-[0_0_0_0.5px_var(--border-hairline-strong),var(--shadow-app-sm)]";

/** A link button keeps the text's own height and a 14pt icon, whatever size it's given. */
const LINK_CLASS =
  "h-auto rounded-sm p-0 underline-offset-2 transition-colors [&_svg:not([class*='size-'])]:size-[14px]";

/** A filled button, disabled, draws as a dimmed bordered one, as the Mac draws a disabled default
 *  button: its fill at half opacity read as a pale live button with an unreadable label. */
const DISABLED_FILLED_CLASS =
  "disabled:bg-surface-popover disabled:text-foreground disabled:shadow-[0_0_0_0.5px_var(--border-hairline-strong),inset_0_0_0_1px_var(--border-hairline),var(--shadow-app-sm)] dark:disabled:bg-white/6";

/** The app's one button: 24pt, a 6pt corner, 12/500 text. Every box and inset is a calc against
 *  the interface text scale, because a plain rem resolves against the root font size, which that
 *  setting never touches, and the label would outgrow its box. */
const buttonVariants = cva(
  "focus-ring inline-flex shrink-0 items-center justify-center rounded-md text-sm font-medium whitespace-nowrap disabled:pointer-events-none disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        default:
          "h-[calc(24px*var(--ui-text-scale,1))] gap-[calc(5px*var(--ui-text-scale,1))] px-[calc(10px*var(--ui-text-scale,1))] [&_svg:not([class*='size-'])]:size-4",
        /** The title bar's icon button: the 24pt box with a 16pt glyph. */
        icon: "ui-control [&_svg:not([class*='size-'])]:size-[16px]",
        "icon-xs":
          "size-[calc(1.5rem*var(--ui-text-scale,1))] [&_svg:not([class*='size-'])]:size-3",
      },
      // As on the Mac, only a ghost button changes on hover.
      variant: {
        /** Bordered: every button that isn't one of the others. Its inner hairline keeps it visible
         *  on the content ground, which is nearly the popover's white. */
        default:
          "bg-surface-popover text-foreground shadow-[0_0_0_0.5px_var(--border-hairline-strong),inset_0_0_0_1px_var(--border-hairline),var(--shadow-app-sm)] dark:bg-white/6",
        /** Filled red, only to confirm a delete. */
        destructive: `bg-destructive text-white dark:bg-destructive/60 ${DISABLED_FILLED_CLASS}`,
        /** For toolbars and the quieter of two actions. */
        ghost: "text-text-secondary hover:bg-accent hover:text-foreground dark:hover:bg-accent/50",
        /** Text that acts, with no box: teal, underlined on hover. */
        link: `${LINK_CLASS} text-action hover:underline`,
        /** A link that offers more of what's already there, like "Show completed": tertiary,
         *  turning primary on hover. */
        "link-quiet": `${LINK_CLASS} text-text-tertiary hover:text-foreground`,
        /** Filled teal, for a view's one primary action. */
        primary: `bg-interactive-fill text-white ${DISABLED_FILLED_CLASS}`,
        /** On a tinted card, where the bordered button's inner hairline would read as a box. */
        raised: `${RAISED_CLASS} text-foreground`,
      },
    },
  }
);

function Button({
  asChild = false,
  className,
  size = "default",
  variant = "default",
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      className={cn(buttonVariants({ className, size, variant }))}
      data-size={size}
      data-slot="button"
      data-variant={variant}
      {...props}
    />
  );
}

export { Button, buttonVariants };
