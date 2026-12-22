import type { Ref } from "react";

/** A list pane's heading, the one VoiceOver's heading list puts above the pane's sections. It takes
 *  focus from script, for a pane whose focused row has gone, but is no Tab stop. */
export function ViewTitle({
  headingRef,
  subtitle,
  title,
}: {
  title: string;
  subtitle?: string | undefined;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="min-w-0 px-[calc(18px*var(--ui-text-scale,1))] pt-1 pb-2">
      <h1
        className="type-title truncate rounded-sm text-foreground focus-ring"
        ref={headingRef}
        tabIndex={-1}
      >
        {title}
      </h1>
      {subtitle && <p className="text-sm text-text-tertiary">{subtitle}</p>}
    </div>
  );
}
