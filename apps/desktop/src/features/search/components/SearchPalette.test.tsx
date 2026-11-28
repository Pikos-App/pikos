import { MockStorageAdapter } from "@pikos/core/testing";
// A plain query is one FTS5 search; an operator query is a structured listPages filter. These
// specs pin which path answers which.
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { addDays, format } from "date-fns";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PagesContextValue } from "@/shared/context/PagesContext";
import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import type { WorkspaceContextValue } from "@/shared/context/WorkspaceContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { Keyboard } from "@/shared/keyboard/registry";
import { renderWithProviders } from "@/test/renderWithProviders";

import { SearchPalette } from "./SearchPalette";

// The adapter is per-provider-tree, so seeding has to happen from inside the
// same tree the palette renders in — hence a probe rather than a setup call.
type Api = {
  pages: PagesContextValue;
  setOpenDialog: (d: "search" | null) => void;
  workspace: WorkspaceContextValue;
};
const apiRef: { current: Api | null } = { current: null };

function CaptureApi() {
  const pages = usePages();
  const workspace = useWorkspace();
  const { setOpenDialog } = useUI();
  useEffect(() => {
    apiRef.current = { pages, setOpenDialog, workspace };
  }, [pages, setOpenDialog, workspace]);
  return null;
}

function api(): Api {
  const current = apiRef.current;
  if (!current) throw new Error("api probe never mounted");
  return current;
}

interface SeedPage {
  title: string;
  body?: string;
  done?: boolean;
  folderId?: string | null;
  priority?: 0 | 1 | 2 | 3 | 4;
  scheduledStart?: string;
  tags?: string[];
}

async function seed(pages: SeedPage[]) {
  const storage = api().workspace.storage;
  if (!storage) throw new Error("storage should be available after selectWorkspace");
  for (const p of pages) {
    await storage.createPage({
      content: p.body
        ? JSON.stringify({
            content: [{ content: [{ text: p.body, type: "text" }], type: "paragraph" }],
            type: "doc",
          })
        : "",
      folderId: p.folderId ?? null,
      priority: p.priority ?? 0,
      status: p.done ? "done" : "not_started",
      subtitle: null,
      tags: p.tags ?? [],
      title: p.title,
      ...(p.scheduledStart !== undefined && { scheduledStart: p.scheduledStart }),
    });
  }
  await api().workspace.reload();
}

async function setup(pages: SeedPage[] = [], folderNames: string[] = []) {
  renderWithProviders(
    <>
      <CaptureApi />
      <SearchPalette />
    </>
  );
  await act(async () => {
    await api().workspace.selectWorkspace();
  });
  const folders: Record<string, string> = {};
  await act(async () => {
    for (const name of folderNames) {
      const folder = await api().pages.createFolder({ name });
      folders[name] = folder.id;
    }
  });
  if (pages.length > 0) {
    await act(async () => {
      await seed(pages.map((p) => ({ ...p, folderId: resolveSeedFolder(p.folderId, folders) })));
    });
  }
  act(() => {
    api().setOpenDialog("search");
  });
  return folders;
}

function resolveSeedFolder(
  folderId: string | null | undefined,
  folders: Record<string, string>
): string | null {
  if (folderId == null) return null;
  return folders[folderId] ?? folderId;
}

function type(value: string) {
  const input = screen.getByPlaceholderText(/Search pages/);
  fireEvent.change(input, { target: { value } });
}

/** Result rows are buttons; matching on the accessible name survives the
 *  <span> splitting that highlighting introduces inside a title. */
function findRow(title: string) {
  return screen.findByRole("button", { name: new RegExp(title) });
}

function queryRow(title: string) {
  return screen.queryByRole("button", { name: new RegExp(title) });
}

afterEach(cleanup);

