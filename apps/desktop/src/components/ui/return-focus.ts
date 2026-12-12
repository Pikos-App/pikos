import { useRef } from "react";

/**
 * Hands focus back, on close, to whatever held it as a dialog opened.
 *
 * Radix returns focus only to a Dialog.Trigger, and the app opens its dialogs from its own state
 * with none, so without this focus drops to the page. A dialog opened from a menu item returns to
 * the button that opened the menu, since the item leaves with the menu. When the opener has gone
 * by then, Radix's own handling runs instead.
 */
export function useReturnFocus({
  onCloseAutoFocus,
  onOpenAutoFocus,
}: {
  onCloseAutoFocus?: ((event: Event) => void) | undefined;
  onOpenAutoFocus?: ((event: Event) => void) | undefined;
}) {
  const opener = useRef<HTMLElement | null>(null);

  return {
    onCloseAutoFocus(event: Event) {
      onCloseAutoFocus?.(event);
      const target = opener.current;
      const canReturn = !event.defaultPrevented && target?.isConnected === true;
      if (!canReturn) return;

      event.preventDefault();
      target.focus();
    },
    onOpenAutoFocus(event: Event) {
      opener.current = openerOf(document.activeElement);
      onOpenAutoFocus?.(event);
    },
  };
}

function openerOf(focused: Element | null): HTMLElement | null {
  const isFocusedControl = focused instanceof HTMLElement && focused !== document.body;
  if (!isFocusedControl) return null;

  const menu = focused.closest('[role="menu"]');
  const menuButton = menu?.id
    ? document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`)
    : null;

  return menuButton ?? focused;
}
