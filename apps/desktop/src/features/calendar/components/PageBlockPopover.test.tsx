import type { PageRecurrenceRule, PageSummary } from "@pikos/core";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { AppSettingsProvider } from "@/shared/context/AppSettingsContext";
import { handOverPendingEdits } from "@/shared/pendingWrites";
import { renderWithProviders } from "@/test/renderWithProviders";

import { PageBlockPopover } from "./PageBlockPopover";

const mocks = vi.hoisted(() => ({
  createRecurrence: vi.fn(),
  recurrenceRules: [] as PageRecurrenceRule[],
  updatePage: vi.fn(),
}));

vi.mock("@/shared/context/PagesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/context/PagesContext")>()),
  usePages: () => ({
    clearSchedule: vi.fn(),
    createFolder: vi.fn(),
    createRecurrence: mocks.createRecurrence,
    deleteRecurrence: vi.fn(),
    folders: [],
    maybeToggleRecurringOccurrence: vi.fn(),
    maybeUncompleteRecurringClone: () => false,
    recurrenceRules: mocks.recurrenceRules,
    scheduleOnce: vi.fn(),
    uncompleteRecurringOrFlip: vi.fn(),
    updatePage: mocks.updatePage,
    updateRecurrence: vi.fn(),
  }),
}));

// globals: false in vitest config → @testing-library's auto-cleanup never runs.
afterEach(cleanup);

beforeEach(() => {
  mocks.recurrenceRules = [];
  mocks.createRecurrence.mockReset();
  mocks.updatePage.mockReset();
});

function makePage(over: Partial<PageSummary>): PageSummary {
  return {
    createdAt: "2026-01-01T00:00:00",
    detachIsReversible: false,
    folderId: null,
    id: "p1",
    isRecurring: false,
    priority: 0,
    scheduledEnd: "2099-01-05T10:00:00",
    scheduledStart: "2099-01-05T09:00:00",
    scheduleLocked: false,
    sortOrder: 0,
    status: "not_started",
    tags: [],
    title: "Standup",
    updatedAt: "2026-01-01T00:00:00",
    ...over,
  };
}

function renderPopover(page: PageSummary) {
  return renderWithProviders(
    <AppSettingsProvider>
      <TooltipProvider>
        <PageBlockPopover onClose={vi.fn()} page={page} />
      </TooltipProvider>
    </AppSettingsProvider>
  );
}

describe("PageBlockPopover — mirror metadata", () => {
  it("renders location + attendees read-only on a locked event", () => {
    renderPopover(
      makePage({
        detachIsReversible: false,
        mirrorAttendees: ["alex@example.com", "sam@example.com"],
        mirrorLocation: "Zoom",
        scheduleLocked: true,
        syncState: "active",
      })
    );
    expect(screen.getByText("Zoom")).toBeInTheDocument();
    expect(screen.getByText("2 guests")).toBeInTheDocument();
  });

  it("omits mirror metadata on a native (unlocked) page", () => {
    renderPopover(makePage({ mirrorAttendees: ["alex@example.com"], mirrorLocation: "Zoom" }));
    expect(screen.queryByText("Zoom")).not.toBeInTheDocument();
  });

  // The lock icon is the only thing explaining the read-only title — the title
  // itself is deliberately not a tooltip trigger, so nothing else says why.
  it("marks a locked title with the read-only lock hint", () => {
    renderPopover(makePage({ scheduleLocked: true, syncState: "active" }));
    expect(screen.getByRole("img", { name: /are read-only for synced pages/ })).toBeInTheDocument();
  });

  it("leaves an unlocked title unmarked", () => {
    renderPopover(makePage({}));
    expect(
      screen.queryByRole("img", { name: /are read-only for synced pages/ })
    ).not.toBeInTheDocument();
  });

  it("names the position of a locked BYSETPOS series", () => {
    mocks.recurrenceRules = [
      { id: "r1", pageId: "p1", rrule: "FREQ=MONTHLY;BYDAY=FR;BYSETPOS=3" } as PageRecurrenceRule,
    ];
    renderPopover(makePage({ scheduleLocked: true, syncState: "active" }));
    expect(screen.getByText("every month on the 3rd Friday")).toBeInTheDocument();
  });
});

