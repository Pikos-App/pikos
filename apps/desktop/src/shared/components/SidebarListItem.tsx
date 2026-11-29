import { forwardRef, type RefCallback } from "react";

import { cn } from "@/lib/utils";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";

/** Every sidebar entry wears this box so a selection reads the same wherever it lands. The border
 *  closes on all four sides and is merely transparent at rest, which reserves its width so
 *  selecting a row cannot nudge the label. */
export const SIDEBAR_ENTRY_BOX = "rounded-md border border-transparent px-2";

interface SidebarListItemProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "prefix"> {
  isActive: boolean;
  isRenaming: boolean;
  label: string;
  onSelect: () => void;
  onRenameStart: () => void;
  onRenameCommit: (value: string) => void;
  onRenameCancel: () => void;
  inputRef: React.RefObject<HTMLInputElement | HTMLSpanElement | null>;
  className?: string;
  isDragOver?: boolean;
  dragRef?: RefCallback<HTMLDivElement>;
  dragStyle?: React.CSSProperties;
  dragProps?: Record<string, unknown>;
  prefix?: React.ReactNode;
  children: React.ReactNode;
}

export const SidebarListItem = forwardRef<HTMLDivElement, SidebarListItemProps>(
  function SidebarListItem(
    {
      children,
      className,
      dragProps,
      dragRef,
      dragStyle,
      inputRef,
      isActive,
      isDragOver = false,
      isRenaming,
      label,
      onRenameCancel,
      onRenameCommit,
      onRenameStart,
      onSelect,
      prefix,
      tabIndex,
      ...rest
    }: SidebarListItemProps,
    ref
  ) {
    function commit() {
      const el = inputRef.current;
      const raw = el instanceof HTMLInputElement ? el.value : (el?.textContent ?? "");
      onRenameCommit(raw.trim() || "Untitled");
    }

    const { density } = useInterfaceSettings();

    return (
      <div
        aria-current={isActive ? "true" : undefined}
        aria-label={label}
        ref={(node) => {
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
          if (dragRef) dragRef(node as HTMLDivElement);
        }}
        role="button"
        style={dragStyle}
        {...rest}
        {...(dragProps as React.HTMLAttributes<HTMLDivElement>)}
        className={cn(
          SIDEBAR_ENTRY_BOX,
          // eslint-disable-next-line pikos/no-bare-outline-none -- keyboard focus moves the selection, and the selected background shows it
          "type-ui flex cursor-pointer transition-[background-color,border-color,color] duration-[120ms] ease-out outline-none select-none",
          density === "compact" ? "py-1.5" : density === "spacious" ? "py-3" : "py-2.5",
          isDragOver
            ? "bg-primary/10 text-foreground ring-1 ring-primary/40"
            : isActive
              ? "border-border bg-surface-sidebar-selected text-foreground"
              : "text-muted-foreground hover:bg-surface-hover-fill hover:text-foreground",
          className
        )}
        onClick={isRenaming ? undefined : onSelect}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onRenameStart();
        }}
        onKeyDown={(e) => {
          if (isRenaming) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect();
          }
        }}
        tabIndex={tabIndex ?? 0}
      >
        {prefix}
        <div className="relative min-h-[1lh] min-w-0 flex-1">
          <div className={cn("flex min-w-0 items-center", isRenaming && "invisible")}>
            {children}
          </div>
          {isRenaming && (
            <input
              aria-label={`Rename ${label}`}
              autoComplete="off"
              className="type-ui absolute inset-0 w-full border-0 bg-transparent p-0 text-foreground caret-foreground outline-none"
              defaultValue={label}
              onBlur={commit}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commit();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  onRenameCancel();
                }
              }}
              placeholder="Untitled"
              ref={inputRef as React.RefObject<HTMLInputElement>}
            />
          )}
        </div>
      </div>
    );
  }
);
