import type { PageSummary } from "@pikos/core";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useUI } from "@/shared/context/UIContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import { useBlockHighlight } from "./useBlockHighlight";

const head = { id: "standup", title: "Head" } as PageSummary;
const laterDate = { id: "standup", originalDate: "2026-03-11", title: "Later" } as PageSummary & {
  originalDate: string;
};
const other = { id: "lunch", title: "Other" } as PageSummary;

const scrolledTo: (string | null)[] = [];

beforeEach(() => {
  scrolledTo.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this.textContent);
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Block({
  name,
  pages,
  reveals,
}: {
  name: string;
  pages: PageSummary[];
  reveals?: boolean;
}) {
  const { highlightRef, isHighlighted } = useBlockHighlight(
    pages,
    reveals === undefined ? {} : { reveals }
  );

  return (
    <button aria-current={isHighlighted} ref={highlightRef}>
      {name}
    </button>
  );
}

function Grid() {
  const { flashPageBlock } = useUI();
  return (
    <>
      <button onClick={() => flashPageBlock("standup")}>flash</button>
      <Block name="head" pages={[head]} />
      <Block name="second half" pages={[head]} reveals={false} />
      <Block name="later date" pages={[laterDate]} />
      <Block name="other" pages={[other]} />
      <Block name="+2" pages={[other, head]} />
    </>
  );
}

describe("useBlockHighlight", () => {
  it("marks the page and the pill hiding it for a moment, not a repeat's later dates", () => {
    vi.useFakeTimers();
    renderWithProviders(<Grid />);
    const marked = () =>
      screen.queryAllByRole("button", { current: true }).map((el) => el.textContent);
    expect(marked()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "flash" }));
    expect(marked()).toEqual(["head", "second half", "+2"]);
    expect(scrolledTo).toEqual(["head", "+2"]);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(marked()).toEqual([]);
  });
});
