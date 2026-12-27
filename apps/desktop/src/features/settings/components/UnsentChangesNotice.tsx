import { Notice } from "@/shared/components/Notice";

import type { ICloudSyncState } from "../hooks/useICloudSync";

/** Why Delete all data, restore and import are off, and how far along the send is. */
export function UnsentChangesNotice({ state }: { state: ICloudSyncState }) {
  const isReceiving = state.toSend === 0;
  const changes = state.toSend === 1 ? "1 change" : `${state.toSend.toLocaleString()} changes`;

  return (
    <Notice
      title={isReceiving ? "Getting changes from iCloud" : `Sending ${changes} to iCloud`}
      tone="warning"
    >
      {isReceiving
        ? "Delete, restore and import open again once they’re here."
        : "Delete, restore and import open again once everything has gone, so your other devices get it first."}
      {state.sentPercent !== null && (
        <div
          aria-label="Sent to iCloud"
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={state.sentPercent}
          className="mt-[6px] h-[4px] overflow-hidden rounded-full bg-border"
          role="progressbar"
        >
          <div
            className="h-full bg-interactive-primary"
            style={{ width: `${state.sentPercent}%` }}
          />
        </div>
      )}
    </Notice>
  );
}
