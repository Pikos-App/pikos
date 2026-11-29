import { forwardRef, type ReactNode, type RefCallback } from "react";

import { cn } from "@/lib/utils";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";

import { SIDEBAR_ENTRY_BOX, sidebarRowStyle } from "./sidebarRow";

/** The slot every sidebar row's icon sits in, so every label starts at one x whatever its icon. */
export function SidebarIconSlot({ children }: { children: ReactNode }) {
  return (
    <span className="flex size-[calc(16px*var(--ui-text-scale,1))] shrink-0 items-center justify-center">
      {children}
    </span>
  );
}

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
      style,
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
        {...rest}
        style={{ ...style, ...sidebarRowStyle(density), ...dragStyle }}
        {...(dragProps as React.HTMLAttributes<HTMLDivElement>)}
        className={cn(
          SIDEBAR_ENTRY_BOX,
          // eslint-disable-next-line pikos/no-bare-outline-none -- keyboard focus moves the selection, and the selected background shows it
          "cursor-pointer transition-[background-color,color] duration-[120ms] ease-out outline-none select-none",
          isActive ? "font-medium" : "font-normal",
          isDragOver
            ? "bg-primary/10 text-foreground ring-1 ring-primary/40"
            : isActive
              ? "bg-surface-sidebar-selected text-foreground"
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
              className="absolute inset-0 w-full border-0 bg-transparent p-0 text-foreground caret-foreground outline-none"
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
