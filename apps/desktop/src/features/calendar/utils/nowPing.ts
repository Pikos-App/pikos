/** The class that sends one ripple out of the now dot (app.css). */
const PING_CLASS = "animate-now-ping";

/**
 * Sends one ripple out of the now dot, for the Today button and its shortcut, so the eye finds now
 * without hunting. Waits a frame for the week Today brings into view to draw its dot. Under Reduce
 * Motion app.css cuts the ripple to nothing.
 */
export function pingNowDot(): void {
  requestAnimationFrame(() => {
    const dot = document.querySelector<HTMLElement>("[data-now-dot]");
    if (!dot) return;

    dot.classList.remove(PING_CLASS);
    void dot.offsetWidth;
    dot.classList.add(PING_CLASS);
  });
}
