import type { StorageAdapter } from "@pikos/core";

import { STORAGE_KEYS } from "@/shared/constants/storage";
import { postNotice } from "@/shared/events/noticeBus";
import { getKeyValueStore } from "@/shared/kv";
import { createLogger } from "@/shared/logger";

const log = createLogger("plantTutorial");

export const TUTORIAL_FAILED_NOTICE =
  "Pikos couldn’t add its Start here pages. Everything else works as normal.";

/**
 * Plants the tutorial on a first launch and returns whether the workspace was empty before it. A
 * failure never blocks the workspace, since an error screen would lock someone out of a database
 * that works, so it opens empty and a notice says why.
 */
export async function plantTutorial(adapter: StorageAdapter): Promise<boolean> {
  try {
    const { seedTutorial } = await import("@seeds/tutorial");
    const folderId = await seedTutorial(adapter);
    if (folderId === null) return false;

    getKeyValueStore().setItem(STORAGE_KEYS.starterFolderId, JSON.stringify(folderId));

    // Stryker disable next-line StringLiteral: log text
    log.info("Tutorial seed planted");
    return true;
  } catch (error) {
    // Stryker disable next-line StringLiteral: log text
    log.error("Tutorial seed failed, continuing with an empty workspace", error);
    postNotice(TUTORIAL_FAILED_NOTICE, 8000);
    return true;
  }
}

/** Run on opening and when the day turns. One that fails costs a lesson shown as overdue until the next. */
export async function clearLapsedLessonDates(adapter: StorageAdapter): Promise<void> {
  try {
    await adapter.clearLapsedFirstRunDates();
  } catch (error) {
    // Stryker disable next-line StringLiteral: log text
    log.error("Clearing the starter pages' past dates failed", error);
  }
}
