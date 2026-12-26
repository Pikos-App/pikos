// The quick-add pieces that reach past the page row: the reminder rows a parsed lead writes, and
// the body a "//" separator fills in. Asserted against the adapter, since the dialog closes at once
// and has no state left to inspect.

import { formatDateOnly, localToday } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { addDays, format } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { STORAGE_KEYS } from "@/shared/constants/storage";
import { AppSettingsProvider } from "@/shared/context/AppSettingsContext";
import { useCalendarDate } from "@/shared/context/CalendarDateContext";
import { CalendarSettingsProvider } from "@/shared/context/CalendarSettingsContext";
import { useUI } from "@/shared/context/UIContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { comboLabel } from "@/shared/keyboard/formatCombo";
import { useKeyboardListener } from "@/shared/keyboard/useKeyboard";
import { renderWithProviders } from "@/test/renderWithProviders";

import { QuickAddDialog } from "./QuickAddDialog";
import { forgetQuickAddDraft, keepQuickAddDraft } from "./quickAddDraft";

// A new block stays highlighted for longer than its test runs. Dropping the fake clock drops that
// timer, which would otherwise fire after the file's window is gone and fail the run.
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
});

// globals: false in the vitest config → the auto-cleanup never runs.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

function Harness() {
  useKeyboardListener();
  const {
    activePageId,
    activeViewId,
    highlightedPageId,
    lastEditorPageId,
    openPage,
    rightPanel,
    setOpenDialog,
    sidebarCollapsed,
  } = useUI();
  const { referenceDate } = useCalendarDate();
  const { toastItems } = useUndoDelete();
  return (
    <>
      <button onClick={() => setOpenDialog("quick-add")}>open quick add</button>
      <output data-testid="open-page">{activePageId}</output>
      <output data-testid="view">{activeViewId}</output>
      <output data-testid="list">{sidebarCollapsed ? "hidden" : "shown"}</output>
      <output data-testid="marked">{highlightedPageId ? "marked" : "none"}</output>
      <output data-testid="panel">{rightPanel}</output>
      <output data-testid="calendar-day">{formatDateOnly(referenceDate)}</output>
      <output data-testid="last-page">{lastEditorPageId}</output>
      <button onClick={() => openPage("another page")}>open another page</button>
      {toastItems.map((item) => (
        <div key={item.id} role="alert">
          <p>{item.label}</p>
          <button onClick={item.action?.onClick}>{item.action?.label}</button>
        </div>
      ))}
      <QuickAddDialog />
    </>
  );
}

async function quickAdd(text: string) {
  renderWithProviders(
    <AppSettingsProvider>
      <CalendarSettingsProvider>
        <TooltipProvider>
          <Harness />
        </TooltipProvider>
      </CalendarSettingsProvider>
    </AppSettingsProvider>
  );
  // The workspace initialises asynchronously; until it has, `storage` is null
  // and the reminder write would be a no-op.
  await waitFor(() => expect(screen.getByRole("button", { name: "open quick add" })).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "open quick add" }));
  const input = await screen.findByLabelText("Quick Add input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
  return input;
}

describe("QuickAddDialog — parsed reminders", () => {
  it("writes the parsed lead as a reminder row on the new page", async () => {
    const createReminder = vi.spyOn(MockStorageAdapter.prototype, "createPageReminder");
    await quickAdd("Dentist tomorrow at 3pm remind 30m before");

    await waitFor(() => expect(createReminder).toHaveBeenCalledOnce());
    expect(createReminder.mock.calls[0]![0].minutesBefore).toBe(30);
  });

  it("writes the day-before anchor for an all-day page", async () => {
    const createReminder = vi.spyOn(MockStorageAdapter.prototype, "createPageReminder");
    await quickAdd("Dentist tomorrow remind day before");

    await waitFor(() => expect(createReminder).toHaveBeenCalledOnce());
    expect(createReminder.mock.calls[0]![0].minutesBefore).toBe(-2);
  });

  it("writes one row per accumulated lead", async () => {
    const createReminder = vi.spyOn(MockStorageAdapter.prototype, "createPageReminder");
    await quickAdd("Ship it tomorrow at 3pm remind 1h before remind 30m before");

    await waitFor(() => expect(createReminder).toHaveBeenCalledTimes(2));
    expect(createReminder.mock.calls.map((c) => c[0].minutesBefore)).toEqual([30, 60]);
  });

  it("writes nothing when the lead has no schedule to anchor to", async () => {
    const createReminder = vi.spyOn(MockStorageAdapter.prototype, "createPageReminder");
    const createPage = vi.spyOn(MockStorageAdapter.prototype, "createPage");
    await quickAdd("Call mom remind 30m before");

    await waitFor(() => expect(createPage).toHaveBeenCalledOnce());
    expect(createPage.mock.calls[0]![0].title).toBe("Call mom remind 30m before");
    expect(createReminder).not.toHaveBeenCalled();
  });

  it("previews the lead as a chip while typing", async () => {
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Dentist tomorrow at 3pm remind 2h before" } });

    expect(await screen.findByText("2 hours before")).toBeTruthy();
  });
});

