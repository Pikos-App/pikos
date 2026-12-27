// A detached synced timed block stays a real, editable page: it shows the broken-sync glyph
// but is not dimmed-as-done. Only a `done` status fades a block, so "not done" is asserted as the
// absence of that class.

import { type CalendarBlock, type PageSummary, setClockIs24Hour } from "@pikos/core";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CalendarSettingsProvider } from "@/shared/context/CalendarSettingsContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import { CLOSED_BLOCK_CLASS } from "../utils/calendarColors";
import { PageBlock } from "./PageBlock";

// globals: false in vitest config → @testing-library's auto-cleanup never runs.
afterEach(cleanup);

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
    syncState: "detached",
    tags: [],
    title: "Standup",
    updatedAt: "2026-01-01T00:00:00",
    ...over,
  };
}

function makeBlock(page: PageSummary): CalendarBlock {
  return {
    cascadeDepth: 0,
    endDate: new Date("2099-01-05T10:00:00"),
    height: 64,
    isCompact: false,
    leftPct: 0,
    page,
    startDate: new Date("2099-01-05T09:00:00"),
    top: 100,
    widthPct: 100,
  };
}

function renderBlock(page: PageSummary, hasRoomForTitle = true) {
  return renderWithProviders(
    <CalendarSettingsProvider>
      <PageBlock
        block={makeBlock(page)}
        folderColor={undefined}
        hasRoomForTitle={hasRoomForTitle}
        onDoubleClick={vi.fn()}
      />
    </CalendarSettingsProvider>
  );
}

describe("PageBlock — detached synced rendering", () => {
  it("shows the broken-sync glyph and is not struck through when not done", () => {
    renderBlock(makePage({ status: "not_started", syncState: "detached" }));
    expect(screen.getByLabelText("Not synced with a calendar")).toBeInTheDocument();
    expect(screen.getByText("Standup")).toBeInTheDocument();
    const block = screen.getByRole("button", { name: /Standup/ });
    expect(block.className).not.toContain(CLOSED_BLOCK_CLASS);
  });

  it("is drawn at full strength, the same as a native page", () => {
    renderBlock(makePage({ syncState: null }));
    const nativeClasses = screen.getByRole("button", { name: /Standup/ }).className;
    cleanup();

    renderBlock(makePage({ syncState: "detached" }));
    const block = screen.getByRole("button", { name: /Standup/ });

    expect(block.className).toBe(nativeClasses);
  });

  it("applies the done treatment when the page is done", () => {
    renderBlock(makePage({ status: "done", syncState: "detached" }));
    const block = screen.getByRole("button", { name: /Standup/ });
    expect(block.className).toContain(CLOSED_BLOCK_CLASS);
    expect(screen.getByText("Standup").className).not.toContain("line-through");
  });
});

