// Tutorial seed — onboarding data seeded on first workspace creation.
// Teaches Pikos concepts through real pages that showcase key features.
// Called automatically in selectWorkspace() for new workspaces.

import { getLocalTimezone } from "@pikos/core";
import type { StorageAdapter } from "@pikos/core";
import { addDays, addHours, format, getHours, isSameDay, set, startOfHour } from "date-fns";

import { IS_MACOS } from "@/shared/constants/platform";
import { formatCombo } from "@/shared/keyboard/formatCombo";

const MARKER = "Welcome to Pikos";

/** Shown in the "How it works" page's body, so the page's own fields must be what this line parses to. */
export const HOW_IT_WORKS_QUICK_ADD = "How it works tomorrow 9am for 1h #tutorial !high";

async function alreadySeeded(adapter: StorageAdapter): Promise<boolean> {
  const { results } = await adapter.searchPages(MARKER);
  return results.some((r) => r.title.startsWith(MARKER));
}

/** Names iCloud sync only in a build whose Settings offers it. */
function privacyLine(): string {
  const exception = __PIKOS_ICLOUD_SYNC__ ? " unless you turn on iCloud sync" : "";

  return `Your pages stay on this device${exception}. There is no account, and nothing is tracked.`;
}

/** A combo as running text, written the way the app's own shortcut hints write it: "⌘N" on Mac, "Ctrl+N" elsewhere. */
function shortcut(combo: string): string {
  return formatCombo(combo).join(IS_MACOS ? "" : "+");
}

/**
 * Pick the next hour boundary at least ~1h from now. If that lands after 21:00,
 * fall back to 09:00 the next day so the demo block is never crammed into the
 * late evening.
 */
function pickFutureSlot(now: Date): Date {
  const buffered = addHours(startOfHour(now), 2);
  if (!isSameDay(buffered, now) || getHours(buffered) > 21) {
    return set(addDays(now, 1), { hours: 9, milliseconds: 0, minutes: 0, seconds: 0 });
  }
  return buffered;
}

