import { DndContext } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type { PageSummary } from "@pikos/core";
import { pinViewerZone } from "@pikos/core/test/pinViewerZone";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/renderWithProviders";

import { PageListItem } from "./PageListItem";

function makePage(overrides: Partial<PageSummary> = {}): PageSummary {
  return {
    createdAt: "2026-07-01T09:00:00Z",
    detachIsReversible: false,
    folderId: null,
    id: "page-1",
    isRecurring: false,
    priority: 0,
    scheduleLocked: false,
    sortOrder: 0,
    status: "not_started",
    tags: [],
    title: "Weekly 1:1",
    updatedAt: "2026-07-01T09:00:00Z",
    ...overrides,
  };
}

interface ItemHandlers {
  menuActsOn?: number;
  onCompleteSelection?: () => void;
  onDelete?: () => void;
  onSelect?: () => void;
  onSendToDay?: (day: string) => void;
  onSkip?: () => void;
  onToggleStatus?: () => void;
}

function renderItem(page: PageSummary, onRenameStart: () => void, handlers: ItemHandlers = {}) {
  return renderWithProviders(
    <DndContext>
      <SortableContext items={[page.id]} strategy={verticalListSortingStrategy}>
        <PageListItem
          folders={[]}
          isActive={false}
          isRenaming={false}
          isSelected={false}
          menuActsOn={handlers.menuActsOn ?? 1}
          onClearDate={() => {}}
          onCompleteSelection={handlers.onCompleteSelection ?? (() => {})}
          onDelete={handlers.onDelete ?? (() => {})}
          onMoveToFolder={() => {}}
          onPriorityChange={() => {}}
          onRenameCancel={() => {}}
          onRenameCommit={() => {}}
          onRenameStart={onRenameStart}
          onSelect={handlers.onSelect ?? (() => {})}
          onSendToDay={handlers.onSendToDay ?? (() => {})}
          onSkip={handlers.onSkip ?? (() => {})}
          onStopRepeating={() => {}}
          onToggleStatus={handlers.onToggleStatus ?? (() => {})}
          page={page}
        />
      </SortableContext>
    </DndContext>
  );
}

function row(): HTMLElement {
  return screen.getByRole("link", { name: /^Weekly 1:1/ });
}

describe("PageListItem names", () => {
  // A date in another year names its year.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-07T09:00:00Z"));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("reads as one page that opens, its name first, then its date", () => {
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn());

    expect(row()).toHaveAccessibleName("Weekly 1:1, Aug 10");
  });

  it("says a done page is done", () => {
    renderItem(makePage({ status: "done" }), vi.fn());

    expect(row()).toHaveAccessibleName("Weekly 1:1, done");
  });

  it("names its page on the checkbox, so two rows' boxes differ", () => {
    renderItem(makePage(), vi.fn());

    expect(screen.getByRole("checkbox")).toHaveAccessibleName("Complete Weekly 1:1");
  });

  it("names its page on a done page's checkbox", () => {
    renderItem(makePage({ status: "done" }), vi.fn());

    expect(screen.getByRole("checkbox")).toHaveAccessibleName("Reopen Weekly 1:1");
  });

  it("names its page on the date, so two rows on one day differ", () => {
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn());

    expect(screen.getByRole("button", { name: /^Date: / })).toHaveAccessibleName(
      "Date: Aug 10, Weekly 1:1"
    );
  });
});

describe("PageListItem checkbox", () => {
  afterEach(cleanup);

  it("completes on a plain click and skips on Option-click", () => {
    const onSkip = vi.fn();
    const onToggleStatus = vi.fn();
    renderItem(makePage(), vi.fn(), { onSkip, onToggleStatus });

    fireEvent.click(screen.getByRole("checkbox"));
    expect(onToggleStatus).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox"), { altKey: true });
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onToggleStatus).toHaveBeenCalledTimes(1);
  });

  it("reopens a skipped page on any click", () => {
    const onSkip = vi.fn();
    const onToggleStatus = vi.fn();
    renderItem(makePage({ status: "skipped" }), vi.fn(), { onSkip, onToggleStatus });

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("checkbox"), { altKey: true });

    expect(onToggleStatus).toHaveBeenCalledTimes(2);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it("says a skipped page is skipped, and draws neither ticked nor open", () => {
    renderItem(makePage({ status: "skipped" }), vi.fn());

    expect(row()).toHaveAccessibleName("Weekly 1:1, skipped");
    expect(screen.getByRole("checkbox")).toHaveAccessibleName("Reopen Weekly 1:1");
    expect(screen.getByRole("checkbox")).toBePartiallyChecked();
  });
});