describe("QuickAddDialog — the day a dateless line lands on", () => {
  const inTwoWeeks = addDays(new Date(), 14);

  function showToday(rightPanel: "calendar" | "editor") {
    localStorage.setItem(STORAGE_KEYS.lastActiveViewId, JSON.stringify("today"));
    localStorage.setItem(STORAGE_KEYS.rightPanel, JSON.stringify(rightPanel));
    localStorage.setItem(
      STORAGE_KEYS.calendarReferenceDate,
      JSON.stringify(inTwoWeeks.toISOString())
    );
  }

  // qa: QADD-14
  it("is the calendar's day, from Today with the calendar on another week", async () => {
    showToday("calendar");
    const createSchedule = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");
    await quickAdd("Water the plants");

    await waitFor(() => expect(createSchedule).toHaveBeenCalledOnce());
    expect(createSchedule.mock.calls[0]![0].scheduledStart).toBe(formatDateOnly(inTwoWeeks));
  });

  it("is today, from Today with the calendar out of sight", async () => {
    showToday("editor");
    const createSchedule = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");
    await quickAdd("Water the plants");

    await waitFor(() => expect(createSchedule).toHaveBeenCalledOnce());
    expect(createSchedule.mock.calls[0]![0].scheduledStart).toBe(localToday());
  });

  it("gives way on the date chip to a day that's typed, and comes back without it", async () => {
    showToday("editor");
    const input = await quickAdd("");
    expect(screen.getByRole("button", { name: "Scheduled: Today" })).toBeTruthy();

    fireEvent.change(input, { target: { value: "Dentist tomorrow at 3pm" } });
    expect(await screen.findByRole("button", { name: /^Scheduled: Tomorrow/ })).toBeTruthy();

    fireEvent.change(input, { target: { value: "Dentist" } });
    expect(await screen.findByRole("button", { name: "Scheduled: Today" })).toBeTruthy();
  });

  it("is today when a typed day is deleted and Enter follows at once", async () => {
    showToday("editor");
    const createSchedule = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Dentist tomorrow" } });
    await screen.findByRole("button", { name: /^Scheduled: Tomorrow/ });

    fireEvent.change(input, { target: { value: "Dentist" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(createSchedule).toHaveBeenCalledOnce());
    expect(createSchedule.mock.calls[0]![0].scheduledStart).toBe(localToday());
  });

  it("is the same day for the next page after Cmd+Enter", async () => {
    showToday("editor");
    const createSchedule = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Water the plants" } });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    await waitFor(() => expect(createSchedule).toHaveBeenCalledOnce());

    const next = await screen.findByLabelText("Quick Add input", {}, { timeout: 2000 });
    fireEvent.change(next, { target: { value: "Feed the cat" } });
    fireEvent.keyDown(next, { key: "Enter" });

    await waitFor(() => expect(createSchedule).toHaveBeenCalledTimes(2));
    expect(createSchedule.mock.calls[1]![0].scheduledStart).toBe(localToday());
  });
});

describe("QuickAddDialog — a folder made from its chip", () => {
  it("stays picked when the words are read in the moment it lands", async () => {
    const createFolder = vi.spyOn(MockStorageAdapter.prototype, "createFolder");
    const input = await quickAdd("");
    fireEvent.click(screen.getByRole("button", { name: "Folder: Inbox" }));
    const search = await screen.findByPlaceholderText(/add a folder/i);
    fireEvent.change(search, { target: { value: "Errands" } });
    fireEvent.change(input, { target: { value: "Buy stamps" } });

    // One act holds back the redraw until the words have been read too.
    await act(async () => {
      fireEvent.keyDown(search, { key: "Enter" });
      await vi.waitFor(() => expect(createFolder).toHaveResolved());
      for (let i = 0; i < 10; i++) await Promise.resolve();
      vi.advanceTimersByTime(200);
    });

    expect(await screen.findByRole("button", { name: "Folder: Errands" })).toBeTruthy();
  });
});

describe("QuickAddDialog — a day picked by hand", () => {
  const today = localToday();
  const tomorrow = formatDateOnly(addDays(new Date(), 1));

  async function saved(input: HTMLElement) {
    const createSchedule = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(createSchedule).toHaveBeenCalledOnce());
    return createSchedule.mock.calls[0]![0];
  }

  function pickToday() {
    fireEvent.click(screen.getByRole("button", { name: /^Scheduled:/ }));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
  }

  it("replaces the one typed, on the chip and in what's saved", async () => {
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Dentist tomorrow" } });
    await screen.findByRole("button", { name: "Scheduled: Tomorrow" });

    pickToday();

    expect(screen.getByRole("button", { name: "Scheduled: Today" })).toBeTruthy();
    expect((await saved(input)).scheduledStart).toBe(today);
  });

  it("replaces the one typed when it's picked with Cmd+T", async () => {
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Dentist tomorrow" } });
    await screen.findByRole("button", { name: "Scheduled: Tomorrow" });

    fireEvent.keyDown(input, { ctrlKey: true, key: "t" });

    expect(await screen.findByRole("button", { name: "Scheduled: Today" })).toBeTruthy();
    expect((await saved(input)).scheduledStart).toBe(today);
  });

  it("carries the typed time and length to the picked day", async () => {
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Lunch tomorrow 1pm to 3pm" } });
    await screen.findByRole("button", { name: /^Scheduled: Tomorrow/ });

    pickToday();

    const { scheduledEnd, scheduledStart } = await saved(input);
    expect(scheduledStart).toBe(`${today}T13:00:00`);
    expect(scheduledEnd).toBe(`${today}T15:00:00`);
  });

  it("survives more words, and gives way to a day typed after it", async () => {
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Dentist tomorrow" } });
    await screen.findByRole("button", { name: "Scheduled: Tomorrow" });
    pickToday();

    fireEvent.change(input, { target: { value: "Dentist tomorrow with Sam" } });
    expect(screen.getByRole("button", { name: "Scheduled: Today" })).toBeTruthy();

    fireEvent.change(input, { target: { value: "Dentist with Sam" } });
    fireEvent.change(input, { target: { value: "Dentist with Sam tomorrow" } });
    expect(await screen.findByRole("button", { name: "Scheduled: Tomorrow" })).toBeTruthy();
    expect((await saved(input)).scheduledStart).toBe(tomorrow);
  });

  it("saves no date when No date is picked over a typed one", async () => {
    const createPage = vi.spyOn(MockStorageAdapter.prototype, "createPage");
    const createSchedule = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Dentist tomorrow" } });
    fireEvent.click(await screen.findByRole("button", { name: "Scheduled: Tomorrow" }));
    fireEvent.click(screen.getByRole("button", { name: "No date" }));

    expect(screen.getByRole("button", { name: "Set schedule" })).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(screen.queryByLabelText("Quick Add input")).toBeNull());
    expect(createPage).toHaveBeenCalledOnce();
    expect(createSchedule).not.toHaveBeenCalled();
  });
});

