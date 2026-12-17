import { RollingCount } from "./RollingCount";

/** A sidebar entry's page count. */
export function SidebarCount({ value }: { value: number }) {
  return (
    <RollingCount
      className="shrink-0 justify-items-end text-sm font-normal text-subtle"
      label={value > 99 ? "99+" : undefined}
      value={value}
    />
  );
}
