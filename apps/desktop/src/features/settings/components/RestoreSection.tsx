// The read half of the backups taken before a migration and before an import, listed where people look
// when something has gone wrong.

import type { BackupEntry, BackupKind, StorageAdapter } from "@pikos/core";
import { formatClockTime, storageErrorUserMessage, toStorageError } from "@pikos/core";
import { format } from "date-fns";
import { CircleAlert, CloudUpload, RotateCcw } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsRowStatus,
} from "@/shared/components/SettingsGroup";
import { createLogger } from "@/shared/logger";

import { lossWarning, NOTHING_UNSENT, type UnsentChanges } from "./unsentChanges";

const log = createLogger("RestoreSection");

/** What each snapshot was taken ahead of, in the words of the thing that caused
 *  it rather than the filename prefix that records it. */
const REASON: Record<BackupKind, string> = {
  preImport: "Before an import",
  preMigration: "Before an update changed the workspace",
  preRestore: "Replaced by a restore",
};

function formatSize(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

function formatWhen(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return `${format(at, "MMM d")}, ${formatClockTime(at.getHours(), at.getMinutes())}`;
}

type Load =
  | { status: "loading" }
  | { status: "ready"; backups: BackupEntry[] }
  | { status: "error"; message: string };

/** `storage` comes from the caller because the damaged-workspace screen shows this list
 *  before the workspace counts as loaded, when `useWorkspace().storage` is still null. */
export function RestoreSection({
  isDamaged = false,
  storage,
  unsent = NOTHING_UNSENT,
}: {
  /** The workspace can't be read, so a restore leaves the other devices' pages alone. */
  isDamaged?: boolean;
  storage: StorageAdapter | null;
  unsent?: UnsentChanges;
}) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [chosen, setChosen] = useState<BackupEntry | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!storage) return;
    let live = true;
    storage
      .listBackups()
      .then((backups) => {
        if (live) setLoad({ backups, status: "ready" });
      })
      .catch((err: unknown) => {
        log.error("could not read the backups directory", err);
        if (live) {
          setLoad({
            message: storageErrorUserMessage(toStorageError(err), "reading your backups"),
            status: "error",
          });
        }
      });
    return () => {
      live = false;
    };
  }, [storage]);

  async function confirmRestore() {
    if (!storage || !chosen) return;
    if (unsent.isWaiting) {
      setChosen(null);
      return;
    }

    setRestoring(true);
    setFailure(null);
    try {
      // On success this never returns: the app replaces the workspace and
      // restarts into it. Reaching the line below means it refused.
      await storage.restoreBackup(chosen.fileName);
    } catch (err: unknown) {
      log.error("restore refused", err);
      setFailure(storageErrorUserMessage(toStorageError(err), "restoring that backup"));
      setRestoring(false);
      setChosen(null);
    }
  }

  const effect = isDamaged
    ? "If this workspace syncs with iCloud, newer pages already in iCloud are kept. If sync is off afterwards, turn it on to get them back."
    : "If this workspace syncs with iCloud, the backup replaces it on every device that syncs it, not just this Mac. Everything you have now is kept as a backup of its own, so you can come straight back.";

  // Nothing to restore means nothing to show: an empty state would explain a thing you can't act on,
  // since Pikos takes the backups, in the panel people open when they are already worried.
  if (load.status === "loading" || (load.status === "ready" && load.backups.length === 0)) {
    return null;
  }

  // The read failing is worth saying out loud: the backups may be there and unreadable,
  // which is the opposite of there being none.
  if (load.status === "error") {
    return (
      <RestorePanel>
        <SettingsCard className="pt-[10px]">
          <SettingsRowStatus icon={<CircleAlert className="size-3.5" />}>
            {load.message}
          </SettingsRowStatus>
        </SettingsCard>
      </RestorePanel>
    );
  }

  return (
    <RestorePanel>
      <SettingsCard>
        {load.backups.map((backup) => (
          <SettingsRow
            description={`${formatWhen(backup.createdAt)} · ${formatSize(backup.bytes)}`}
            key={backup.fileName}
            label={REASON[backup.kind]}
          >
            <Button
              aria-label={`Restore the backup from ${formatWhen(backup.createdAt)}`}
              disabled={restoring || unsent.isWaiting}
              onClick={() => setChosen(backup)}
              variant="raised"
            >
              <RotateCcw className="size-3.5 text-text-secondary" />
              Restore
            </Button>
          </SettingsRow>
        ))}
        {unsent.waitingNote && (
          <SettingsRowStatus icon={<CloudUpload className="size-3.5" />} tone="quiet">
            {unsent.waitingNote}
          </SettingsRowStatus>
        )}
        {failure && (
          <SettingsRowStatus icon={<CircleAlert className="size-3.5" />} role="alert">
            {failure}
          </SettingsRowStatus>
        )}
      </SettingsCard>

      <ConfirmDialog
        action={{ label: "Restore and restart", onSelect: () => void confirmRestore() }}
        busy={restoring}
        cancelLabel="Keep current data"
        description={
          chosen
            ? `Pikos will close, put this backup in place, and open again. ${effect}${lossWarning(unsent, "Restore")}`
            : ""
        }
        onOpenChange={(open) => {
          if (!open && !restoring) setChosen(null);
        }}
        open={chosen !== null}
        title={chosen ? `Restore the workspace from ${formatWhen(chosen.createdAt)}?` : ""}
      />
    </RestorePanel>
  );
}

/** The heading travels with the contents, so hiding one hides the other. */
function RestorePanel({ children }: { children: ReactNode }) {
  return (
    <SettingsGroup
      description="Pikos snapshots your workspace before anything that rewrites it. Put one back if something has gone wrong."
      title="Restore"
    >
      {children}
    </SettingsGroup>
  );
}
