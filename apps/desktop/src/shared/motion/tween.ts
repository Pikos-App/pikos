import { EASE_OUT_POINTS } from "@pikos/ui";

/** A Motion transition of `ms` on the app's one curve; Motion counts in seconds. */
export function tween(ms: number) {
  return { duration: ms / 1000, ease: EASE_OUT_POINTS };
}