describe("QuickAddDialog — a draft closed without adding", () => {
  async function reopenedDraft() {
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "call mum" } });
    fireEvent.keyDown(input, { ctrlKey: true, key: "t" });
    await screen.findByRole("button", { name: "Scheduled: Today" });
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("Quick Add input")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "open quick add" }));

    return screen.findByLabelText("Quick Add input");
  }

  it("lets go of its picked day when its words are typed over", async () => {
    const input = await reopenedDraft();
    expect(screen.getByRole("button", { name: "Scheduled: Today" })).toBeTruthy();

    fireEvent.change(input, { target: { value: "c" } });
    fireEvent.change(input, { target: { value: "clean the car" } });

    expect(screen.getByRole("button", { name: "Set schedule" })).toBeTruthy();
  });

  it("keeps its picked day while its words are only edited", async () => {
    const input = await reopenedDraft();

    fireEvent.change(input, { target: { value: "call mum and dad" } });

    expect(screen.getByRole("button", { name: "Scheduled: Today" })).toBeTruthy();
  });
});

describe("QuickAddDialog — a draft whose folder was deleted since", () => {
  afterEach(forgetQuickAddDraft);

  it("shows the Inbox and files the page there", async () => {
    const create = vi.spyOn(MockStorageAdapter.prototype, "createPage");
    keepQuickAddDraft({
      folderId: { value: "deleted-folder" },
      manualTags: [],
      pickedSchedule: null,
      priority: null,
      rrule: null,
      text: "call mum",
    });

    await quickAdd("call mum today");

    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0].folderId).toBeNull();
  });
});

