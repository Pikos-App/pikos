import { RollingCount } from "./RollingCount";
import { sidebarCountLabel } from "./sidebarRow";

/** A sidebar entry's page count. */
export function SidebarCount({ value }: { value: number }) {
  return (
    <RollingCount
      className="shrink-0 justify-items-end text-sm font-normal text-subtle"
      label={sidebarCountLabel(value)}
      value={value}
    />
  );
}
