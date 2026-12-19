// The pages a new workspace starts with. Each one teaches a single thing by being it.
//
// Titles, order, folder, tags, lessons and dates are shared with the iPhone through
// packages/core/src/pages/starterPages.json.
// A page's lesson is its subtitle. The bodies are each app's own, since one says click and the
// other says tap.
//
// Two pages sit on tomorrow morning's calendar, so the week a new person opens on isn't empty.
// They're set to never remind: a reminder due, or the daily summary counting them, would ask for
// notification permission before the person has planned anything of their own. None is dated
// today, which would take the place of Today's first-page invitation.

import {
  formatDateOnly,
  getLocalTimezone,
  STARTER_FOLDER,
  STARTER_PAGES,
  type StorageAdapter,
} from "@pikos/core";
import { addDays } from "date-fns";

import { IS_MACOS } from "@/shared/constants/platform";
import { formatCombo } from "@/shared/keyboard/formatCombo";

/** Shown as lines to type into Quick Add, so each must parse to a page with a time. */
export const TIMED_EXAMPLES = [
  "book club thursday 7pm",
  "go for a run tomorrow 7am for 30m #health",
];
export const REPEATING_EXAMPLE = "water the plants every sunday 10am";

/** A page reminder of this many minutes means it never reminds. */
const NEVER_REMIND = -1;

/** Names iCloud sync only in a build whose Settings offers it. */
function privacyLine(): string {
  const exception = __PIKOS_ICLOUD_SYNC__ ? " unless you turn on iCloud sync" : "";

  return `Your pages stay on this device${exception}. There is no account, and nothing is tracked.`;
}

/** A combo as running text, written the way the app's own shortcut hints write it: "⌘N" on Mac, "Ctrl+N" elsewhere. */
function shortcut(combo: string): string {
  return formatCombo(combo).join(IS_MACOS ? "" : "+");
}

/** Returns the folder it planted, or null in a workspace that already has pages, where it plants nothing. */
export async function seedTutorial(adapter: StorageAdapter): Promise<string | null> {
  const hasPages = (await adapter.listPages()).length > 0;
  if (hasPages) return null;

  const folder = await adapter.createFolder({
    color: STARTER_FOLDER.color,
    name: STARTER_FOLDER.name,
    parentId: null,
  });

  const plant = async (title: string, lesson: string, content: string) => {
    const page = await adapter.createPage({
      content,
      folderId: folder.id,
      priority: 0,
      status: "not_started",
      subtitle: lesson,
      tags: ["tutorial"],
      title,
    });
    const when = STARTER_PAGES.find((shared) => shared.title === title)?.date;
    if (when) {
      const day = formatDateOnly(addDays(new Date(), when.day));
      await adapter.createPageSchedule({
        pageId: page.id,
        scheduledEnd: `${day}T${when.end}:00`,
        scheduledStart: `${day}T${when.start}:00`,
        timezone: getLocalTimezone(),
      });
      await adapter.createPageReminder({ minutesBefore: NEVER_REMIND, pageId: page.id });
    }
    return page;
  };

  const welcome = await plant(
    "Welcome to Pikos",
    "Every page is a note you can tick off.",
    doc(
      p("Write anything you like here. Then tick its checkbox in the list, and it’s done."),
      p(privacyLine()),
      p(
        "The other pages in this folder each show you one thing to try. When you’re finished with them, " +
          "right-click “Start here” in the sidebar and choose Delete. The pages go with it."
      )
    )
  );

  await plant(
    "Put this page on your calendar",
    "With a time, it’s an event too.",
    doc(
      p(
        `Click the calendar button at the top right (or press ${shortcut("Mod+Shift+C")}). ` +
          "Then drag this page from the list to any time you like."
      ),
      p("It’s still this page. Click its block and choose Open page to come back here."),
      p(`You can also say the time when you add a page. Press ${shortcut("Mod+N")} and type:`),
      bullets(...TIMED_EXAMPLES)
    )
  );

  await plant(
    "Link this page to another",
    "Keep a plan one step from its notes.",
    doc(
      {
        content: [
          text("This is a link: "),
          { attrs: { label: null, pageId: welcome.id, title: welcome.title }, type: "pageLink" },
          text(". Click it to go to that page."),
        ],
        type: "paragraph",
      },
      p("To make one of your own, type [[ on the line below and pick a page."),
      { type: "paragraph" }
    )
  );

  await plant(
    "Make this page repeat",
    "Every day, week, or month.",
    doc(
      p(
        "Click the repeat button (the two arrows under the title) and pick how often. " +
          "It starts today, and every date is on your calendar."
      ),
      p(
        "Tick it off and only that date is done. To skip a later date, click it on the calendar and choose Delete this date."
      ),
      p(`You can also say it when you add a page. Press ${shortcut("Mod+N")} and type:`),
      bullets(REPEATING_EXAMPLE)
    )
  );

  await plant(
    "Shortcuts and tips",
    "Here when you want them.",
    doc(
      h3("Anywhere"),
      bullets(
        `${shortcut("Mod+N")}: New page`,
        `${shortcut("Mod+K")}: Search every page by what’s in it`,
        `${shortcut("Mod+Shift+C")}: Flip between page and calendar`
      ),
      h3("Adding a page"),
      bullets("#word: Add a tag", "!high: Set the priority"),
      h3("Writing"),
      bullets("/: Headings, lists, tables, and more", `${shortcut("Mod+F")}: Find in the page`),
      h3("Calendar"),
      bullets(
        "T: Jump back to today",
        "Click an empty slot to add a page there",
        "Drag a block’s bottom edge to change how long it runs"
      ),
      p(
        "Pikos reminds you 10 minutes before a page starts. Change that in Settings → Reminders. " +
          "Every shortcut is in Settings → Shortcuts."
      )
    )
  );

  await adapter.recordFirstRunSeed();
  return folder.id;
}

// ── Tiptap JSON helpers (browser-safe, no Node deps) ───────────────────────

type Node = Record<string, unknown>;

function doc(...nodes: Node[]): string {
  return JSON.stringify({ content: nodes, type: "doc" });
}

function text(value: string): Node {
  return { text: value, type: "text" };
}

function p(value: string): Node {
  return { content: [text(value)], type: "paragraph" };
}

function h3(value: string): Node {
  return { attrs: { level: 3 }, content: [text(value)], type: "heading" };
}

function bullets(...items: string[]): Node {
  return {
    content: items.map((item) => ({
      content: [p(item)],
      type: "listItem",
    })),
    type: "bulletList",
  };
}