describe("SearchPalette — plain queries", () => {
  it("returns the FTS match and drops the rest", async () => {
    await setup([{ title: "alpha report" }, { title: "beta notes" }]);

    type("alpha");

    expect(await findRow("alpha report")).toBeInTheDocument();
    expect(queryRow("beta notes")).toBeNull();
  });

  it("waits for two characters before querying", async () => {
    await setup([{ title: "alpha report" }]);

    type("a");

    await new Promise((r) => setTimeout(r, 250));
    expect(queryRow("alpha report")).toBeNull();
  });

  it("hides completed matches behind the toggle", async () => {
    await setup([{ title: "alpha report" }, { done: true, title: "alpha archive" }]);

    type("alpha");

    expect(await findRow("alpha report")).toBeInTheDocument();
    expect(queryRow("alpha archive")).toBeNull();

    fireEvent.click(await screen.findByText("Show completed (1)"));

    expect(await findRow("alpha archive")).toBeInTheDocument();
    expect(screen.getByText("Hide completed (1)")).toBeInTheDocument();
  });

  it("offers no completed toggle once a search with it on matches nothing completed", async () => {
    await setup([{ title: "alpha report" }, { done: true, title: "alpha archive" }]);
    type("alpha");
    fireEvent.click(await screen.findByText("Show completed (1)"));
    await findRow("alpha archive");

    type("report");

    await waitFor(() => {
      expect(queryRow("alpha archive")).toBeNull();
    });
    expect(screen.queryByText(/completed/i)).toBeNull();
  });
});

describe("SearchPalette — operators", () => {
  it("filters by tag without any free text", async () => {
    await setup([
      { tags: ["work"], title: "alpha report" },
      { tags: ["home"], title: "beta notes" },
    ]);

    type("tag:work");

    expect(await findRow("alpha report")).toBeInTheDocument();
    expect(queryRow("beta notes")).toBeNull();
  });

  it("runs an operator query on a single character, below the FTS floor", async () => {
    await setup([{ tags: ["work"], title: "alpha report" }]);

    type("tag:work");

    expect(await findRow("alpha report")).toBeInTheDocument();
  });

  it("intersects the filter with the free text around it", async () => {
    await setup([
      { tags: ["work"], title: "alpha report" },
      { tags: ["work"], title: "beta notes" },
    ]);

    type("tag:work alpha");

    expect(await findRow("alpha report")).toBeInTheDocument();
    expect(queryRow("beta notes")).toBeNull();
  });

  it("filters by priority", async () => {
    await setup([
      { priority: 1, title: "alpha urgent" },
      { priority: 4, title: "beta someday" },
    ]);

    type("priority:urgent");

    expect(await findRow("alpha urgent")).toBeInTheDocument();
    expect(queryRow("beta someday")).toBeNull();
  });

  it("leaves priority off the second line when a page has none", async () => {
    await setup([
      { priority: 0, scheduledStart: "2026-09-12", title: "alpha report" },
      { priority: 1, scheduledStart: "2026-09-12", title: "beta report" },
    ]);

    type("report");

    expect(await findRow("alpha report")).toHaveAccessibleName(expect.not.stringContaining("None"));
    expect(await findRow("beta report")).toHaveAccessibleName(expect.stringContaining("Urgent"));
  });

  it("filters by folder name, fuzzily", async () => {
    await setup([{ folderId: "Work", title: "alpha report" }, { title: "beta notes" }], ["Work"]);

    type("folder:wor");

    expect(await findRow("alpha report")).toBeInTheDocument();
    expect(queryRow("beta notes")).toBeNull();
  });

  it("returns nothing for a folder name that matches no folder", async () => {
    await setup([{ title: "alpha report" }]);

    type("folder:nowhere");

    expect(await screen.findByText("No pages found")).toBeInTheDocument();
    expect(queryRow("alpha report")).toBeNull();
  });

  it("filters by due date range", async () => {
    await setup([
      { scheduledStart: "2026-03-18", title: "alpha soon" },
      { scheduledStart: "2026-06-01", title: "beta later" },
      { title: "gamma unscheduled" },
    ]);

    type("due:2026-03-01..2026-03-31");

    expect(await findRow("alpha soon")).toBeInTheDocument();
    expect(queryRow("beta later")).toBeNull();
    expect(queryRow("gamma unscheduled")).toBeNull();
  });

  it("filters to scheduled pages with is:scheduled", async () => {
    await setup([
      { scheduledStart: "2026-03-18", title: "alpha soon" },
      { title: "beta unscheduled" },
    ]);

    type("is:scheduled");

    expect(await findRow("alpha soon")).toBeInTheDocument();
    expect(queryRow("beta unscheduled")).toBeNull();
  });

  it("keeps an unknown operator as search text", async () => {
    await setup([{ title: "ratio:1 experiment" }, { title: "beta notes" }]);

    type("ratio:1");

    expect(await findRow("ratio:1 experiment")).toBeInTheDocument();
    expect(queryRow("beta notes")).toBeNull();
  });
});