describe("PageListItem mirror-lock gating", () => {
  // globals: false in vitest config → @testing-library's auto-cleanup never runs.
  afterEach(cleanup);

  it("double-click starts a rename on a native page", () => {
    const onRenameStart = vi.fn();
    renderItem(makePage(), onRenameStart);

    fireEvent.doubleClick(row());

    expect(onRenameStart).toHaveBeenCalledTimes(1);
  });

  it("double-click does nothing on a schedule-locked (synced) page", () => {
    const onRenameStart = vi.fn();
    renderItem(makePage({ scheduleLocked: true, syncState: "active" }), onRenameStart);

    fireEvent.doubleClick(row());

    expect(onRenameStart).not.toHaveBeenCalled();
  });

  it("context menu offers Rename for a native page", () => {
    renderItem(makePage(), vi.fn());

    fireEvent.contextMenu(row());

    expect(screen.getByText("Rename")).toBeInTheDocument();
  });

  it("context menu omits Rename for a schedule-locked (synced) page", () => {
    renderItem(makePage({ scheduleLocked: true, syncState: "active" }), vi.fn());

    fireEvent.contextMenu(row());

    expect(screen.getByText("Delete")).toBeInTheDocument();
    expect(screen.queryByText("Rename")).not.toBeInTheDocument();
  });

  it("context menu offers Move to Folder for a native page", () => {
    renderItem(makePage(), vi.fn());

    fireEvent.contextMenu(row());

    expect(screen.getByText("Move to folder")).toBeInTheDocument();
  });

  it("context menu omits Move to Folder for a schedule-locked (synced) page", () => {
    renderItem(makePage({ scheduleLocked: true, syncState: "active" }), vi.fn());

    fireEvent.contextMenu(row());

    expect(screen.queryByText("Move to folder")).not.toBeInTheDocument();
  });

  it("context menu's When… offers No date for a scheduled native page", async () => {
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn());

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "When…" }));

    const picker = await screen.findByRole("dialog", { name: "Schedule picker" });
    expect(within(picker).getByRole("button", { name: "No date" })).toBeInTheDocument();
  });

  it("context menu omits When for a schedule-locked (synced) page", () => {
    renderItem(
      makePage({ scheduledStart: "2026-08-10", scheduleLocked: true, syncState: "active" }),
      vi.fn()
    );

    fireEvent.contextMenu(row());

    expect(screen.queryByText("When")).not.toBeInTheDocument();
  });

  it("context menu keeps Move to Folder on a detached page", () => {
    renderItem(makePage({ scheduleLocked: false, syncState: "detached" }), vi.fn());

    fireEvent.contextMenu(row());

    expect(screen.getByText("Move to folder")).toBeInTheDocument();
  });
});

describe("PageListItem repeat mark", () => {
  afterEach(cleanup);

  it("marks a repeating page, so a tick that moves it to its next date reads as done", () => {
    renderItem(makePage({ isRecurring: true, scheduledStart: "2026-08-10" }), vi.fn());

    expect(screen.getByRole("img", { name: "Repeat" })).toBeInTheDocument();
  });

  it("leaves a one-off page unmarked", () => {
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn());

    expect(screen.queryByRole("img", { name: "Repeat" })).not.toBeInTheDocument();
  });
});