describe("PageBlock — past and short blocks", () => {
  // A past page that isn't done is still to do, so it reads at the same strength as one ahead.
  it("draws a block that has ended, not done, the same as one still to come", () => {
    renderBlock(makePage({ syncState: null }));
    const upcomingClasses = screen.getByRole("button", { name: /Standup/ }).className;
    cleanup();

    renderWithProviders(
      <CalendarSettingsProvider>
        <PageBlock
          block={{
            ...makeBlock(makePage({ syncState: null })),
            endDate: new Date("2020-01-06T10:00:00"),
            startDate: new Date("2020-01-06T09:00:00"),
          }}
          folderColor={undefined}
          hasRoomForTitle
          onDoubleClick={vi.fn()}
        />
      </CalendarSettingsProvider>
    );

    const block = screen.getByRole("button", { name: /Standup/ });
    expect(block.className).not.toContain(CLOSED_BLOCK_CLASS);
    expect(block.className).toBe(upcomingClasses);
  });

  function renderShortBlock(start: string, end: string) {
    renderWithProviders(
      <CalendarSettingsProvider>
        <PageBlock
          block={{
            ...makeBlock(makePage({ syncState: null })),
            endDate: new Date(end),
            startDate: new Date(start),
          }}
          folderColor={undefined}
          onDoubleClick={vi.fn()}
        />
      </CalendarSettingsProvider>
    );
  }

  it("puts a 15-minute block's start after its title on one clipped line, which a title too long for both wraps it off", () => {
    renderShortBlock("2099-01-05T09:00:00", "2099-01-05T09:15:00");

    const title = screen.getByText("Standup");
    const time = screen.getByText("9am");
    const line = title.parentElement!;

    expect(time.parentElement).toBe(line);
    expect(title.compareDocumentPosition(time) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.className).toMatch(/\bflex-wrap\b/);
    expect(line.className).toMatch(/\boverflow-hidden\b/);
    expect(title.className).toMatch(/\btruncate\b/);
    expect(time.className).toMatch(/\bml-auto\b/);
  });

  it.each([
    ["1pm", "2099-01-05T13:00:00", "2099-01-05T13:30:00"],
    ["1:30pm", "2099-01-05T13:30:00", "2099-01-05T14:00:00"],
  ])("writes a 30-minute block's start alone and whole, as %s", (written, start, end) => {
    renderShortBlock(start, end);

    expect(screen.getByText("Standup").parentElement!.textContent).toBe(`Standup${written}`);
  });

  it("writes a short block's start on a 24-hour clock", () => {
    setClockIs24Hour(true);
    try {
      renderShortBlock("2099-01-05T13:30:00", "2099-01-05T14:00:00");

      expect(screen.getByText("Standup").parentElement!.textContent).toBe("Standup13:30");
    } finally {
      setClockIs24Hour(false);
    }
  });
});

describe("PageBlock — accessible name", () => {
  it("says its time and its day", () => {
    renderBlock(makePage({ syncState: null }));

    expect(
      screen.getByRole("button", { name: "Standup, 9–10am, Monday January 5" })
    ).toBeInTheDocument();
  });

  it("says done when the page is done", () => {
    renderBlock(makePage({ status: "done", syncState: null }));

    expect(
      screen.getByRole("button", { name: "Standup, 9–10am, Monday January 5, done" })
    ).toBeInTheDocument();
  });
});

describe("PageBlock — its checkbox", () => {
  it("is drawn beside the title before any hover, so completing from the calendar is visible", () => {
    const { container } = renderBlock(makePage({ syncState: null }));

    const checkbox = container.querySelector(".task-checkbox");
    expect(checkbox).not.toBeNull();
    expect(checkbox!.className).not.toMatch(/(^|\s)hidden(\s|$)/);
  });
});

describe("PageBlock — a repeating page", () => {
  it("draws a future occurrence's repeat icon in the checkbox's place, before its title", () => {
    renderBlock({
      ...makePage({ isRecurring: true, syncState: null }),
      isVirtual: true,
    } as PageSummary);

    const title = screen.getByText("Standup");
    const icon = screen.getByLabelText("Repeat");

    expect(document.querySelector(".task-checkbox")).toBeNull();
    expect(title.compareDocumentPosition(icon) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it("keeps the checkbox and draws no repeat icon where the occurrence can be ticked", () => {
    renderBlock(makePage({ isRecurring: true, syncState: null }));

    expect(document.querySelector(".task-checkbox")).not.toBeNull();
    expect(screen.queryByLabelText("Recurring")).toBeNull();
  });

  it("says it repeats in its accessible name", () => {
    renderBlock(makePage({ isRecurring: true, syncState: null }));

    expect(
      screen.getByRole("button", { name: "Standup, 9–10am, Monday January 5, repeats" })
    ).toBeInTheDocument();
  });
});

describe("PageBlock — too narrow for its title", () => {
  it("shows its checkbox alone and still names the page", () => {
    renderBlock(makePage({ syncState: null }), false);

    expect(screen.queryByText("Standup")).not.toBeInTheDocument();
    expect(screen.queryByText("9–10am")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Standup/ })).toBeInTheDocument();
  });
});
