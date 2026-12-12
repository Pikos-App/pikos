import { cn } from "@/lib/utils";
import { SidebarCount } from "@/shared/components/SidebarCount";
import { SidebarIconSlot } from "@/shared/components/SidebarListItem";
import { SIDEBAR_ENTRY_BOX, sidebarRowStyle } from "@/shared/components/sidebarRow";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";

interface SmartViewEntryProps {
  label: string;
  icon: React.ReactNode;
  isActive: boolean;
  badge?: number;
  onSelect: () => void;
  dragRef?: (node: HTMLElement | null) => void;
  isDragOver?: boolean;
  id?: string;
}

export function SmartViewEntry({
  badge,
  dragRef,
  icon,
  id,
  isActive,
  isDragOver,
  label,
  onSelect,
}: SmartViewEntryProps) {
  const { density } = useInterfaceSettings();
  return (
    <button
      aria-current={isActive ? "true" : undefined}
      className={cn(
        SIDEBAR_ENTRY_BOX,
        "w-full transition-[background-color,color] duration-[120ms] ease-out select-none",
        isActive ? "font-medium" : "font-normal",
        isDragOver
          ? "bg-accent text-accent-foreground"
          : isActive
            ? "bg-surface-sidebar-selected text-foreground"
            : "text-muted-foreground hover:bg-surface-hover-fill hover:text-foreground"
      )}
      // Stryker disable next-line StringLiteral: a hook only tests read
      data-drag-over={isDragOver ? "true" : undefined}
      id={id}
      onClick={onSelect}
      ref={dragRef}
      style={sidebarRowStyle(density)}
      tabIndex={-1}
    >
      <SidebarIconSlot>{icon}</SidebarIconSlot>
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {badge !== undefined && badge > 0 && <SidebarCount value={badge} />}
    </button>
  );
}
