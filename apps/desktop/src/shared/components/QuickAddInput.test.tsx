import { parseInput, quickAddHighlightTokens } from "@pikos/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { QuickAddInput } from "./QuickAddInput";

afterEach(cleanup);

function renderLine(line: string, folderColor: string | null) {
  const parsed = parseInput(line);
  const title = parsed.type === "finite" ? parsed.inputs[0]!.title : parsed.input.title;
  const { container } = render(
    <QuickAddInput
      folderColor={folderColor}
      onChange={() => {}}
      textClassName="text-2xl"
      tokens={quickAddHighlightTokens(line, title)}
      value={line}
    />
  );

  return (kind: string) => container.querySelector<HTMLElement>(`[data-token="${kind}"]`);
}

describe("QuickAddInput", () => {
  it("draws each kind of parsed word as its own pill", () => {
    const token = renderLine("Call Sam tomorrow !high #work ~Personal", "#3b82f6");

    expect(token("when")?.textContent).toBe("tomorrow");
    expect(token("when")?.className).toContain("bg-interactive-primary/15");
    expect(token("priority")?.textContent).toBe("!high");
    expect(token("priority")?.className).toContain("bg-due-soon/15");
    expect(token("tag")?.textContent).toBe("#work");
    expect(token("tag")?.className).toContain("bg-surface-chip");
    expect(token("folder")?.textContent).toBe("~Personal");
    expect(token("folder")?.style.backgroundColor).toContain("color-mix");
  });

  it("leaves a folder pill grey when the text names no folder", () => {
    const token = renderLine("Call Sam ~Nowhere", null);

    expect(token("folder")?.className).toContain("bg-surface-chip");
    expect(token("folder")?.style.backgroundColor).toBe("");
  });
});