export async function seedTutorial(
  adapter: StorageAdapter
): Promise<{ welcomePageId: string; folderId: string } | null> {
  if (await alreadySeeded(adapter)) return null;

  const now = new Date();
  const tz = getLocalTimezone();

  // ── Single tutorial folder ──────────────────────────────────────────────
  // Named "Start here" (not "Tutorial") so it reads as something to work
  // through and delete, not a folder to keep around.

  const tutorial = await adapter.createFolder({
    color: "#6366f1",
    name: "Start here",
    parentId: null,
  });

  // ── Welcome page (marker + landing) ─────────────────────────────────────
  // Scheduled today so the user sees it on the calendar — a small live demo
  // of the "every page is also a calendar event" idea.

  const welcomeStart = pickFutureSlot(now);
  const welcomeEnd = addHours(welcomeStart, 1);

  const welcome = await adapter.createPage({
    content: doc(
      p(
        "Every page is something you can write in, schedule, and check off when it’s done. " +
          privacyLine()
      ),
      h3("A few things to try"),
      bullets(
        `Click + above the page list to add a new page (or press ${shortcut("Mod+N")})`,
        `Click the calendar icon in the right pane to flip between editor and calendar (or press ${shortcut("Mod+Shift+C")})`,
        "Drag a page from the list onto a time slot to schedule it",
        `Click the search icon above the page list to search every page by content, not just titles (or press ${shortcut("Mod+K")})`,
        "Tick the checkbox beside a page to mark it done"
      ),
      h3("When you’re done"),
      p(
        "Right-click the “Start here” folder in the sidebar and choose Delete. These pages will go with it. " +
          "If you delete something by accident, look for the Undo toast at the bottom of the screen."
      )
    ),
    folderId: tutorial.id,
    priority: 0,
    status: "not_started",
    subtitle: "Notes, tasks, and calendar in one app, stored on your device.",
    tags: ["tutorial"],
    title: "Welcome to Pikos 👋",
  });
  await adapter.createPageSchedule({
    pageId: welcome.id,
    scheduledEnd: format(welcomeEnd, "yyyy-MM-dd'T'HH:mm:ss"),
    scheduledStart: format(welcomeStart, "yyyy-MM-dd'T'HH:mm:ss"),
    timezone: tz,
  });

  const howStart = set(addDays(now, 1), { hours: 9, milliseconds: 0, minutes: 0, seconds: 0 });
  const howEnd = addHours(howStart, 1);

  const howItWorks = await adapter.createPage({
    content: doc(
      p("Most of Pikos is three steps: add, schedule, complete."),
      h3("1. Add"),
      p(
        `Click + above the page list (or press ${shortcut("Mod+N")}) and type what you want to do. ` +
          "Pikos picks out the date, time, and duration from plain English:"
      ),
      bullets(
        "go for a run tomorrow 7am for 30m",
        "call dentist monday 9am",
        "book club thursday 7pm"
      ),
      p(
        "Type a # word to tag it and !high to raise its priority, or pick a folder from the menu that appears. " +
          "This page was added with one line:"
      ),
      bullets(HOW_IT_WORKS_QUICK_ADD),
      h3("2. Schedule"),
      p(
        "Put something on the calendar by dragging it from the list, or by clicking an empty slot and typing. For all-day things, use the strip at the top of the calendar instead of a time slot."
      ),
      h3("3. Complete"),
      p("Tick the checkbox in the list, on the page, or on the calendar."),
      h3("Repeats"),
      p(
        "Type something like “team meeting every monday at 9am” when adding, or pick a pattern from the repeat button on any page. " +
          "Need to skip one? Click it on the calendar and choose “Skip this occurrence” in the popover."
      ),
      h3("Reminders"),
      p(
        "Pikos nudges you 10 minutes before a scheduled page starts, out of the box. " +
          "Change the lead time, override it per page, or turn reminders off entirely in Settings → Notifications."
      )
    ),
    folderId: tutorial.id,
    priority: 2,
    status: "not_started",
    subtitle: "Type what you want, drop it on the calendar, tick it off.",
    tags: ["tutorial"],
    title: "How it works",
  });
  await adapter.createPageSchedule({
    pageId: howItWorks.id,
    scheduledEnd: format(howEnd, "yyyy-MM-dd'T'HH:mm:ss"),
    scheduledStart: format(howStart, "yyyy-MM-dd'T'HH:mm:ss"),
    timezone: tz,
  });

  await adapter.createPage({
    content: doc(
      p(
        "You don’t have to memorize any of these. Everything’s reachable with the mouse. " +
          "But if you like shortcuts, these are the ones worth learning first."
      ),
      h3("Moving around"),
      bullets(
        `${shortcut("Mod+N")}: New page`,
        `${shortcut("Mod+W")}: Close the current page`,
        `${shortcut("Mod+K")}: Search`,
        `${shortcut("Mod+Shift+C")}: Flip between page and calendar`,
        `${shortcut("Mod+\\")}: Show or hide the sidebar`,
        `${shortcut("Mod+1–9")}: Jump to a folder by position`,
        `${shortcut("Mod+,")}: Open settings`
      ),
      h3("Writing"),
      p(
        "Markdown works as you type: # for headings, - for bullets, > for quotes, and ``` for code."
      ),
      bullets(
        "/: Open the block menu",
        `${shortcut("Mod+B")}, ${shortcut("Mod+I")}, ${shortcut("Mod+U")}: Bold, italic, underline`,
        `${shortcut("Mod+Shift+K")}: Add a link`,
        `${shortcut("Mod+F")}: Find in the page`,
        "Tab, Shift+Tab: Indent or outdent a list"
      ),
      h3("Calendar"),
      bullets(
        "← / →: Previous or next week",
        "T: Jump back to today",
        "Click an empty slot to create a page (drag across slots to set its duration)",
        "Drag the bottom edge of a page to change its duration"
      ),
      p("The full list is in Settings → Shortcuts.")
    ),
    folderId: tutorial.id,
    priority: 0,
    status: "not_started",
    subtitle: "A reference for when you want one. You don’t need these to use the app.",
    tags: ["tutorial", "reference"],
    title: "Shortcuts & tips",
  });

  await adapter.recordFirstRunSeed();
  return { folderId: tutorial.id, welcomePageId: welcome.id };
}

// ── Tiptap JSON helpers (browser-safe, no Node deps) ───────────────────────

type Node = Record<string, unknown>;

function doc(...nodes: Node[]): string {
  return JSON.stringify({ content: nodes, type: "doc" });
}

function p(text: string): Node {
  return { content: [{ text, type: "text" }], type: "paragraph" };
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
