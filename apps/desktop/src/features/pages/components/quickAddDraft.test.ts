import { afterEach, describe, expect, it } from "vitest";

import type { QuickAddDraft } from "./quickAddDraft";
import {
  DRAFT_KEPT_MS,
  forgetQuickAddDraft,
  keepQuickAddDraft,
  recentQuickAddDraft,
} from "./quickAddDraft";

const draft = (text: string): QuickAddDraft => ({
  folderId: null,
  manualTags: [],
  pickedSchedule: null,
  priority: null,
  rrule: null,
  text,
});

afterEach(() => forgetQuickAddDraft());

describe("the Quick Add draft", () => {
  it("comes back when Quick Add opens again within the window", () => {
    keepQuickAddDraft(draft("Book flights for the conf"), 1_000);

    expect(recentQuickAddDraft(1_000 + DRAFT_KEPT_MS)?.text).toBe("Book flights for the conf");
  });

  it("is gone once the window has passed", () => {
    keepQuickAddDraft(draft("Book flights"), 1_000);

    expect(recentQuickAddDraft(1_000 + DRAFT_KEPT_MS + 1)).toBeNull();
  });

  it("is forgotten when Quick Add closes empty, so an older one doesn't come back", () => {
    keepQuickAddDraft(draft("Book flights"), 1_000);
    keepQuickAddDraft(draft("   "), 2_000);

    expect(recentQuickAddDraft(3_000)).toBeNull();
  });

  it("is forgotten once the page is added", () => {
    keepQuickAddDraft(draft("Book flights"), 1_000);
    forgetQuickAddDraft();

    expect(recentQuickAddDraft(1_500)).toBeNull();
  });
});
