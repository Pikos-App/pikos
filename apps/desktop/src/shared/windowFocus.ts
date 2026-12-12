const INACTIVE_ATTRIBUTE = "data-window-inactive";

/**
 * Marks the document root with `data-window-inactive` while the window is in the background, and
 * clears it when the window comes back to the front. app.css quietens the selection colours
 * under it, as a Mac app's non-key window does, so the window that will take typing is the one
 * still in colour.
 */
export function followWindowFocus(): () => void {
  const root = document.documentElement;

  function markActive() {
    root.removeAttribute(INACTIVE_ATTRIBUTE);
  }

  function markInactive() {
    root.setAttribute(INACTIVE_ATTRIBUTE, "");
  }

  if (!document.hasFocus()) markInactive();
  window.addEventListener("focus", markActive);
  window.addEventListener("blur", markInactive);

  return () => {
    window.removeEventListener("focus", markActive);
    window.removeEventListener("blur", markInactive);
    markActive();
  };
}
