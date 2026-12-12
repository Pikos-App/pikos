import type { StorageAdapter } from "@pikos/core";

import { postNotice } from "@/shared/events/noticeBus";
import { createLogger } from "@/shared/logger";

const log = createLogger("plantTutorial");

export const TUTORIAL_FAILED_NOTICE =
  "Pikos couldn't add its Start here pages. Everything else works as normal.";

/**
 * Plants the tutorial on a first launch and returns the welcome page to open. A failure never
 * blocks the workspace, since an error screen would lock someone out of a database that works, so
 * it opens empty and a notice says why.
 */
export async function plantTutorial(
  adapter: StorageAdapter
): Promise<{ folderId: string; pageId: string } | null> {
  try {
    const { seedTutorial } = await import("@seeds/tutorial");
    const seeded = await seedTutorial(adapter);
    if (!seeded) return null;

    // Stryker disable next-line StringLiteral: log text
    log.info("Tutorial seed planted");
    return { folderId: seeded.folderId, pageId: seeded.welcomePageId };
  } catch (error) {
    // Stryker disable next-line StringLiteral: log text
    log.error("Tutorial seed failed, continuing with an empty workspace", error);
    postNotice(TUTORIAL_FAILED_NOTICE, 8000);
    return null;
  }
}