describe("QuickAddDialog — where a dated page landed", () => {
  const inTwoWeeks = addDays(new Date(), 14);

  function show(viewId: string, rightPanel: "calendar" | "editor", calendarDay = new Date()) {
    localStorage.setItem(STORAGE_KEYS.lastActiveViewId, JSON.stringify(viewId));
    localStorage.setItem(STORAGE_KEYS.rightPanel, JSON.stringify(rightPanel));
    localStorage.setItem(
      STORAGE_KEYS.calendarReferenceDate,
      JSON.stringify(calendarDay.toISOString())
    );
  }

  async function expectClosedWithNoNotice() {
    await waitFor(() => expect(screen.queryByLabelText("Quick Add input")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  }

  const marked = () => screen.getByTestId("marked").textContent;

  it("is marked when the calendar is on that day, with no notice", async () => {
    show("inbox", "calendar", inTwoWeeks);
    await quickAdd("Dentist in 14 days at 3pm");

    await expectClosedWithNoNotice();
    expect(marked()).toBe("marked");
  });

  it("is named with its time when the calendar is out of sight, and View goes there", async () => {
    show("inbox", "editor", inTwoWeeks);
    await quickAdd("Dentist tomorrow at 3pm");

    expect(await screen.findByText("Added for tomorrow, 3:00pm")).toBeTruthy();
    expect(marked()).toBe("none");
    fireEvent.click(screen.getByRole("button", { name: "open another page" }));
    fireEvent.click(screen.getByRole("button", { name: "Show" }));

    expect(screen.getByTestId("panel").textContent).toBe("calendar");
    expect(screen.getByTestId("calendar-day").textContent).toBe(
      formatDateOnly(addDays(new Date(), 1))
    );
    expect(marked()).toBe("marked");
    expect(screen.getByTestId("last-page").textContent).toBe("another page");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is named when the calendar is on another week", async () => {
    show("inbox", "calendar", inTwoWeeks);
    await quickAdd("Holiday today");

    expect(await screen.findByText("Added for today")).toBeTruthy();
    expect(marked()).toBe("none");
  });

  it("counts the pages when the line made several", async () => {
    show("inbox", "editor");
    const [first, second] = [2, 3].map((days) => format(addDays(new Date(), days), "EEE"));
    await quickAdd(`Swim ${first}/${second}`);

    expect(
      await screen.findByText(new RegExp(`^Added 2 pages, the first for ${first}`))
    ).toBeTruthy();
  });

  it("is marked by its first date when it repeats", async () => {
    show("inbox", "calendar");
    await quickAdd("Standup every day 9am");

    await expectClosedWithNoNotice();
    expect(marked()).toBe("marked");
  });

  it("goes unsaid for a page with no date", async () => {
    show("inbox", "editor");
    await quickAdd("Water the plants");

    await expectClosedWithNoNotice();
  });

  it("goes unsaid from Today for a page that only takes Today's day", async () => {
    show("today", "editor");
    await quickAdd("Water the plants");

    await expectClosedWithNoNotice();
  });

  it("goes unsaid when Shift+Enter opens the page", async () => {
    show("inbox", "editor");
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Dentist tomorrow at 3pm" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });

    await expectClosedWithNoNotice();
  });

  it("is marked behind the dialog when Cmd+Enter keeps it open", async () => {
    show("inbox", "calendar");
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Dentist today at 3pm" } });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });

    await waitFor(() => expect(marked()).toBe("marked"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("QuickAddDialog — where the page went", () => {
  function showView(viewId: string) {
    localStorage.setItem(STORAGE_KEYS.lastActiveViewId, JSON.stringify(viewId));
  }

  async function expectClosedWithNoNotice() {
    await waitFor(() => expect(screen.queryByLabelText("Quick Add input")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  }

  // qa: QADD-15
  it("says the Inbox took a page the view doesn't show, and View shows the list it's in", async () => {
    showView("trash");
    localStorage.setItem(STORAGE_KEYS.sidebarCollapsed, "true");
    await quickAdd("Renew the lease");

    expect(await screen.findByText("Added to Inbox")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show" }));

    expect(screen.getByTestId("view").textContent).toBe("inbox");
    expect(screen.getByTestId("list").textContent).toBe("shown");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names the day, not the list, when the page has a date", async () => {
    showView("trash");
    await quickAdd("Renew the lease tomorrow");

    expect(await screen.findByText("Added for tomorrow")).toBeTruthy();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("says nothing when the page is in the view on screen", async () => {
    showView("inbox");
    await quickAdd("Renew the lease");

    await expectClosedWithNoNotice();
  });

  it("says nothing when Shift+Enter opens the page", async () => {
    showView("trash");
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Renew the lease" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });

    await expectClosedWithNoNotice();
  });
});

describe("QuickAddDialog — body separator", () => {
  it("creates the page with the text after // as its body", async () => {
    const createPage = vi.spyOn(MockStorageAdapter.prototype, "createPage");
    await quickAdd("Buy a gift // she likes the blue one");

    await waitFor(() => expect(createPage).toHaveBeenCalledOnce());
    const created = createPage.mock.calls[0]![0];
    expect(JSON.parse(created.content)).toEqual({
      content: [{ content: [{ text: "she likes the blue one", type: "text" }], type: "paragraph" }],
      type: "doc",
    });
  });

  it("keeps the body verbatim — a #word in it is not a tag", async () => {
    const createPage = vi.spyOn(MockStorageAdapter.prototype, "createPage");
    await quickAdd("Buy a gift // remember the #blue one");

    await waitFor(() => expect(createPage).toHaveBeenCalledOnce());
    const created = createPage.mock.calls[0]![0];
    expect(created.content).toContain("remember the #blue one");
    expect(created.tags).toEqual([]);
  });

  it("creates the page with its tags, not in a write after it", async () => {
    const createPage = vi.spyOn(MockStorageAdapter.prototype, "createPage");
    await quickAdd("second #work");

    await waitFor(() => expect(createPage).toHaveBeenCalledOnce());
    expect(createPage.mock.calls[0]![0].tags).toEqual(["work"]);
  });

  it("titles the page from the left of the separator and still parses it", async () => {
    const createPage = vi.spyOn(MockStorageAdapter.prototype, "createPage");
    await quickAdd("Call mom tomorrow at 3pm #family // ask about the trip");

    await waitFor(() => expect(createPage).toHaveBeenCalledOnce());
    expect(createPage.mock.calls[0]![0].title).toBe("Call mom");
  });
});

describe("QuickAddDialog — a refused write", () => {
  it("says what went wrong and keeps the dialog open with the text intact", async () => {
    vi.spyOn(MockStorageAdapter.prototype, "createPage").mockRejectedValue(
      new Error("disk is full")
    );
    const input = await quickAdd("Buy milk");

    expect(
      await screen.findByText(
        "Something went wrong while adding the page. Try again, and restart Pikos if it keeps happening."
      )
    ).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe("Buy milk");
  });

  it("clears the message once the user types again", async () => {
    vi.spyOn(MockStorageAdapter.prototype, "createPage").mockRejectedValue(
      new Error("disk is full")
    );
    const input = await quickAdd("Buy milk");
    await screen.findByText(
      "Something went wrong while adding the page. Try again, and restart Pikos if it keeps happening."
    );

    fireEvent.change(input, { target: { value: "Buy oat milk" } });

    await waitFor(() =>
      expect(
        screen.queryByText(
          "Something went wrong while adding the page. Try again, and restart Pikos if it keeps happening."
        )
      ).toBeNull()
    );
  });
});

describe("QuickAddDialog — an empty line", () => {
  it("shakes the input until the shake animation ends", async () => {
    const input = await quickAdd("");
    expect(input.className).toContain("animate-shake");

    // jsdom has no AnimationEvent, so React listens for WebKit's prefixed name there.
    fireEvent(input, new Event("webkitAnimationEnd", { bubbles: true }));

    expect(input.className).not.toContain("animate-shake");
  });
});

describe("QuickAddDialog — the Add button", () => {
  it("names Add and open on ⇧↵ in its tooltip, with no key strip under it", async () => {
    await quickAdd("");

    const add = screen.getByRole("button", { name: "Add" });
    fireEvent.focus(add);

    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain(`Add and open${comboLabel("Shift+Enter")}`);
    expect(screen.queryByText("Close")).toBeNull();
  });

  it("adds and opens the page on ⇧↵", async () => {
    const createPage = vi.spyOn(MockStorageAdapter.prototype, "createPage");
    const input = await quickAdd("");
    fireEvent.change(input, { target: { value: "Plan the trip" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });

    await waitFor(() => expect(createPage).toHaveBeenCalledOnce());
    const created = await (createPage.mock.results[0]!.value as ReturnType<
      MockStorageAdapter["createPage"]
    >);
    await waitFor(() => expect(screen.getByTestId("open-page").textContent).toBe(created.id));
    expect(screen.queryByLabelText("Quick Add input")).toBeNull();
  });
});
