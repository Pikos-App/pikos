import { MockStorageAdapter } from "@pikos/core/testing";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { useHeldPages } from "@/shared/viewCache/useHeldPages";
import { renderWithProviders } from "@/test/renderWithProviders";
import { usePagesNow } from "@/test/usePagesNow";

import { useSeriesMove } from "./SeriesMoveContext";

interface Seeded {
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
    setIds({ plain: plain.id, ruleId: series.ruleId, series: series.id, walk: walk.id });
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
          <button onClick={() => dropDates([{ pageId: ids.series, start: "2099-01-07T10:00:00" }])}>
            Drop the series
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
          <p>Standup {startOf(ids.series)}</p>
          <p>Walk {startOf(ids.walk)}</p>
          <p>Groceries {startOf(ids.plain)}</p>
        </>
      )}
    </>
  );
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

  it("asks once for a drop of several repeating pages, and moves a plain one at once", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move all three" }));

    expect(await screen.findByText("Groceries 2099-01-07")).toBeInTheDocument();
    await screen.findByRole("alertdialog", { name: "Move 2 repeating pages?" });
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

  it("splits the series at a later date on This and following", async () => {
    const spy = vi.spyOn(MockStorageAdapter.prototype, "splitSeries");
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move a later date" }));
    fireEvent.click(await screen.findByRole("button", { name: "This and following" }));

    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          originalDate: "2099-01-09",
          scheduledStart: "2099-01-10T11:00:00",
        })
      )
    );
  });

  it("offers no This and following on the series' first date, which All dates already moves", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move the series" }));
    await screen.findByRole("alertdialog", { name: "Move “Standup”?" });

    expect(screen.queryByRole("button", { name: "This and following" })).not.toBeInTheDocument();
  });

  // qa: LIST-23:3
  it("offers Undo for a plain page dropped on a date, which puts it back undated", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Drop the plain page" }));
    expect(await screen.findByText("Groceries 2099-02-01")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Moved “Groceries”" }));

    expect(await screen.findByText("Groceries none")).toBeInTheDocument();
  });

  it("offers no Undo for a repeating page's drop, whose date became a page of its own", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Drop the series" }));
    fireEvent.click(await screen.findByRole("button", { name: "All dates" }));

    expect(await screen.findByText("Standup 2099-01-07T10:00:00")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Moved/ })).not.toBeInTheDocument();
  });

  it("offers no Undo for a move that isn't a drop", async () => {
    await setup();

    fireEvent.click(screen.getByRole("button", { name: "Move the plain page" }));

    expect(await screen.findByText("Groceries 2099-02-01")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Moved/ })).not.toBeInTheDocument();
  });
});
