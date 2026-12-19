/** How long the bar stays after the last scroll, as the Mac's overlay scroll bar lingers. */
const LINGER_MS = 800;
const MIN_THUMB_PX = 24;
const EDGE_INSET_PX = 2;
/**
 * How soon after the person's last input inside a pane a scroll of that pane still counts as
 * theirs. The Mac keeps sending wheel events through a trackpad's momentum, so a wheel scroll
 * stays inside it until it settles.
 */
const INPUT_WINDOW_MS = 1000;
const INPUT_EVENTS = ["wheel", "keydown", "pointerdown", "touchstart", "touchmove"] as const;

/**
 * Draws a thin bar over whichever pane the person is scrolling, and fades it once scrolling stops.
 * The system's own bars are hidden in app.css: WebKit draws a styled bar in a gutter it reserves,
 * so every pane would lose width to a bar that is invisible at rest. This one floats over the pane
 * and takes no clicks, so it shows where you are without being something to drag. A scroll the app
 * makes itself, like a picker bringing its chosen time into view, draws nothing: the bar would sit
 * over the very thing that scroll revealed. The input has to land inside the pane that scrolls,
 * since the click that opens a picker comes just before the picker scrolls itself.
 */
export function followScrolling() {
  const bar = document.createElement("div");
  bar.setAttribute("aria-hidden", "true");
  bar.toggleAttribute("data-scroll-indicator", true);
  document.body.append(bar);

  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let lastInputAt = Number.NEGATIVE_INFINITY;
  let lastInputTarget: EventTarget | null = null;

  for (const type of INPUT_EVENTS) {
    document.addEventListener(
      type,
      (event) => {
        lastInputAt = performance.now();
        lastInputTarget = event.target;
      },
      { capture: true, passive: true }
    );
  }

  document.addEventListener(
    "scroll",
    (event) => {
      const scroller = event.target;
      if (!(scroller instanceof HTMLElement)) return;

      const isPersonScrolling =
        performance.now() - lastInputAt < INPUT_WINDOW_MS &&
        lastInputTarget instanceof Node &&
        scroller.contains(lastInputTarget);
      if (!isPersonScrolling) return;

      const overflow = scroller.scrollHeight - scroller.clientHeight;
      if (overflow <= 0) return;

      const rect = scroller.getBoundingClientRect();
      const track = scroller.clientHeight - EDGE_INSET_PX * 2;
      const thumb = Math.max(MIN_THUMB_PX, (track * scroller.clientHeight) / scroller.scrollHeight);
      const progress = scroller.scrollTop / overflow;

      bar.style.height = `${thumb}px`;
      bar.style.left = `${rect.left + scroller.clientWidth - bar.offsetWidth - EDGE_INSET_PX}px`;
      bar.style.top = `${rect.top + EDGE_INSET_PX + progress * (track - thumb)}px`;
      bar.toggleAttribute("data-scrolling", true);

      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => bar.removeAttribute("data-scrolling"), LINGER_MS);
    },
    { capture: true, passive: true }
  );
}
