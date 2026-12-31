import type { RescheduleVirtualResult, SplitSeriesResult } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useUI } from "@/shared/context/UIContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { Keyboard } from "@/shared/keyboard/registry";
import { onFlushPending } from "@/shared/pendingWrites";
import { useHeldPages } from "@/shared/viewCache/useHeldPages";
import { renderWithProviders } from "@/test/renderWithProviders";
import { usePagesNow } from "@/test/usePagesNow";

import { useSeriesMove } from "./SeriesMoveContext";

interface Seeded {
  other: string;
  plain: string;
  ruleId: string;
  series: string;
  walk: string;
}

function Harness() {
  const { selectWorkspace } = useWorkspace();
  const pages = usePagesNow();
  const held = useHeldPages();
  const { dropDates, moveDates, moveOccurrence } = useSeriesMove();
  const { toastItems } = useUndoDelete();
  const { activePageId, openPage } = useUI();
  const [ids, setIds] = useState<Seeded | null>(null);

  async function daily(title: string, start: string) {
    const page = await pages.createPage({ title });
    await pages.scheduleOnce(page.id, start);
    const rule = await pages.createRecurrence({
      pageId: page.id,
      rrule: "FREQ=DAILY",
      scheduledStart: start,
      timezone: "America/New_York",
    });
    return { id: page.id, ruleId: rule.id };
  }

  async function seed() {
    await selectWorkspace();
    const series = await daily("Standup", "2099-01-05T09:00:00");
    const walk = await daily("Walk", "2099-01-05T18:00:00");
    const plain = await pages.createPage({ title: "Groceries" });
    const other = await pages.createPage({ title: "Laundry" });
    setIds({
      other: other.id,
      plain: plain.id,
      ruleId: series.ruleId,
      series: series.id,
      walk: walk.id,
    });
  }

  const startOf = (id: string) => held?.find((p) => p.id === id)?.scheduledStart ?? "none";

  return (
    <>
      <button onClick={() => void seed()}>Seed</button>
      {ids && (
        <>
          <button onClick={() => moveDates([{ pageId: ids.plain, start: "2099-02-01" }])}>
            Move the plain page
          </button>
          <button onClick={() => moveDates([{ pageId: ids.series, start: "2099-01-07T10:00:00" }])}>
            Move the series
          </button>
          <button
            onClick={() =>
              moveDates([
                { pageId: ids.series, start: "2099-01-07T10:00:00" },
                { pageId: ids.walk, start: "2099-01-07T19:00:00" },
                { pageId: ids.plain, start: "2099-01-07" },
              ])
            }
          >
            Move all three
          </button>
          <button onClick={() => dropDates([{ pageId: ids.plain, start: "2099-02-01" }])}>
            Drop the plain page
          </button>
          <button onClick={() => dropDates([{ pageId: ids.plain, start: "2099-02-02" }])}>
            Drop the plain page a day later
          </button>
          <button onClick={() => dropDates([{ pageId: ids.plain, start: "2099-02-03" }])}>
            Drop the plain page two days later
          </button>
          <button onClick={() => dropDates([{ pageId: ids.other, start: "2099-02-05" }])}>
            Drop the other page
          </button>
          <button onClick={() => dropDates([{ pageId: ids.series, start: "2099-01-07T10:00:00" }])}>
            Drop the series
          </button>
          <button
            onClick={() =>
              dropDates([
                { pageId: ids.plain, start: "2099-02-01" },
                { pageId: ids.other, start: "2099-02-01" },
              ])
            }
          >
            Drop two plain pages
          </button>
          {toastItems.map((toast) => (
            <button key={toast.id} onClick={toast.action?.onClick}>
              {toast.label}
            </button>
          ))}
          <button
            onClick={() =>
              moveOccurrence({
                originalDate: "2099-01-09",
                pageId: ids.series,
                ruleId: ids.ruleId,
                start: "2099-01-10T11:00:00",
              })
            }
          >
            Move a later date
          </button>
          <button onClick={() => openPage(ids.series)}>Show the series</button>
          <p>Open {activePageId === ids.series ? "the series" : activePageId}</p>
          <p>Standup {startOf(ids.series)}</p>
          <p>Walk {startOf(ids.walk)}</p>
          <p>Groceries {startOf(ids.plain)}</p>
          <p>Laundry {startOf(ids.other)}</p>
        </>
      )}
    </>
  );
}

