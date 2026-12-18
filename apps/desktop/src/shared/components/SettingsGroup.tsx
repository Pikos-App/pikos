// Settings' layout: a view title, then each group as a 15/600 title over a hairline rule, its rows on
// the window with space between them and no lines or cards, as Safari's and Xcode's settings are
// drawn. Space carries the structure, so a gap between groups is always clearly wider than one
// between rows. In shared/ because another feature's panel, as Import's is, renders its rows inside
// Settings.

import type { ReactNode } from "react";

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
      <div className="mt-[14px] flex flex-col gap-[36px]">{children}</div>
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
        <div className="mx-[calc(14px*var(--ui-text-scale,1))] flex min-h-[calc(28px*var(--ui-text-scale,1))] items-center justify-between border-b border-border-hairline pb-[6px]">
          {title && <h2 className="text-lg font-semibold text-foreground">{title}</h2>}
          {action}
        </div>
      )}
      {description && (
        <p className="mt-[8px] px-[calc(14px*var(--ui-text-scale,1))] text-sm leading-[calc(16px*var(--ui-text-scale,1))] text-text-tertiary">
          {description}
        </p>
      )}
      <div className={cn("flex flex-col gap-[16px]", (hasHeader || description) && "mt-[6px]")}>
        {children}
      </div>
      {footer && <div className="mt-[8px] flex flex-wrap items-center gap-[6px]">{footer}</div>}
    </section>
  );
}

/** The rows that belong together within a group, as one account and its calendars: no fill and no
 *  lines, set apart from the group's other runs of rows by the group's gap. */
export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={className} data-settings-card>
      {children}
    </div>
  );
}

/** A part of a group that isn't a row, such as a chart: padded as a row. */
export function SettingsBlock({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative px-[calc(14px*var(--ui-text-scale,1))] pt-[10px] pb-[12px]",
        className
      )}
      data-settings-row
    >
      {children}
    </div>
  );
}

/** A row: its label and description, then its control at the trailing end. With `htmlFor` the label
 *  is a <label> for that control, so clicking it toggles a switch as on the Mac. */
export function SettingsRow({
  children,
  className,
  description,
  htmlFor,
  label,
  labelClassName,
  leading,
}: {
  children?: ReactNode;
  className?: string;
  description?: ReactNode;
  htmlFor?: string;
  label: ReactNode;
  labelClassName?: string;
  leading?: ReactNode;
}) {
  const labelClass = cn(
    "block text-base leading-[calc(18px*var(--ui-text-scale,1))] font-medium text-foreground",
    labelClassName
  );

  return (
    <div
      className={cn(
        "relative flex min-h-[calc(44px*var(--ui-text-scale,1))] items-center gap-[16px] px-[calc(14px*var(--ui-text-scale,1))] py-[calc(9px*var(--ui-text-scale,1))]",
        className
      )}
      data-settings-row
    >
      {leading}
      <div className="min-w-0 flex-1">
        {htmlFor ? (
          <label className={labelClass} htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <p className={labelClass}>{label}</p>
        )}
        {description && (
          <div className="mt-px text-sm leading-[calc(16px*var(--ui-text-scale,1))] text-text-tertiary">
            {description}
          </div>
        )}
      </div>
      {children && <div className="flex shrink-0 items-center gap-[10px]">{children}</div>}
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
