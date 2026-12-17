import { Switch as SwitchPrimitive } from "radix-ui";
import * as React from "react";

import { cn } from "@/lib/utils";

// Track and thumb are written as calcs against the interface text scale. A plain `rem` will not
// do: rem resolves against the root font size, which the scale setting deliberately never
// touches, so the switch would stay at its 13px-base size beside a doubled label.

/** The Mac's switch: a teal track when on, and off the strong hairline's grey, so it darkens with
 *  Increase Contrast. The thumb is white in both themes. */
function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "peer group/switch inline-flex h-[calc(15px*var(--ui-text-scale,1))] w-[calc(26px*var(--ui-text-scale,1))] shrink-0 items-center rounded-full focus-ring transition-colors duration-[var(--transition-fast)] disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-interactive-primary data-[state=unchecked]:bg-border-hairline-strong",
        className
      )}
      data-slot="switch"
      {...props}
    >
      <SwitchPrimitive.Thumb
        className="pointer-events-none block size-[calc(12px*var(--ui-text-scale,1))] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.25)] transition-transform duration-[var(--transition-fast)] data-[state=checked]:translate-x-[calc(12.5px*var(--ui-text-scale,1))] data-[state=unchecked]:translate-x-[calc(1.5px*var(--ui-text-scale,1))]"
        data-slot="switch-thumb"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
