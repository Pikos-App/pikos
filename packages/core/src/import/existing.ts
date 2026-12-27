import type { ImportedPage } from "../types";
import { isOpen } from "../utils/page";
import type { ImportPlan } from "./types";
import { cleanTitle } from "./utils";

/** The plan with each page whose file already came in marked with the page it made. */
export function markExisting(plan: ImportPlan, imported: ImportedPage[]): ImportPlan {
  const idByPath = new Map(imported.map(({ id, importPath }) => [importPath, id]));

  return {
    ...plan,
    pages: plan.pages.map((page) => {
      const existingId = page.importPath && idByPath.get(page.importPath);

      return existingId ? { ...page, existingId } : page;
    }),
  };
}

export interface ImportChoices {
  skipCompleted: boolean;
  skipExisting: boolean;
}

/** The plan with only the pages to bring in, and the existing pages a `[[link]]` in one of them
 *  can still mean by their file's title. */
export function choosePages(
  plan: ImportPlan,
  { skipCompleted, skipExisting }: ImportChoices
): ImportPlan {
  const pages = plan.pages.filter((page) => {
    const isSkipped =
      (skipExisting && page.existingId !== undefined) || (skipCompleted && !isOpen(page));

    return !isSkipped;
  });
  const existing = plan.pages.flatMap(({ existingId, title }) =>
    skipExisting && existingId ? [{ id: existingId, title: cleanTitle(title) }] : []
  );

  return { ...plan, existing, pages };
}
