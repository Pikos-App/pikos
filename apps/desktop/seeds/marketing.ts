// Marketing seed: one person's ordinary week, work and life together, for the hero recording.
// Called automatically when VITE_SEED=marketing is set.

import type { NewPage, StorageAdapter } from "@pikos/core";
import type { MockStorageAdapter } from "@pikos/core";
import { addDays } from "date-fns";

/** The recording week's dates: day 0 is a Monday under the recordings' mocked clock. */
export function marketingWeek() {
  const now = new Date();
  const day = (offset: number) => addDays(now, offset).toISOString().slice(0, 10);
  return { fri: day(4), mon: day(0), thu: day(3), tue: day(1), wed: day(2) };
}

export async function seedMarketing(adapter: StorageAdapter): Promise<void> {
  await seedMarketingNative(adapter);
  await connectTeamCalendar(adapter);
}

const ZONE = "America/Los_Angeles";

/** The week's own pages and folders, with no calendar connected. */
export async function seedMarketingNative(adapter: StorageAdapter): Promise<void> {
  // Clear any existing data to prevent duplicates on re-mount
  (adapter as MockStorageAdapter).clear();
  const { fri, mon, tue, wed } = marketingWeek();

  const work = await adapter.createFolder({ color: "#6366f1", name: "Work", parentId: null });
  const personal = await adapter.createFolder({
    color: "#10b981",
    name: "Personal",
    parentId: null,
  });
  const notes = await adapter.createFolder({ color: "#f59e0b", name: "Notes", parentId: null });

  // ═══════════════════════════════════════════════════════════════════════════
  // SCHEDULE MAP: a light week, so the one block the hero recording adds is the
  // only thing that moves. Titles stay short enough to read whole in a narrow
  // weekday column.
  //
  // The hero recording (e2e/record-hero.spec.ts) types "Call the dentist tomorrow 3pm" on
  // Monday, so Tuesday at 3 stays empty and nothing else here mentions a dentist. It ticks
  // Monday's swim, which has just finished.
  //
  // Blocks marked ° come from the connected calendar, and are read-only in the app.
  //
  //         MON            TUE            WED            THU            FRI
  //         ─────────────  ─────────────  ─────────────  ─────────────  ─────────────
  //  [all-day Fri: Mum's birthday]
  //
  //  11:00  Write the      Team meeting°                 Team meeting°
  //  12:00  report                        Lunch with Jo
  //   1:00  Swim
  //   2:00                                                              Haircut
  //   3:00                 (recorded)
  //   4:00                 School pickup  Piano lesson                  Call home
  // ═══════════════════════════════════════════════════════════════════════════

  await scheduledPage(adapter, {
    content: doc(
      p("The quarterly report for Thursday's review. Numbers are in, it needs the story."),
      h3("Still to do"),
      bullets(
        "Summary at the top, three lines at most",
        "Charts for sign-ups and churn",
        "Ask Priya to read it before it goes out"
      )
    ),
    end: `${mon}T12:30:00`,
    folderId: work.id,
    priority: 2,
    start: `${mon}T11:00:00`,
    subtitle: "Due Thursday",
    tags: ["writing"],
    title: "Write the report",
  });

  await scheduledPage(adapter, {
    content: doc(p("Twenty lengths, then the sauna if there's time.")),
    end: `${mon}T13:30:00`,
    folderId: personal.id,
    priority: 0,
    start: `${mon}T12:30:00`,
    subtitle: "Lunchtime lanes",
    tags: ["exercise"],
    title: "Swim",
  });

  await scheduledPage(adapter, {
    content: doc(p("Gate 3. Remember the spare jumper, it's football after.")),
    end: `${tue}T16:30:00`,
    folderId: personal.id,
    priority: 0,
    start: `${tue}T16:00:00`,
    subtitle: "Gate 3",
    tags: ["family"],
    title: "School pickup",
  });

  await scheduledPage(adapter, {
    content: doc(p("The new place on Elm Street. Jo's choosing.")),
    end: `${wed}T13:00:00`,
    folderId: personal.id,
    priority: 0,
    start: `${wed}T12:00:00`,
    subtitle: "The new place on Elm",
    tags: ["friends"],
    title: "Lunch with Jo",
  });

  await scheduledPage(adapter, {
    content: doc(p("Practise the left hand on the second page before this.")),
    end: `${wed}T17:00:00`,
    folderId: personal.id,
    priority: 0,
    start: `${wed}T16:00:00`,
    subtitle: "Bring the new book",
    tags: ["music"],
    title: "Piano lesson",
  });

  await scheduledPage(adapter, {
    content: doc(p("Short on top, same as last time.")),
    end: `${fri}T15:00:00`,
    folderId: personal.id,
    priority: 0,
    start: `${fri}T14:00:00`,
    subtitle: "Same as last time",
    tags: [],
    title: "Haircut",
  });

  await scheduledPage(adapter, {
    content: doc(p("Sing first, then ask about the trip in May.")),
    end: `${fri}T16:30:00`,
    folderId: personal.id,
    priority: 2,
    start: `${fri}T16:00:00`,
    subtitle: "It's Mum's birthday",
    tags: ["family"],
    title: "Call home",
  });

  const birthday = await adapter.createPage({
    content: doc(p("Card is in the drawer. Flowers ordered for the morning.")),
    folderId: personal.id,
    priority: 0,
    status: "not_started",
    subtitle: "Card's in the drawer",
    tags: ["family"],
    title: "Mum's birthday",
  });
  await adapter.createPageSchedule({ pageId: birthday.id, scheduledStart: fri });

  // ── Notes: unscheduled pages to keep ────────────────────────────────────

  await adapter.createPage({
    content: doc(
      h2("To read"),
      bullets(
        "Four Thousand Weeks, about making peace with limited time",
        "The Creative Act, on making things",
        "Range, on why generalists do well"
      )
    ),
    folderId: notes.id,
    priority: 4,
    status: "not_started",
    subtitle: "Books people have mentioned",
    tags: ["reading"],
    title: "Books to read",
  });

  await adapter.createPage({
    content: doc(
      bullets(
        "Lisbon in May, if the flights are under 400",
        "The coast road north, three nights",
        "Somewhere with a lake for the summer"
      )
    ),
    folderId: notes.id,
    priority: 4,
    status: "not_started",
    subtitle: "Places for this year",
    tags: ["travel"],
    title: "Trip ideas",
  });

  // ── Inbox: unscheduled, with one done so Completed has a row to open on ──

  await adapter.createPage({
    content: doc(p("Lisbon, the second week of May. Check the Thursday flights first.")),
    folderId: null,
    priority: 2,
    status: "not_started",
    subtitle: "Lisbon, second week",
    tags: ["travel"],
    title: "Book flights for May",
  });

  await adapter.createPage({
    content: doc(p("Photos taken, the form's filled in. Posted on Friday.")),
    folderId: null,
    priority: 3,
    status: "done",
    subtitle: "Posted Friday",
    tags: [],
    title: "Renew passport",
  });
}

