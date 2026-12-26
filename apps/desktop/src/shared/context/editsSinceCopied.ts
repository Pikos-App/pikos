import type { Page, PageUpdate } from "@pikos/core";

/** What was changed on a copy since it was `made`, as an edit for the page it was copied from. A
 *  tick isn't in it: on a repeating page a status means its series is finished. */
export function editsSinceCopied(copy: Page, made: Page): PageUpdate {
  const hasNewTags = JSON.stringify(copy.tags) !== JSON.stringify(made.tags);

  return {
    ...(copy.title !== made.title && { title: copy.title }),
    ...(copy.subtitle !== made.subtitle && { subtitle: copy.subtitle ?? null }),
    ...(copy.content !== made.content && { content: copy.content }),
    ...(copy.folderId !== made.folderId && { folderId: copy.folderId }),
    ...(copy.priority !== made.priority && { priority: copy.priority }),
    ...(hasNewTags && { tags: copy.tags }),
  };
}
