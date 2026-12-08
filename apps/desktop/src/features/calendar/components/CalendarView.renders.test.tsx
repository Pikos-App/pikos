import { formatLocalISO } from "@pikos/core";
import { act, screen, waitFor } from "@testing-library/react";
import { setHours, startOfDay } from "date-fns";
import { Profiler, useEffect } from "react";
import { describe, expect, it, vi } from "vitest";

import { CalendarDateProvider } from "@/shared/context/CalendarDateContext";
import { CalendarSettingsProvider } from "@/shared/context/CalendarSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useWorkspaceInternal } from "@/shared/context/WorkspaceContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import { CalendarView } from "./CalendarView";

interface Reached {
  pages?: ReturnType<typeof usePages>;
  workspace?: ReturnType<typeof useWorkspaceInternal>;
}

function Reach({ onReach }: { onReach: (reached: Reached) => void }) {
  const pages = usePages();
  const workspace = useWorkspaceInternal();
  useEffect(() => {
    onReach({ pages, workspace });
  });
  return null;
}

async function settle() {
  for (let i = 0; i < 30; i++) await act(() => new Promise((r) => setTimeout(r, 0)));
}

/** A calendar showing today with a page repeating daily on it, and a count of the commits that
 *  draw any part of the calendar. */
async function calendarWithRepeatingPage() {
  const reach: Reached = {};
  const drawn = { commits: 0 };
  renderWithProviders(
    <CalendarDateProvider>
      <CalendarSettingsProvider>
        <Reach onReach={(next) => Object.assign(reach, next)} />
        <Profiler id="calendar" onRender={() => (drawn.commits += 1)}>
          <CalendarView />
        </Profiler>
      </CalendarSettingsProvider>
    </CalendarDateProvider>
  );
  await waitFor(() => expect(reach.workspace?.storage).toBeTruthy());
  const today = startOfDay(new Date());
  const start = formatLocalISO(setHours(today, 10));
  const end = formatLocalISO(setHours(today, 11));
  const pages = reach.pages!;
  const page = await act(() => pages.createPage({ title: "Standup" }));
  await act(() => pages.scheduleOnce(page.id, start, end));
  await act(() =>
    pages.createRecurrence({
      pageId: page.id,
      rrule: "FREQ=DAILY",
      scheduledEnd: end,
      scheduledStart: start,
      timezone: "UTC",
    })
  );
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: /^Standup/ }).length).toBeGreaterThan(1)
  );
  await settle();
  drawn.commits = 0;
  return { drawn, reach, workspace: reach.workspace! };
}

describe("CalendarView", () => {
  it("draws nothing when a reload finds nothing changed", async () => {
    const { drawn, workspace } = await calendarWithRepeatingPage();
    // The real writer's heal writes nothing when no head moved; the mock's writes every head.
    vi.spyOn(workspace.adapter, "recomputeRecurringSchedules").mockResolvedValue([]);

    await act(() => workspace.reload());
    await settle();

    expect(drawn.commits).toBe(0);
  });

  it("still takes a folder another writer renamed on a reload", async () => {
    const { reach, workspace } = await calendarWithRepeatingPage();
    const folder = await act(() => reach.pages!.createFolder({ name: "Work" }));

    await workspace.adapter.updateFolder(folder.id, { name: "Errands" });
    await act(() => workspace.reload());
    await settle();

    expect(reach.pages!.folders.find((f) => f.id === folder.id)?.name).toBe("Errands");
  });
});
