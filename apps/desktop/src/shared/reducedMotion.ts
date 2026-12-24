import { MotionGlobalConfig } from "framer-motion";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Whether the system asks for reduced motion now. app.css's rule cuts CSS animations only, so every
 * `element.animate` call checks this itself.
 */
export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/**
 * Makes every Motion animation instant while the system asks for reduced motion,
 * and follows the setting when it changes.
 *
 * app.css's reduced-motion rule reaches only CSS animations and transitions.
 * Motion animates from JavaScript and the Web Animations API, so the toast and
 * the panels moved regardless. `MotionConfig reducedMotion="user"` was not
 * enough: it keeps opacity fades and never reaches an imperative `animate()`,
 * which is how a panel springs open.
 */
export function followReducedMotion(): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);

  function apply() {
    MotionGlobalConfig.skipAnimations = query.matches;
  }

  apply();
  query.addEventListener("change", apply);

  return () => query.removeEventListener("change", apply);
}