describe("PageBlockPopover — reminder bell", () => {
  const rule = { id: "r1", pageId: "p1", rrule: "FREQ=WEEKLY;BYDAY=MO" } as PageRecurrenceRule;

  it("offers reminders on a locked timed recurring series", () => {
    mocks.recurrenceRules = [rule];
    renderPopover(
      makePage({ scheduleLocked: true, syncState: "active", timezone: "Europe/Berlin" })
    );
    expect(screen.getByRole("button", { name: /^Reminder:/ })).toBeInTheDocument();
  });

  // An all-day page has no start time to count a lead time back from but has the day-before
  // anchor, so the bell is offered and the dropdown carries the all-day options.
  it("offers the day-before reminder on a locked all-day recurring series", async () => {
    mocks.recurrenceRules = [rule];
    renderPopover(
      makePage({
        detachIsReversible: false,
        scheduledEnd: "2099-01-06",
        scheduledStart: "2099-01-05",
        scheduleLocked: true,
        syncState: "active",
      })
    );
    const bell = screen.getByRole("button", { name: /^Reminder:/ });
    expect(bell).toBeInTheDocument();

    fireEvent.pointerDown(bell, { button: 0, ctrlKey: false });
    expect(
      await screen.findByRole("menuitemcheckbox", { name: /Day before at 9:00/ })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitemcheckbox", { name: /10 minutes before/ })
    ).not.toBeInTheDocument();
  });

  it("offers lead times on a timed page", async () => {
    renderPopover(makePage({}));

    fireEvent.pointerDown(screen.getByRole("button", { name: /^Reminder:/ }), {
      button: 0,
      ctrlKey: false,
    });
    expect(
      await screen.findByRole("menuitemcheckbox", { name: /10 minutes before/ })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitemcheckbox", { name: /Day before at 9:00/ })
    ).not.toBeInTheDocument();
  });
});

// The lock is enforced in the backend, but a control the user can press only to see the change
// revert reads as the app losing their edit. So the affordances must be gone, not inert; each is
// a separate branch, asserted absent one by one against an unlocked control that proves the
// query would have found them.
describe("PageBlockPopover — a locked mirror offers no schedule affordances", () => {
  const schedulePicker = () => screen.queryByRole("button", { name: /^Scheduled:|^Set schedule$/ });
  const folderPicker = () => screen.queryByRole("button", { name: /^Folder:/ });

  it("drops the date and folder pickers", () => {
    renderPopover(makePage({ scheduleLocked: true, syncState: "active" }));

    expect(schedulePicker()).not.toBeInTheDocument();
    expect(folderPicker()).not.toBeInTheDocument();
  });

  it("keeps both on an unlocked page", () => {
    renderPopover(makePage({ scheduleLocked: false, syncState: null }));

    expect(schedulePicker()).toBeInTheDocument();
    expect(folderPicker()).toBeInTheDocument();
  });

  it("keeps them on a detached page — the lock is what gates them, not the origin", () => {
    renderPopover(makePage({ scheduleLocked: false, syncState: "detached" }));

    expect(schedulePicker()).toBeInTheDocument();
    expect(folderPicker()).toBeInTheDocument();
  });
});

describe("PageBlockPopover — the date picker", () => {
  afterEach(() => {
    Reflect.deleteProperty(document.documentElement, "clientWidth");
  });

  it("opens beside the popover rather than over its rows below", async () => {
    Object.defineProperty(document.documentElement, "clientWidth", {
      configurable: true,
      value: 1440,
    });
    renderPopover(makePage({}));

    fireEvent.click(screen.getByRole("button", { name: /^Scheduled:/ }));

    const picker = await screen.findByRole("dialog", { name: "Schedule picker" });
    expect(picker).toHaveAttribute("data-side", "right");
  });
});

