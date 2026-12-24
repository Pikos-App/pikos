// Settings' layout, drawn as System Settings is: a view title, then each group as a 13/600 title over
// a white card of rows split by inset hairlines, on a window a shade darker than the card. In shared/
// because another feature's panel, as Import's is, renders its rows inside Settings.

import type { ReactNode, Ref } from "react";

import { cn } from "@/lib/utils";

/** One section of Settings: its view title and intro, then its groups, in a centred column. */
export function SettingsView({
  children,
  intro,
  title,
}: {
  children: ReactNode;
  intro?: ReactNode;
  title: string;
}) {
  return (
    <div className="mx-auto w-full max-w-settings pb-[56px]">
      <header className="px-[calc(14px*var(--ui-text-scale,1))] pt-[4px] pb-[6px]">
        <h1 className="type-title text-foreground">{title}</h1>
        {intro && (
          <p className="mt-[4px] max-w-[calc(520px*var(--ui-text-scale,1))] text-base leading-[calc(18px*var(--ui-text-scale,1))] text-text-secondary">
            {intro}
          </p>
        )}
      </header>
      <div className="mt-[14px] flex flex-col gap-[24px]">{children}</div>
    </div>
  );
}

/** A titled block of rows. `action` sits at the header's trailing end, where the list puts Move to
 *  today; `footer` sits under the rows, for a link line or an Add button. */
export function SettingsGroup({
  action,
  children,
  description,
  footer,
  title,
}: {
  action?: ReactNode;
  children: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  title?: string;
}) {
  const hasHeader = title !== undefined || action !== undefined;

  return (
    <section>
      {hasHeader && (
        <div className="mx-[calc(14px*var(--ui-text-scale,1))] flex min-h-[calc(24px*var(--ui-text-scale,1))] items-center justify-between">
          {title && <h2 className="text-base font-semibold text-foreground">{title}</h2>}
          {action}
        </div>
      )}
      {description && (
        <p className="mt-[2px] px-[calc(14px*var(--ui-text-scale,1))] text-sm leading-[calc(16px*var(--ui-text-scale,1))] text-pretty text-text-tertiary">
          {description}
        </p>
      )}
      <div className={cn("flex flex-col gap-[12px]", (hasHeader || description) && "mt-[6px]")}>
        {children}
      </div>
      {footer && <div className="mt-[8px] flex flex-wrap items-center gap-[6px]">{footer}</div>}
    </section>
  );
}

/** The card a group's rows sit on: an 8pt corner and a half-point ring. The hairlines between its
 *  rows are app.css's, keyed on `data-settings-card`. `dense` is the card a popover holds: a 6pt
 *  corner, concentric at a 6pt inset in the popover's 12, and dense rows. */
export function SettingsCard({
  children,
  className,
  dense = false,
}: {
  children: ReactNode;
  className?: string;
  dense?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-lg bg-surface-settings-card shadow-[0_0_0_0.5px_var(--border-hairline-strong)]",
        dense && "rounded-md [--settings-row-inset:calc(10px*var(--ui-text-scale,1))]",
        className
      )}
      data-settings-card
    >
      {children}
    </div>
  );
}

/** A part of a card that isn't a row, such as a chart: padded as a row, and split from the rows
 *  around it by the same hairline. */
export function SettingsBlock({
  children,
  className,
  dense = false,
}: {
  children: ReactNode;
  className?: string;
  dense?: boolean;
}) {
  return (
    <div
      className={cn(
        "relative px-[calc(14px*var(--ui-text-scale,1))] pt-[10px] pb-[12px]",
        dense && "px-[calc(10px*var(--ui-text-scale,1))] pt-[6px] pb-[10px]",
        className
      )}
      data-settings-row
    >
      {children}
    </div>
  );
}

/** A row: its label and description, then its control at the trailing end. With `htmlFor` the label
 *  is a <label> for that control, so clicking it toggles a switch as on the Mac. A `dense` row is a
 *  popover's: 30pt, and its label never gives way, so a long value truncates first. */
export function SettingsRow({
  children,
  className,
  dense = false,
  description,
  htmlFor,
  label,
  labelClassName,
  leading,
  ref,
}: {
  children?: ReactNode;
  className?: string;
  dense?: boolean;
  description?: ReactNode;
  htmlFor?: string;
  label: ReactNode;
  labelClassName?: string;
  leading?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  const labelClass = cn(
    "block text-base leading-[calc(18px*var(--ui-text-scale,1))] text-foreground",
    dense && "whitespace-nowrap",
    labelClassName
  );

  return (
    <div
      className={cn(
        "relative flex min-h-[calc(40px*var(--ui-text-scale,1))] items-center gap-[16px] px-[calc(14px*var(--ui-text-scale,1))] py-[calc(7px*var(--ui-text-scale,1))]",
        dense &&
          "min-h-[calc(30px*var(--ui-text-scale,1))] gap-[12px] px-[calc(10px*var(--ui-text-scale,1))] py-[calc(3px*var(--ui-text-scale,1))]",
        className
      )}
      data-settings-row
      ref={ref}
    >
      {leading}
      <div className={dense ? "shrink-0" : "min-w-0 flex-1"}>
        {htmlFor ? (
          <label className={labelClass} htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <p className={labelClass}>{label}</p>
        )}
        {description && (
          <div className="mt-px text-sm leading-[calc(16px*var(--ui-text-scale,1))] text-pretty text-text-tertiary">
            {description}
          </div>
        )}
      </div>
      {children && (
        <div
          className={cn(
            "flex shrink-0 items-center gap-[10px]",
            dense && "min-w-0 flex-1 shrink justify-end"
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** A line under a row about that row, such as an error reading its state. */
export function SettingsRowStatus({
  children,
  icon,
  role,
  tone = "error",
}: {
  children: ReactNode;
  /** A 14pt glyph; it takes the line's colour. */
  icon: ReactNode;
  role?: "alert" | "status";
  tone?: "error" | "quiet";
}) {
  return (
    <div
      className={cn(
        "flex gap-[8px] px-[calc(14px*var(--ui-text-scale,1))] pb-[10px] text-sm leading-[calc(16px*var(--ui-text-scale,1))]",
        tone === "error" ? "text-overdue" : "text-text-secondary"
      )}
      role={role}
    >
      <span className="mt-[1.5px] flex shrink-0">{icon}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
