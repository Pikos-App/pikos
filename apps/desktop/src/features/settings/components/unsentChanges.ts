import type { ICloudSync } from "../hooks/useICloudSync";

/** What an action that would lose or fight iCloud sync's unsent changes has to do about them. */
export interface UnsentChanges {
  isWaiting: boolean;
  /** Said beside a button that's off, away from the notice that explains it in full. */
  waitingNote: string | null;
  /** The first sentence of what going ahead costs, while sync is stuck. */
  stuck: { count: number; text: string } | null;
}

export const NOTHING_UNSENT: UnsentChanges = { isWaiting: false, stuck: null, waitingNote: null };

export function unsentChanges({
  error,
  state,
}: Pick<ICloudSync, "error" | "state">): UnsentChanges {
  if (state === null) {
    const isReading = error === null;
    if (isReading) return { ...NOTHING_UNSENT, isWaiting: true };

    return {
      ...NOTHING_UNSENT,
      stuck: { count: 0, text: "Pikos couldn’t tell what has reached iCloud." },
    };
  }

  const { guard, toSend } = state;
  if (guard === "sending") {
    const isReceiving = toSend === 0;
    return {
      isWaiting: true,
      stuck: null,
      waitingNote: isReceiving
        ? "Opens again once changes from iCloud are here."
        : "Opens again once this Mac’s changes have reached iCloud.",
    };
  }

  if (guard === "stuck") {
    return {
      ...NOTHING_UNSENT,
      stuck: {
        count: toSend,
        text:
          toSend === 1
            ? "1 change hasn’t reached iCloud yet."
            : `${toSend.toLocaleString()} changes haven’t reached iCloud yet.`,
      },
    };
  }

  return NOTHING_UNSENT;
}

/** The warning a confirm carries, or nothing while there's nothing to lose. */
export function lossWarning({ stuck }: UnsentChanges, action: "Delete" | "Restore"): string {
  if (!stuck) return "";

  const lost =
    stuck.count === 0
      ? "may miss your latest changes"
      : `never get ${stuck.count === 1 ? "it" : "them"}`;

  return ` ${stuck.text} ${action} now and your other devices ${lost}.`;
}
