// Settings' layout, drawn as the main window's list is: a view title, then groups of rows in tinted
// cards with no rules between them, under 12/600 group headers. In shared/ because another
// feature's panel, as Import's is, renders its rows inside Settings.

import type { LucideIcon } from "lucide-react";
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
      <div className="mt-[18px] flex flex-col gap-[24px]">{children}</div>
    </div>
  );
}

/** A titled block of cards. `action` sits at the header's trailing end, where the list puts Move to
 *  today; `footer` sits under the cards, for a link line or an Add button. */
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
        <div className="flex min-h-[calc(26px*var(--ui-text-scale,1))] items-center justify-between pr-[6px] pl-[calc(14px*var(--ui-text-scale,1))]">
          {title && <h2 className="text-sm font-semibold text-text-secondary">{title}</h2>}
          {action}
        </div>
      )}
      {description && (
        <p className="mb-[8px] px-[calc(14px*var(--ui-text-scale,1))] text-sm leading-[calc(16px*var(--ui-text-scale,1))] text-text-tertiary">
          {description}
        </p>
      )}
      <div className={cn("flex flex-col gap-[8px]", hasHeader && !description && "mt-[2px]")}>
        {children}
      </div>
      {footer && <div className="mt-[8px] flex flex-wrap items-center gap-[6px]">{footer}</div>}
    </section>
  );
}

/** The tinted card a group's rows sit on: the chip fill and a 12pt corner, no border. */
export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("rounded-xl bg-surface-chip py-[4px]", className)}>{children}</div>;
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
        "flex min-h-[calc(44px*var(--ui-text-scale,1))] items-center gap-[16px] px-[calc(14px*var(--ui-text-scale,1))] py-[calc(9px*var(--ui-text-scale,1))]",
        className
      )}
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
          <div className="mt-px text-sm leading-[calc(16px*var(--ui-text-scale,1))] text-text-secondary">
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

/** A card with nothing in it yet: the empty list's look, a thin icon over tertiary text. */
export function SettingsEmpty({ icon: Icon, message }: { icon: LucideIcon; message: string }) {
  return (
    <div className="flex flex-col items-center gap-[8px] px-[40px] py-[22px] text-center">
      <Icon className="text-text-tertiary" size={24} strokeWidth={1.25} />
      <p className="max-w-[calc(380px*var(--ui-text-scale,1))] text-base leading-[calc(18px*var(--ui-text-scale,1))] text-text-tertiary">
        {message}
      </p>
    </div>
  );
}
