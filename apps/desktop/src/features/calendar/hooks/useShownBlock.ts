import type { PageSummary } from "@pikos/core";
import { useSyncExternalStore } from "react";

import { usePages } from "@/shared/context/PagesContext";

import { blockKey } from "../utils/blockKeys";
import { cadencePhrase, repeatsPhrase } from "../utils/blockLabel";
import { blockTitlePreview, subscribeBlockTitlePreview } from "../utils/blockTitlePreview";

interface ShownBlock {
  folderColor: string | undefined;
  /** The title being typed names a repeat that isn't saved yet. */
  isRepeatTyped: boolean;
  /** For drawing and naming the block only: a write goes to the page itself. */
  page: PageSummary;
  repeats: string | null;
}

/** What a calendar block draws: its page, or while its title is typed, what the title reads as. */
export function useShownBlock(page: PageSummary, folderColor: string | undefined): ShownBlock {
  const { recurrenceRules } = usePages();
  const key = blockKey(page);
  const preview = useSyncExternalStore(subscribeBlockTitlePreview, () => blockTitlePreview(key));

  return {
    folderColor: preview ? preview.folderColor : folderColor,
    isRepeatTyped: !!preview?.rrule,
    page: preview ? { ...page, title: preview.title } : page,
    repeats: preview?.rrule ? cadencePhrase(preview.rrule) : repeatsPhrase(page, recurrenceRules),
  };
}
