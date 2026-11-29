/** A list pane's heading, the one VoiceOver's heading list puts above the pane's sections. */
export function ViewTitle({ subtitle, title }: { title: string; subtitle?: string | undefined }) {
  return (
    <div className="min-w-0 px-[18px] pt-1 pb-2">
      <h1 className="type-title truncate text-foreground">{title}</h1>
      {subtitle && <p className="truncate text-sm text-text-tertiary">{subtitle}</p>}
    </div>
  );
}