describe("SearchPalette — is:done", () => {
  it("surfaces completed pages without the toggle being on", async () => {
    await setup([{ title: "alpha open" }, { done: true, title: "alpha archived" }]);

    type("is:done");

    expect(await findRow("alpha archived")).toBeInTheDocument();
    expect(queryRow("alpha open")).toBeNull();
  });

  it("reports that the operator, not the toggle, is showing them", async () => {
    await setup([{ done: true, title: "alpha archived" }]);

    type("is:done");

    expect(await screen.findByText("Showing completed: is:done")).toBeInTheDocument();
    expect(screen.queryByText(/Show completed \(/)).toBeNull();
  });

  it("keeps completed pages out for is:open", async () => {
    await setup([{ title: "alpha open" }, { done: true, title: "alpha archived" }]);

    type("is:open");

    expect(await findRow("alpha open")).toBeInTheDocument();
    await waitFor(() => {
      expect(queryRow("alpha archived")).toBeNull();
    });
  });
});

describe("SearchPalette — narrowing chips", () => {
  function chip(name: string) {
    return within(screen.getByRole("group", { name: "Narrow to" })).findByRole("button", { name });
  }

  it("writes a state's operator into the field and narrows to it, the field still typeable", async () => {
    await setup([
      { title: "alpha open" },
      { title: "beta open" },
      { done: true, title: "alpha archived" },
    ]);

    fireEvent.click(await chip("Open"));

    expect(screen.getByPlaceholderText(/Search pages/)).toHaveValue("is:open ");
    expect(await findRow("beta open")).toBeInTheDocument();
    expect(queryRow("alpha archived")).toBeNull();

    type("is:open alpha");

    await waitFor(() => {
      expect(queryRow("beta open")).toBeNull();
    });
    expect(await findRow("alpha open")).toBeInTheDocument();
  });

  it("names finished pages Completed, not Done", async () => {
    await setup([{ title: "alpha open" }, { done: true, title: "alpha archived" }]);

    fireEvent.click(await chip("Completed"));

    expect(screen.getByPlaceholderText(/Search pages/)).toHaveValue("is:done ");
    expect(await findRow("alpha archived")).toBeInTheDocument();
    expect(queryRow("alpha open")).toBeNull();
  });

  it("offers each folder and tag, quoting a folder name with a space", async () => {
    await setup(
      [
        { folderId: "Home office", tags: ["desk"], title: "alpha filed" },
        { tags: ["desk"], title: "beta loose" },
      ],
      ["Home office"]
    );

    fireEvent.click(await chip("Home office"));

    expect(screen.getByPlaceholderText(/Search pages/)).toHaveValue('folder:"Home office" ');
    expect(await findRow("alpha filed")).toBeInTheDocument();
    expect(queryRow("beta loose")).toBeNull();

    type("");
    fireEvent.click(await chip("#desk"));

    expect(screen.getByPlaceholderText(/Search pages/)).toHaveValue("tag:desk ");
    expect(await findRow("beta loose")).toBeInTheDocument();
  });
});

describe("SearchPalette — command mode", () => {
  afterEach(() => {
    Keyboard.unregister("test-command");
    Keyboard.unregister("test-unlabelled");
    Keyboard.unregister("test-gated");
    Keyboard.unregister("test-scattered");
    Keyboard.unregister("test-word");
  });

  function registerCommand(handler: () => void) {
    Keyboard.register({
      combo: "Mod+9",
      group: "Navigation",
      handler,
      id: "test-command",
      label: "Do the thing",
    });
  }

  it("lists commands as soon as > is typed, below the two-character floor", async () => {
    await setup([{ title: "alpha report" }]);
    registerCommand(() => undefined);

    type(">");

    expect(await screen.findByRole("button", { name: /Do the thing/ })).toBeInTheDocument();
    expect(queryRow("alpha report")).toBeNull();
  });

  it("shows the binding's combo beside its label", async () => {
    await setup();
    registerCommand(() => undefined);

    type(">");

    const row = await screen.findByRole("button", { name: /Do the thing/ });
    expect(row.textContent).toContain("9");
  });

  it("filters commands on the text after the >", async () => {
    await setup();
    registerCommand(() => undefined);

    type(">thing");
    expect(await screen.findByRole("button", { name: /Do the thing/ })).toBeInTheDocument();

    type(">dtt");
    expect(await screen.findByRole("button", { name: /Do the thing/ })).toBeInTheDocument();

    type(">zzz");
    expect(await screen.findByText("No matching commands")).toBeInTheDocument();
  });

  it("runs the binding and closes on Enter", async () => {
    await setup();
    let ran = 0;
    registerCommand(() => {
      ran += 1;
    });

    type(">thing");
    await screen.findByRole("button", { name: /Do the thing/ });

    fireEvent.keyDown(screen.getByPlaceholderText(/Search pages/), { key: "Enter" });

    expect(ran).toBe(1);
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(/Search pages/)).toBeNull();
    });
  });

  it("runs the binding on click", async () => {
    await setup();
    let ran = 0;
    registerCommand(() => {
      ran += 1;
    });

    type(">");
    fireEvent.click(await screen.findByRole("button", { name: /Do the thing/ }));

    expect(ran).toBe(1);
  });

  it("leaves out unlabelled bindings and ones their gate has closed", async () => {
    await setup();
    registerCommand(() => undefined);
    Keyboard.register({ combo: "Mod+8", handler: () => undefined, id: "test-unlabelled" });
    Keyboard.register({
      combo: "Mod+7",
      handler: () => undefined,
      id: "test-gated",
      label: "Gated away",
      when: () => false,
    });

    type(">");

    expect(await screen.findByRole("button", { name: /Do the thing/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Gated away/ })).toBeNull();
  });

  it("never opens on a destructive command, so Enter straight after > can't run one", async () => {
    await setup();
    let deleted = 0;
    let ran = 0;
    Keyboard.register({
      combo: "Mod+7",
      destructive: true,
      handler: () => {
        deleted += 1;
      },
      id: "test-gated",
      label: "Delete the thing",
    });
    registerCommand(() => {
      ran += 1;
    });

    type(">");
    await screen.findByRole("button", { name: /Delete the thing/ });
    fireEvent.keyDown(screen.getByPlaceholderText(/Search pages/), { key: "Enter" });

    expect(deleted).toBe(0);
    expect(ran).toBe(1);
  });

  it("ranks a word that starts with the filter above scattered letters, and marks what matched", async () => {
    await setup();
    Keyboard.register({
      combo: "Mod+7",
      handler: () => undefined,
      id: "test-scattered",
      label: "Create a label",
    });
    Keyboard.register({
      combo: "Mod+6",
      handler: () => undefined,
      id: "test-word",
      label: "Toggle calendar",
    });

    type(">cal");

    const rows = await screen.findAllByRole("button", { name: /Create a label|Toggle calendar/ });
    expect(rows.map((r) => r.getAttribute("aria-label") ?? r.textContent)).toEqual([
      expect.stringContaining("Toggle calendar"),
      expect.stringContaining("Create a label"),
    ]);
    const marked = rows[0]?.querySelectorAll("mark");
    expect([...(marked ?? [])].map((m) => m.textContent).join("")).toBe("cal");
  });

  it("offers no undo when nothing has been deleted", async () => {
    await setup();

    type(">undo");

    expect(await screen.findByText("No matching commands")).toBeInTheDocument();
  });
});

