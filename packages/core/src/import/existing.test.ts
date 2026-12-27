import { describe, expect, it } from "vitest";

import { choosePages, markExisting } from "./existing";
import { parseMarkdownVault } from "./markdown";

const FILES = [
  { content: "", path: "Projects/Plan.md" },
  { content: "---\nstatus: done\n---\n", path: "Shipped.md" },
  { content: "", path: "New.md" },
];
const IMPORTED = [
  { id: "plan", importPath: "Notes/Projects/Plan.md" },
  { id: "shipped", importPath: "Notes/Shipped.md" },
];

const titles = (pages: { title: string }[]) => pages.map((p) => p.title);

describe("importing a vault again", () => {
  const plan = markExisting(parseMarkdownVault(FILES, "/vaults/Notes"), IMPORTED);

  it("leaves out the files already brought in, and keeps them for links", () => {
    const chosen = choosePages(plan, { skipCompleted: false, skipExisting: true });

    expect(titles(chosen.pages)).toEqual(["New"]);
    expect(chosen.existing).toEqual([
      { id: "plan", title: "Plan" },
      { id: "shipped", title: "Shipped" },
    ]);
  });

  it("brings every file in again when asked, less the completed ones when asked", () => {
    const all = choosePages(plan, { skipCompleted: false, skipExisting: false });
    const open = choosePages(plan, { skipCompleted: true, skipExisting: false });

    expect(titles(all.pages)).toEqual(["Plan", "Shipped", "New"]);
    expect(all.existing).toEqual([]);
    expect(titles(open.pages)).toEqual(["Plan", "New"]);
  });

  it("takes another vault's file at the same path for a new one", () => {
    const other = markExisting(parseMarkdownVault(FILES, "/vaults/Work"), IMPORTED);
    const chosen = choosePages(other, { skipCompleted: false, skipExisting: true });

    expect(chosen.pages).toHaveLength(3);
  });

  it("knows an accented name however the disk spells it", () => {
    const [page] = parseMarkdownVault([{ content: "", path: "Cafe\u0301.md" }], "/Notes/").pages;

    expect(page!.importPath).toBe("Notes/Caf\u00e9.md");
  });
});