type ScheduledPage = Pick<NewPage, "content" | "priority" | "subtitle" | "tags" | "title"> & {
  end: string;
  folderId: string;
  start: string;
};

async function scheduledPage(
  adapter: StorageAdapter,
  { end, start, ...page }: ScheduledPage
): Promise<void> {
  const created = await adapter.createPage({ ...page, status: "not_started" });
  await adapter.createPageSchedule({
    pageId: created.id,
    scheduledEnd: end,
    scheduledStart: start,
    timezone: ZONE,
  });
}

// Google, not CalDAV: the mock's canned CalDAV calendars are Personal and Work,
// both of which this sidebar already has as native folders.
async function connectTeamCalendar(adapter: StorageAdapter): Promise<void> {
  const { thu, tue } = marketingWeek();
  const mock = adapter as MockStorageAdapter;
  const account = await adapter.connectGoogleAccount();
  const team = account.calendars.find((c) => c.displayName === "Team")!;
  const teamFolder = (await adapter.toggleSyncCalendar(team.id, true, "#0ea5e9")).folderId!;

  async function syncedEvent(title: string, body: string, start: string, end: string) {
    const page = await mock.seedMirrorPage({
      content: doc(p(body)),
      folderId: teamFolder,
      priority: 0,
      scheduledEnd: end,
      scheduledStart: start,
      status: "not_started",
      tags: [],
      title,
    });
    mock.markPageSynced(page.id, { location: "Zoom", state: "active", timezone: ZONE });
  }

  await syncedEvent(
    "Team meeting",
    "Weekly. Bring one thing that went well.",
    `${tue}T11:00:00`,
    `${tue}T12:00:00`
  );
  await syncedEvent(
    "Team meeting",
    "Report review. Send it round the night before.",
    `${thu}T11:00:00`,
    `${thu}T12:00:00`
  );
}

// ── Tiptap JSON helpers (browser-safe, no Node deps) ───────────────────────

type Node = Record<string, unknown>;

function doc(...nodes: Node[]): string {
  return JSON.stringify({ content: nodes, type: "doc" });
}

function p(text: string): Node {
  return { content: [{ text, type: "text" }], type: "paragraph" };
}

function h2(text: string): Node {
  return { attrs: { level: 2 }, content: [{ text, type: "text" }], type: "heading" };
}

function h3(text: string): Node {
  return { attrs: { level: 3 }, content: [{ text, type: "text" }], type: "heading" };
}

function bullets(...items: string[]): Node {
  return {
    content: items.map((text) => ({
      content: [p(text)],
      type: "listItem",
    })),
    type: "bulletList",
  };
}