describe("SearchPalette — recent pages", () => {
  it("lists pages opened this session, most recent first", async () => {
    await setup([{ title: "Alpha" }, { title: "Beta" }, { title: "Gamma" }]);
    const seeded = await api().workspace.storage!.listPages();
    const idOf = (title: string) => seeded.find((p) => p.title === title)!.id;

    act(() => {
      api().pages.recordPageOpened(idOf("Beta"));
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    act(() => {
      api().pages.recordPageOpened(idOf("Alpha"));
    });

    await waitFor(() => {
      const titles = screen
        .getAllByRole("button")
        .map((b) => b.textContent ?? "")
        .filter((text) => /Alpha|Beta|Gamma/.test(text));
      expect(titles.map((t) => t.match(/Alpha|Beta|Gamma/)![0])).toEqual(["Alpha", "Beta"]);
    });
  });
});

describe("SearchPalette — when a search runs", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("searches at once after a pause, and waits out a quick second keystroke", async () => {
    await setup([{ title: "Zephyr notes" }]);
    const search = vi.spyOn(MockStorageAdapter.prototype, "searchPages");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });

    act(() => type("ze"));
    expect(search).toHaveBeenCalledTimes(0);
    await act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(search.mock.calls.map(([q]) => q)).toEqual(["ze"]);

    act(() => type("zep"));
    await act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(search).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(150);
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(search.mock.calls.map(([q]) => q)).toEqual(["ze", "zep"]);
  });
});