describe("PageListItem menu", () => {
  afterEach(cleanup);

  function menuItems(): string[] {
    return within(screen.getByRole("menu"))
      .getAllByRole("menuitem")
      .map((item) => item.textContent ?? "");
  }

  it("lists the commonest edits first and Rename and Delete last, as the phone does", () => {
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn());

    fireEvent.contextMenu(row());

    expect(menuItems()).toEqual([
      "Complete",
      "Skip",
      "Today",
      "Tomorrow",
      "Priority",
      "When…",
      "Move to folder",
      "Tags…",
      "Repeat",
      "Rename",
      "Export as Markdown",
      "Delete",
    ]);
  });

  it.each(["done", "skipped"] as const)("offers Reopen and no Skip on a %s page", (status) => {
    renderItem(makePage({ status }), vi.fn());

    fireEvent.contextMenu(row());

    expect(menuItems()[0]).toBe("Reopen");
    expect(menuItems()).not.toContain("Skip");
  });

  it("skips the page from Skip", () => {
    const onSkip = vi.fn();
    renderItem(makePage(), vi.fn(), { onSkip });

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "Skip" }));

    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("keeps a repeating page on its rule's dates, its stop under Repeat", () => {
    renderItem(makePage({ isRecurring: true, scheduledStart: "2099-08-10" }), vi.fn());

    fireEvent.contextMenu(row());

    expect(menuItems()).toEqual([
      "Complete",
      "Skip",
      "Priority",
      "When…",
      "Move to folder",
      "Tags…",
      "Repeat",
      "Rename",
      "Export as Markdown",
      "Delete",
    ]);
  });

  it("leaves a calendar's page only what is the user's", () => {
    renderItem(
      makePage({ scheduledStart: "2026-08-10", scheduleLocked: true, syncState: "active" }),
      vi.fn()
    );

    fireEvent.contextMenu(row());

    expect(menuItems()).toEqual([
      "Complete",
      "Skip",
      "Priority",
      "Tags…",
      "Export as Markdown",
      "Delete",
    ]);
  });

  it("sends the page to tomorrow", () => {
    const onSendToDay = vi.fn();
    renderItem(makePage(), vi.fn(), { onSendToDay });

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "Tomorrow" }));

    expect(onSendToDay).toHaveBeenCalledWith("send-tomorrow");
  });

  it("drops what names one page and counts the pages when it acts on a selection", () => {
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn(), { menuActsOn: 3 });

    fireEvent.contextMenu(row());

    expect(menuItems()).toEqual([
      "Complete",
      "Skip",
      "Today",
      "Tomorrow",
      "Priority",
      "When",
      "Move to folder",
      "Delete 3 pages",
    ]);
  });

  it("completes the whole selection from Complete", () => {
    const onCompleteSelection = vi.fn();
    renderItem(makePage({ status: "done" }), vi.fn(), { menuActsOn: 3, onCompleteSelection });

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "Complete" }));

    expect(onCompleteSelection).toHaveBeenCalledTimes(1);
  });

  it("opens the day picker beside the row from When…", async () => {
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn());

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "When…" }));

    expect(await screen.findByRole("dialog", { name: "Schedule picker" })).toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("keeps Next week and No date in a When submenu for a selection, which no picker shows", async () => {
    const onSendToDay = vi.fn();
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn(), {
      menuActsOn: 3,
      onSendToDay,
    });

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "When" }));
    expect(await screen.findByRole("menuitem", { name: "No date" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Next week" }));

    expect(onSendToDay).toHaveBeenCalledWith("next-week");
  });

  it("opens the tag picker beside the row from Tags…", async () => {
    renderItem(makePage(), vi.fn());

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "Tags…" }));

    expect(await screen.findByPlaceholderText("Search or add a tag…")).toBeInTheDocument();
  });

  it("lists the repeat picker's choices under Repeat, named for the page's day", async () => {
    // 2026-08-10 is a Monday.
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn());

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "Repeat" }));
    await screen.findByRole("menuitemradio", { name: "Custom…" });

    const submenu = screen
      .getByRole("menuitemradio", { name: "Custom…" })
      .closest<HTMLElement>("[role=menu]")!;
    expect(
      within(submenu)
        .getAllByRole("menuitemradio")
        .map((item) => item.textContent)
    ).toEqual([
      "Does not repeat",
      "Every day",
      "Every weekday",
      "Every week on Monday",
      "Every 2 weeks on Monday",
      "Every month on the 10th",
      "Every month on the 2nd Monday",
      "Every year on Aug 10",
      "Custom…",
    ]);
    expect(
      within(submenu)
        .getAllByRole("menuitemradio", { checked: true })
        .map((item) => item.textContent)
    ).toEqual(["Does not repeat"]);
  });

  it("opens the repeat picker beside the row from Repeat › Custom…", async () => {
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn());

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "Repeat" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Custom…" }));

    expect(await screen.findByRole("button", { name: /^Every week on / })).toBeInTheDocument();
  });

  it("closes the picker on Escape", async () => {
    renderItem(makePage(), vi.fn());

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "Tags…" }));
    fireEvent.keyDown(await screen.findByPlaceholderText("Search or add a tag…"), {
      key: "Escape",
    });

    expect(screen.queryByPlaceholderText("Search or add a tag…")).not.toBeInTheDocument();
  });

  it("opens the day picker from the row's date, without opening the page", async () => {
    const onSelect = vi.fn();
    renderItem(makePage({ scheduledStart: "2026-08-10" }), vi.fn(), { onSelect });

    fireEvent.click(screen.getByRole("button", { name: /^Date: / }));

    expect(await screen.findByRole("dialog", { name: "Schedule picker" })).toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("opens the day picker from a repeating page's date, as Pick a date… does", async () => {
    renderItem(makePage({ isRecurring: true, scheduledStart: "2026-08-10" }), vi.fn());

    fireEvent.click(screen.getByRole("button", { name: /^Date: / }));

    expect(await screen.findByRole("dialog", { name: "Schedule picker" })).toBeInTheDocument();
  });

  it("leaves a calendar's page date as it is, since its calendar sets it", () => {
    renderItem(
      makePage({ scheduledStart: "2026-08-10", scheduleLocked: true, syncState: "active" }),
      vi.fn()
    );

    const date = screen.getByRole("button", { name: /^Date: / });
    fireEvent.click(date);

    expect(date).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("dialog", { name: "Schedule picker" })).not.toBeInTheDocument();
  });

  it("hands Delete to the list, which decides whether to ask", () => {
    const onDelete = vi.fn();
    renderItem(makePage({ isRecurring: true, scheduledStart: "2026-08-10" }), vi.fn(), {
      onDelete,
    });

    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});

// The row and the calendar block draw the same event, so they have to agree: reading the stored
// wall-clock put a London 5pm meeting as still to come at 9am here. Vitest pins TZ=UTC, so these
// offsets are relative to UTC.
describe("PageListItem — a synced event shows the viewer's time", () => {
  pinViewerZone("UTC");

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function syncedPage(start: string, timezone: string): PageSummary {
    return makePage({
      detachIsReversible: false,
      scheduledStart: start,
      scheduleLocked: true,
      syncState: "active",
      timezone,
    });
  }

  function dateLabel(): string {
    return screen.getByRole("button", { name: /^Date: / }).textContent ?? "";
  }

  it("files a Tokyo morning under the day it happens here", () => {
    // 06:00 on the 8th in Tokyo (UTC+9) is 21:00 on the 7th in UTC.
    renderItem(syncedPage("2026-08-08T06:00:00", "Asia/Tokyo"), vi.fn());

    expect(dateLabel()).toContain("Aug 7");
  });

  it("shows a New York standup at the hour it runs here", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-07T09:00:00Z"));
    // 11:00 in New York (UTC-4 in August) is 15:00 UTC.
    renderItem(syncedPage("2026-08-07T11:00:00", "America/New_York"), vi.fn());

    expect(dateLabel()).toContain("3:00pm");
  });

  it("leaves a page with no zone on its stored time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-07T09:00:00Z"));
    renderItem(makePage({ scheduledStart: "2026-08-07T11:00:00" }), vi.fn());

    expect(dateLabel()).toContain("11:00am");
  });

  it("says on hover that its calendar sets the date, which is why a bulk move leaves it", () => {
    renderItem(syncedPage("2026-08-07T11:00:00", "America/New_York"), vi.fn());

    expect(screen.getByTitle(/Its calendar sets this date/)).toBeTruthy();
  });

  it("says nothing about a calendar on a page the user dates", () => {
    renderItem(makePage({ scheduledStart: "2026-08-07T11:00:00" }), vi.fn());

    expect(screen.queryByTitle(/Its calendar sets this date/)).toBeNull();
  });
});