/** The split runs on the real writer only, so the mock answers with what it would return. */
function stubSplit() {
  return vi.spyOn(MockStorageAdapter.prototype, "splitSeries").mockImplementation(async function (
    this: MockStorageAdapter,
    { ruleId }
  ) {
    const endedRule = (await this.listRecurrenceRules()).find((rule) => rule.id === ruleId);
    if (!endedRule) throw new Error(`no rule ${ruleId}`);
    const page = await this.createPage({
      content: "",
      folderId: null,
      priority: 0,
      status: "not_started",
      tags: [],
      title: "Standup",
    });

    return { endedRule, page, restRule: { ...endedRule, id: "rest", pageId: page.id } };
  });
}

async function setup() {
  renderWithProviders(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Seed" }));
  await screen.findByRole("button", { name: "Move the series" });
}

describe("SeriesMoveProvider", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("moves a plain page at once, with no question", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move the plain page" }));

    expect(await screen.findByText("Groceries 2099-02-01")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks before moving a repeating page, and Cancel moves nothing", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move the series" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Move “Standup”?" });
    for (const name of ["This date", "All dates", "Cancel"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(screen.getByText("Standup 2099-01-05T09:00:00")).toBeInTheDocument();
  });

  it("moves the whole series on All dates", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move the series" }));
    fireEvent.click(await screen.findByRole("button", { name: "All dates" }));

    expect(await screen.findByText("Standup 2099-01-07T10:00:00")).toBeInTheDocument();
  });

  it("moves the one date on This date", async () => {
    const spy = vi.spyOn(MockStorageAdapter.prototype, "rescheduleVirtualOccurrence");
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move the series" }));
    fireEvent.click(await screen.findByRole("button", { name: "This date" }));

    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          originalDate: "2099-01-05",
          scheduledStart: "2099-01-07T10:00:00",
        })
      )
    );
  });

  it("leaves the moved date open in place of the series on This date", async () => {
    const spy = vi.spyOn(MockStorageAdapter.prototype, "rescheduleVirtualOccurrence");
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Show the series" }));
    expect(screen.getByText("Open the series")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Move the series" }));
    fireEvent.click(await screen.findByRole("button", { name: "This date" }));

    await waitFor(() => expect(spy).toHaveBeenCalled());
    const moved = await (spy.mock.results[0]!.value as Promise<RescheduleVirtualResult>);
    expect(moved.clone?.scheduledStart).toBe("2099-01-07T10:00:00");
    expect(await screen.findByText(`Open ${moved.clone?.id}`)).toBeInTheDocument();
  });

  it("hands the editor's unsaved body to the series before copying its date", async () => {
    const spy = vi.spyOn(MockStorageAdapter.prototype, "rescheduleVirtualOccurrence");
    const editor = vi.fn();
    const stopFlushing = onFlushPending(editor);
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move the series" }));
    fireEvent.click(await screen.findByRole("button", { name: "This date" }));

    await waitFor(() => expect(spy).toHaveBeenCalled());
    stopFlushing();
    expect(editor.mock.invocationCallOrder[0]).toBeLessThan(spy.mock.invocationCallOrder[0]!);
  });

  it("asks once for a drop of several repeating pages, and moves a plain one at once", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move all three" }));

    expect(await screen.findByText("Groceries 2099-01-07")).toBeInTheDocument();
    const question = await screen.findByRole("alertdialog", { name: "Move 2 pages?" });
    expect(question).toHaveAccessibleDescription("They repeat.");
    fireEvent.click(screen.getByRole("button", { name: "All dates" }));
    expect(await screen.findByText("Standup 2099-01-07T10:00:00")).toBeInTheDocument();
    expect(await screen.findByText("Walk 2099-01-07T19:00:00")).toBeInTheDocument();
  });

  it("moves the series by as many days as a later date moved, on All dates", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move a later date" }));
    fireEvent.click(await screen.findByRole("button", { name: "All dates" }));

    expect(await screen.findByText("Standup 2099-01-06T11:00:00")).toBeInTheDocument();
  });

  it("moves only the later date on This date", async () => {
    const spy = vi.spyOn(MockStorageAdapter.prototype, "rescheduleVirtualOccurrence");
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move a later date" }));
    fireEvent.click(await screen.findByRole("button", { name: "This date" }));

    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          originalDate: "2099-01-09",
          scheduledStart: "2099-01-10T11:00:00",
        })
      )
    );
    expect(screen.getByText("Standup 2099-01-05T09:00:00")).toBeInTheDocument();
  });

  it("splits the series at a later date on This and following dates", async () => {
    const spy = vi.spyOn(MockStorageAdapter.prototype, "splitSeries");
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move a later date" }));
    fireEvent.click(await screen.findByRole("button", { name: "This and following dates" }));

    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          originalDate: "2099-01-09",
          scheduledStart: "2099-01-10T11:00:00",
        })
      )
    );
  });

  it("leaves the new series open in place of the ended one on This and following dates", async () => {
    const split = stubSplit();
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Show the series" }));

    fireEvent.click(screen.getByRole("button", { name: "Move a later date" }));
    fireEvent.click(await screen.findByRole("button", { name: "This and following dates" }));

    await waitFor(() => expect(split).toHaveBeenCalled());
    const { page } = await (split.mock.results[0]!.value as Promise<SplitSeriesResult>);
    expect(await screen.findByText(`Open ${page.id}`)).toBeInTheDocument();
  });

  it("hands the editor's unsaved body to the series before splitting it", async () => {
    const split = stubSplit();
    const editor = vi.fn();
    const stopFlushing = onFlushPending(editor);
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move a later date" }));
    fireEvent.click(await screen.findByRole("button", { name: "This and following dates" }));

    await waitFor(() => expect(split).toHaveBeenCalled());
    stopFlushing();
    expect(editor.mock.invocationCallOrder[0]).toBeLessThan(split.mock.invocationCallOrder[0]!);
  });

  it("fills only This date, which Return picks, and borders the wider answers", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move a later date" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Move “Standup”?" });
    const button = (name: string) => within(dialog).getByRole("button", { name });
    expect(button("This date")).toHaveAttribute("data-variant", "primary");
    expect(button("This date")).toHaveFocus();
    for (const name of ["All dates", "This and following dates", "Cancel"]) {
      expect(button(name)).toHaveAttribute("data-variant", "default");
    }
  });

  it("offers no This and following dates on the series' first date, which All dates already moves", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move the series" }));
    await screen.findByRole("alertdialog", { name: "Move “Standup”?" });

    expect(
      screen.queryByRole("button", { name: "This and following dates" })
    ).not.toBeInTheDocument();
  });

  // qa: LIST-23:3
  it("offers Undo for a plain page dropped on a date, which puts it back undated", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Drop the plain page" }));
    expect(await screen.findByText("Groceries 2099-02-01")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^“Groceries” moved to .*Feb/ }));

    expect(await screen.findByText("Groceries none")).toBeInTheDocument();
  });

  it("keeps one notice for three drops of a page, whose Undo puts it back before the first", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Drop the plain page" }));
    await screen.findByText("Groceries 2099-02-01");
    fireEvent.click(screen.getByRole("button", { name: "Drop the plain page a day later" }));
    await screen.findByText("Groceries 2099-02-02");
    fireEvent.click(screen.getByRole("button", { name: "Drop the plain page two days later" }));
    await screen.findByText("Groceries 2099-02-03");

    const notice = await screen.findByRole("button", { name: /^“Groceries” moved to .*Feb 3/ });
    expect(screen.getAllByRole("button", { name: /^“Groceries” moved/ })).toHaveLength(1);
    fireEvent.click(notice);
    expect(await screen.findByText("Groceries none")).toBeInTheDocument();
  });

  it("replaces the notice for a drop of another page, whose Undo is that drop's", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Drop the plain page" }));
    await screen.findByRole("button", { name: /^“Groceries” moved/ });
    fireEvent.click(screen.getByRole("button", { name: "Drop the other page" }));

    const notice = await screen.findByRole("button", { name: /^“Laundry” moved/ });
    expect(screen.queryByRole("button", { name: /^“Groceries” moved/ })).not.toBeInTheDocument();
    fireEvent.click(notice);
    expect(await screen.findByText("Laundry none")).toBeInTheDocument();
    expect(screen.getByText("Groceries 2099-02-01")).toBeInTheDocument();
  });

  it("undoes repeated drops of a page on Cmd+Z, back to before the first", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Drop the plain page" }));
    await screen.findByText("Groceries 2099-02-01");
    fireEvent.click(screen.getByRole("button", { name: "Drop the plain page a day later" }));
    await screen.findByRole("button", { name: /^“Groceries” moved to .*Feb 2/ });
    Keyboard.runCommand("Undo delete");

    expect(await screen.findByText("Groceries none")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^“Groceries” moved/ })).not.toBeInTheDocument();
  });

  it("offers no Undo for a repeating page's drop, whose date became a page of its own", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Drop the series" }));
    fireEvent.click(await screen.findByRole("button", { name: "All dates" }));

    const notice = await screen.findByRole("button", { name: "Every date of “Standup” moved" });
    fireEvent.click(notice);
    expect(screen.getByText("Standup 2099-01-07T10:00:00")).toBeInTheDocument();
  });

  it("offers no Undo for a move that isn't a drop", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move the plain page" }));

    expect(await screen.findByText("Groceries 2099-02-01")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Groceries/ })).not.toBeInTheDocument();
  });

  it("names the day when several plain pages are dropped on it, with one Undo", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Drop two plain pages" }));

    const notice = await screen.findByRole("button", { name: /^Moved 2 pages to .*Feb/ });
    fireEvent.click(notice);
    expect(await screen.findByText("Groceries none")).toBeInTheDocument();
  });

  it.each([
    ["Move the series", "This date", /^This date of “Standup” moved to .*Jan.*, 10:00am$/],
    ["Move the series", "All dates", "Every date of “Standup” moved"],
    ["Move a later date", "This date", /^This date of “Standup” moved to .*Jan.*, 11:00am$/],
    ["Move a later date", "All dates", "Every date of “Standup” moved"],
    ["Move a later date", "This and following dates", "“Standup” moved from this date on"],
    ["Move all three", "This date", "Moved one date of 2 pages"],
    ["Move all three", "All dates", "Moved every date of 2 pages"],
  ])("%s, answered %s, says what moved", async (gesture, choice, notice) => {
    stubSplit();
    await setup();

    fireEvent.click(screen.getByRole("button", { name: gesture }));
    fireEvent.click(await screen.findByRole("button", { name: choice }));

    expect(await screen.findByRole("button", { name: notice })).toBeInTheDocument();
  });

  it.each([
    ["Move the series", "This date", "rescheduleVirtualOccurrence"],
    ["Move the series", "All dates", "updateRecurrenceRule"],
    ["Move a later date", "This date", "rescheduleVirtualOccurrence"],
    ["Move a later date", "This and following dates", "splitSeries"],
  ] as const)(
    "%s, answered %s, says only that it failed when the write does",
    async (gesture, choice, write) => {
      await setup();
      vi.spyOn(MockStorageAdapter.prototype, write).mockRejectedValue(new Error("disk full"));

      fireEvent.click(screen.getByRole("button", { name: gesture }));
      fireEvent.click(await screen.findByRole("button", { name: choice }));

      expect(
        await screen.findByRole("button", { name: /^Couldn.t|went wrong|failed/i })
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Standup.* moved/ })).not.toBeInTheDocument();
    }
  );
});