describe("SearchPalette — moving a result", () => {
  async function pageNamed(title: string) {
    const pages = await api().workspace.storage!.listPages();
    return pages.find((p) => p.title === title)!;
  }

  it("sends a found page to tomorrow from its right-click menu, keeping its time", async () => {
    await setup([{ scheduledStart: "2026-01-05T09:30:00", title: "alpha report" }]);
    type("alpha");

    fireEvent.contextMenu(await findRow("alpha report"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Tomorrow" }));

    const tomorrow = format(addDays(new Date(), 1), "yyyy-MM-dd");
    await waitFor(async () =>
      expect((await pageNamed("alpha report")).scheduledStart).toBe(`${tomorrow}T09:30:00`)
    );
    expect(screen.queryByPlaceholderText(/Search pages/)).toBeNull();
  });

  it("moves a found page to a day picked from its right-click menu, keeping its time", async () => {
    await setup([{ scheduledStart: "2026-01-05T09:30:00", title: "alpha report" }]);
    type("alpha");

    fireEvent.contextMenu(await findRow("alpha report"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "When" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pick a date…" }));
    const picker = await screen.findByRole("dialog", { name: "Schedule picker" });
    fireEvent.click(within(picker).getByRole("button", { name: "Tomorrow" }));

    const tomorrow = format(addDays(new Date(), 1), "yyyy-MM-dd");
    await waitFor(async () =>
      expect((await pageNamed("alpha report")).scheduledStart).toBe(`${tomorrow}T09:30:00`)
    );
    expect(screen.queryByPlaceholderText(/Search pages/)).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Schedule picker" })).toBeNull();
  });

  it("files a found page in a folder from its right-click menu", async () => {
    const folders = await setup([{ title: "alpha report" }], ["Work"]);
    type("alpha");

    fireEvent.contextMenu(await findRow("alpha report"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Move to folder" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Work" }));

    await waitFor(async () =>
      expect((await pageNamed("alpha report")).folderId).toBe(folders["Work"])
    );
  });

  it("offers a repeating page no day to move to, as a list does", async () => {
    await setup([{ scheduledStart: "2026-01-05T09:30:00", title: "alpha standup" }]);
    const page = await pageNamed("alpha standup");
    await act(async () => {
      await api().pages.createRecurrence({
        pageId: page.id,
        rrule: "FREQ=DAILY",
        rruleExdates: [],
        scheduledStart: "2026-01-05T09:30:00",
        timezone: "UTC",
      });
    });
    type("alpha");

    fireEvent.contextMenu(await findRow("alpha standup"));

    expect(await screen.findByRole("menuitem", { name: "Move to folder" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Today" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Tomorrow" })).toBeNull();
  });
});
