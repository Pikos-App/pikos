/**
 * A toast's countdown: one compositor animation that drains its bar and ends the toast when it
 * runs out, so nothing in script touches the toast between mount and dismiss. Holding resets it
 * to full, as hovering or focusing a toast always has, and releasing starts it again.
 *
 * It keeps running under Reduce Motion: it's a timer, not motion, and app.css's reduced-motion
 * rule doesn't reach `element.animate`, so it drains at its real pace there too.
 */
export interface Countdown {
  hold: () => void;
  release: () => void;
  /** Back to full, still held if it was: the toast now says something new. */
  restart: () => void;
  /** Ends it without finishing: the toast was acted on or went away. */
  stop: () => void;
}

export function startCountdown(bar: HTMLElement, duration: number, onEnd: () => void): Countdown {
  const drain = bar.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], {
    duration,
    easing: "linear",
    fill: "forwards",
  });
  let isStopped = false;
  drain.addEventListener("finish", () => {
    if (!isStopped) onEnd();
  });

  return {
    hold() {
      drain.pause();
      drain.currentTime = 0;
    },
    release() {
      if (!isStopped) drain.play();
    },
    restart() {
      drain.currentTime = 0;
    },
    stop() {
      isStopped = true;
      drain.cancel();
    },
  };
}
