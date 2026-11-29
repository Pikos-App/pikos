/**
 * Where a right-click may open the system's own menu: anywhere text is typed. A checkbox or a
 * button is left out, since the system offers only Reload and Inspect there.
 */
const TEXT_ENTRY_SELECTOR = [
  ".editor-content",
  "textarea",
  "[contenteditable]:not([contenteditable='false'])",
  "input:not([type])",
  ...["text", "search", "email", "url", "password", "number", "tel"].map(
    (type) => `input[type='${type}']`
  ),
].join(", ");

/**
 * Keeps the system's right-click menu, with Cut, Copy, Paste, Look Up and spelling, to text
 * fields, and blocks it everywhere else, where it would offer a webview's Reload and Inspect.
 * Radix context menus prevent the event themselves, so the app's own menus still open.
 */
export function keepNativeContextMenuToText(): () => void {
  function onContextMenu(event: MouseEvent) {
    const isTextEntry =
      event.target instanceof Element && event.target.closest(TEXT_ENTRY_SELECTOR) !== null;
    if (isTextEntry) return;

    event.preventDefault();
  }

  document.addEventListener("contextmenu", onContextMenu);

  return () => document.removeEventListener("contextmenu", onContextMenu);
}