describe("PageBlockPopover — the delete names what it removes", () => {
  function renderWithDelete(page: PageSummary) {
    return renderWithProviders(
      <AppSettingsProvider>
        <TooltipProvider>
          <PageBlockPopover
            onClose={vi.fn()}
            onDelete={vi.fn()}
            onRemoveDate={vi.fn()}
            page={page}
          />
        </TooltipProvider>
      </AppSettingsProvider>
    );
  }

  it("names clearing the date as the date picker does", () => {
    renderWithDelete(makePage({}));
    expect(screen.getByRole("button", { name: "No date" })).toBeInTheDocument();
  });

  it("names a moved date of an active mirror as a local-only removal", () => {
    renderWithDelete({
      ...makePage({ scheduleLocked: true, syncState: "active" }),
      originalDate: "2099-01-03T09:00:00",
    } as PageSummary);
    expect(screen.getByRole("button", { name: "Remove this date from Pikos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("names a moved date of an unlocked series as that date", () => {
    renderWithDelete({
      ...makePage({ syncState: "detached" }),
      originalDate: "2099-01-03T09:00:00",
    } as PageSummary);
    expect(screen.getByRole("button", { name: "Delete this date" })).toBeInTheDocument();
  });

  it("names a real page's delete as the list row's menu does", () => {
    renderWithDelete(makePage({}));
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });
});

// A one-off page completes from its Status row, already named Complete; a second Complete would
// leave two controls with one name. A repeating page's date says it completes that date alone.
describe("PageBlockPopover — a repeating date completes this date", () => {
  const completeThisDate = () => screen.queryByRole("button", { name: "Complete this date" });

  it("offers it on a repeating page's own date", () => {
    mocks.recurrenceRules = [
      { id: "r1", pageId: "p1", rrule: "FREQ=WEEKLY;BYDAY=MO" } as PageRecurrenceRule,
    ];
    renderPopover(makePage({}));
    expect(completeThisDate()).toBeInTheDocument();
  });

  it("completes a moved date of a series when pressed", () => {
    renderPopover({
      ...makePage({ syncState: "detached" }),
      originalDate: "2099-01-03T09:00:00",
    } as PageSummary);

    fireEvent.click(completeThisDate()!);

    expect(mocks.updatePage).toHaveBeenCalledWith(
      "p1",
      expect.objectContaining({ status: "done" })
    );
  });

  it("leaves a one-off page to its Status row", () => {
    renderPopover(makePage({}));
    expect(completeThisDate()).toBeNull();
    expect(screen.getAllByRole("button", { name: "Complete" })).toHaveLength(1);
  });

  it("is gone once the date is done", () => {
    renderPopover({
      ...makePage({ status: "done", syncState: "detached" }),
      originalDate: "2099-01-03T09:00:00",
    } as PageSummary);
    expect(completeThisDate()).toBeNull();
  });
});

describe("PageBlockPopover — a typed title reads as Quick Add does", () => {
  it("takes tags and a repeat out of the title, and the repeat keeps the block's slot", () => {
    renderPopover(makePage({ title: "" }));
    const title = screen.getByPlaceholderText("Untitled");
    fireEvent.change(title, { target: { value: "standup every weekday #work" } });
    fireEvent.keyDown(title, { key: "Enter" });
    fireEvent.blur(title);

    expect(mocks.updatePage).toHaveBeenLastCalledWith("p1", { tags: ["work"], title: "standup" });
    expect(mocks.createRecurrence).toHaveBeenCalledOnce();
    expect(mocks.createRecurrence).toHaveBeenCalledWith(
      expect.objectContaining({
        rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
        scheduledStart: "2099-01-05T09:00:00",
      })
    );
  });

  it("saves nothing until the title is committed", () => {
    renderPopover(makePage({ title: "" }));
    const title = screen.getByPlaceholderText("Untitled");
    fireEvent.change(title, { target: { value: "standup !high " } });
    expect(mocks.updatePage).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Priority: High" })).toBeInTheDocument();
  });

  it("saves the read title once when the popover goes away without a blur", () => {
    const { unmount } = renderPopover(makePage({ title: "" }));
    fireEvent.change(screen.getByPlaceholderText("Untitled"), {
      target: { value: "standup every weekday #work" },
    });
    handOverPendingEdits();
    unmount();

    expect(mocks.updatePage).toHaveBeenCalledOnce();
    expect(mocks.updatePage).toHaveBeenCalledWith("p1", { tags: ["work"], title: "standup" });
    expect(mocks.createRecurrence).toHaveBeenCalledOnce();
  });

  it("saves a title changed again after leaving the field", () => {
    renderPopover(makePage({}));
    const title = screen.getByPlaceholderText("Untitled");
    for (const value of ["Retro", "Standup"]) {
      fireEvent.change(title, { target: { value } });
      fireEvent.blur(title);
      expect(mocks.updatePage).toHaveBeenLastCalledWith("p1", { title: value });
    }
  });

  it("saves an emptied title as Untitled on Enter, and as no title on leaving the field", () => {
    renderPopover(makePage({}));
    const title = screen.getByPlaceholderText("Untitled");
    fireEvent.change(title, { target: { value: "" } });
    fireEvent.blur(title);
    expect(mocks.updatePage).toHaveBeenLastCalledWith("p1", { title: "" });
    fireEvent.keyDown(title, { key: "Enter" });
    expect(mocks.updatePage).toHaveBeenLastCalledWith("p1", { title: "Untitled" });
  });

  it("leaves an unchanged title alone", () => {
    renderPopover(makePage({ title: "Standup #work" }));
    fireEvent.keyDown(screen.getByDisplayValue("Standup #work"), { key: "Enter" });
    expect(mocks.updatePage).not.toHaveBeenCalled();
  });
});
