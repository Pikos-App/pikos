import { CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-react";
import { ContextMenu as ContextMenuPrimitive } from "radix-ui";
import * as React from "react";

import { cn } from "@/lib/utils";
import {
  MENU_ITEM_CLASS,
  MENU_PANEL_CLASS,
  MENU_SEPARATOR_CLASS,
} from "@/shared/components/floatingPanel";
import { createLogger } from "@/shared/logger";

import { ignoreLeaveWhileClosing, markPicked } from "./menu-pick";

function ContextMenu({ ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />;
}

function ContextMenuTrigger({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />;
}

function ContextMenuGroup({ ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Group>) {
  return <ContextMenuPrimitive.Group data-slot="context-menu-group" {...props} />;
}

function ContextMenuPortal({ ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Portal>) {
  return <ContextMenuPrimitive.Portal data-slot="context-menu-portal" {...props} />;
}

function ContextMenuSub({ ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Sub>) {
  return <ContextMenuPrimitive.Sub data-slot="context-menu-sub" {...props} />;
}

function ContextMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.RadioGroup>) {
  return <ContextMenuPrimitive.RadioGroup data-slot="context-menu-radio-group" {...props} />;
}

function ContextMenuSubTrigger({
  children,
  className,
  inset,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubTrigger> & {
  inset?: boolean;
}) {
  return (
    <ContextMenuPrimitive.SubTrigger
      className={cn(
        MENU_ITEM_CLASS,
        "outline-hidden data-[inset]:pl-[calc(32px*var(--ui-text-scale,1))] data-[state=open]:bg-accent",
        className
      )}
      data-inset={inset}
      data-slot="context-menu-sub-trigger"
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto size-[14px]" />
    </ContextMenuPrimitive.SubTrigger>
  );
}

function ContextMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
  return (
    <ContextMenuPrimitive.SubContent
      className={cn(
        "z-50 min-w-[8rem] origin-(--radix-context-menu-content-transform-origin) overflow-hidden data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
        MENU_PANEL_CLASS,
        className
      )}
      data-slot="context-menu-sub-content"
      {...props}
    />
  );
}

const log = createLogger("ContextMenu");

/**
 * A right-click menu that closes this soon after opening was likely never seen, which is how a
 * right-click that "opens nothing" shows up in pikos.log.
 */
const QUICK_CLOSE_MS = 500;

/** What received the event that closed the menu, by role or tag, never its text. */
function describeElement(target: EventTarget | null): string {
  if (!(target instanceof Element)) return "none";

  const role = target.getAttribute("role");
  const slot = target.getAttribute("data-slot");
  const name = role ?? target.tagName.toLowerCase();

  return slot ? `${name} (${slot})` : name;
}

function useQuickCloseLog() {
  const openedAtRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    openedAtRef.current = performance.now();
  }, []);

  function noteClosing(how: string, target: EventTarget | null) {
    const openedAt = openedAtRef.current;
    if (openedAt === null) return;

    const elapsed = Math.round(performance.now() - openedAt);
    const isQuickClose = elapsed < QUICK_CLOSE_MS;
    if (isQuickClose) {
      log.warn(`menu closed ${elapsed} ms after opening: ${how}, to ${describeElement(target)}`);
    }
  }

  return noteClosing;
}

function ContextMenuContent({
  className,
  onEscapeKeyDown,
  onFocusOutside,
  onPointerDownOutside,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
  const noteClosing = useQuickCloseLog();

  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        className={cn(
          "z-50 max-h-(--radix-context-menu-content-available-height) min-w-[8rem] origin-(--radix-context-menu-content-transform-origin) overflow-x-hidden overflow-y-auto data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          MENU_PANEL_CLASS,
          className
        )}
        data-slot="context-menu-content"
        onEscapeKeyDown={(event) => {
          noteClosing("Escape", event.target);
          onEscapeKeyDown?.(event);
        }}
        onFocusOutside={(event) => {
          noteClosing("focus moved out", event.target);
          onFocusOutside?.(event);
        }}
        onPointerDownOutside={(event) => {
          noteClosing("pointer down outside", event.target);
          onPointerDownOutside?.(event);
        }}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  );
}

/**
 * Radix picks the item a pointer is released over, and a menu shifted up to fit the window opens
 * under the pointer, so the release of the right-click that opened it picked whatever item landed
 * there. A right-button release never picks; a click still does.
 */
function ignoreRightButtonRelease(event: React.PointerEvent) {
  if (event.button === 2) event.preventDefault();
}

function ContextMenuItem({
  className,
  inset,
  onPointerUp,
  onSelect,
  variant = "default",
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
  inset?: boolean;
  variant?: "default" | "destructive";
}) {
  return (
    <ContextMenuPrimitive.Item
      className={cn(
        MENU_ITEM_CLASS,
        "outline-hidden data-[inset]:pl-[calc(32px*var(--ui-text-scale,1))] data-[variant=destructive]:text-destructive data-[variant=destructive]:data-[highlighted]:bg-destructive/10 dark:data-[variant=destructive]:data-[highlighted]:bg-destructive/20 data-[variant=destructive]:*:[svg]:text-destructive!",
        className
      )}
      data-inset={inset}
      data-slot="context-menu-item"
      data-variant={variant}
      onPointerUp={(event) => {
        ignoreRightButtonRelease(event);
        onPointerUp?.(event);
      }}
      onPointerLeave={ignoreLeaveWhileClosing}
      onSelect={markPicked(onSelect)}
      {...props}
    />
  );
}

function ContextMenuCheckboxItem({
  children,
  className,
  onSelect,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.CheckboxItem>) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      className={cn(
        MENU_ITEM_CLASS,
        "pl-[calc(32px*var(--ui-text-scale,1))] outline-hidden",
        className
      )}
      data-slot="context-menu-checkbox-item"
      onPointerLeave={ignoreLeaveWhileClosing}
      onSelect={markPicked(onSelect)}
      {...props}
    >
      <span className="pointer-events-none absolute left-[calc(8px*var(--ui-text-scale,1))] flex size-[calc(16px*var(--ui-text-scale,1))] items-center justify-center">
        <ContextMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-[14px]" />
        </ContextMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.CheckboxItem>
  );
}

function ContextMenuRadioItem({
  children,
  className,
  onSelect,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.RadioItem>) {
  return (
    <ContextMenuPrimitive.RadioItem
      className={cn(
        MENU_ITEM_CLASS,
        "pl-[calc(32px*var(--ui-text-scale,1))] outline-hidden",
        className
      )}
      data-slot="context-menu-radio-item"
      onPointerLeave={ignoreLeaveWhileClosing}
      onSelect={markPicked(onSelect)}
      {...props}
    >
      <span className="pointer-events-none absolute left-[calc(8px*var(--ui-text-scale,1))] flex size-[calc(16px*var(--ui-text-scale,1))] items-center justify-center">
        <ContextMenuPrimitive.ItemIndicator>
          <CircleIcon className="size-2 fill-current" />
        </ContextMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.RadioItem>
  );
}

function ContextMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Label> & {
  inset?: boolean;
}) {
  return (
    <ContextMenuPrimitive.Label
      className={cn(
        "px-[calc(8px*var(--ui-text-scale,1))] py-1.5 text-sm font-medium text-foreground data-[inset]:pl-[calc(32px*var(--ui-text-scale,1))]",
        className
      )}
      data-inset={inset}
      data-slot="context-menu-label"
      {...props}
    />
  );
}

function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator
      className={cn(MENU_SEPARATOR_CLASS, className)}
      data-slot="context-menu-separator"
      {...props}
    />
  );
}

function ContextMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn("ml-auto text-xs tracking-widest text-muted-foreground", className)}
      data-slot="context-menu-shortcut"
      {...props}
    />
  );
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuRadioItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuGroup,
  ContextMenuPortal,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuRadioGroup,
};
