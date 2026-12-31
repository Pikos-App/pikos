import type { Waits } from "./bridge";

const BASE_PAUSE_MS = 300;

/** The most typing that is lost, in time, when iOS ends this process under someone who hasn't paused. */
const BASE_MAX_WAIT_MS = 1000;

/** The desktop's limit on how long typing can sit unsaved. */
const LONGEST_MAX_WAIT_MS = 5000;

/** A send carries the whole document, which holds up the app's main thread for as long as the page is
 *  long, not the edit. This rate leaves pages under about 80,000 words on the base waits and reaches
 *  the limit near 400,000. */
const DOC_POSITIONS_PER_MS = 500;

/** How long typing waits before the document goes to the host: long enough for a burst to go as one,
 *  short enough that a flush as the app leaves rarely has anything to do. */
export function sendDelayFor(docSize: number): Waits {
  const scaled = docSize / DOC_POSITIONS_PER_MS;
  const maxWaitMs = Math.round(Math.min(LONGEST_MAX_WAIT_MS, Math.max(BASE_MAX_WAIT_MS, scaled)));

  return { maxWaitMs, pauseMs: Math.round((maxWaitMs / BASE_MAX_WAIT_MS) * BASE_PAUSE_MS) };
}
