import { getLocalTimezone, type ViewKey } from "@pikos/core";
import { addDays, format, parseISO, subDays } from "date-fns";
import { useEffect, useRef } from "react";

import { STORAGE_KEYS } from "@/shared/constants/storage";
import { useCalendarSettings } from "@/shared/context/CalendarSettingsContext";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";

import {
  type TextSizeControls,
  timeCalendarFrames,
  timeLongPageFrames,
  timeTextSizeFrames,
  timeTextSizeSteps,
} from "./frames";
import { timeLongPages } from "./longPage";
import {
  benchFinish,
  benchMemory,
  benchOptions,
  benchPlan,
  launchStages,
  nextPaint,
  whenShown,
} from "./session";

const COUNTS = {
  captures: 10,
  coldFolders: 10,
  completes: 10,
  directOpens: 20,
  ipcCalls: 30,
  listOpens: 20,
  renames: 10,
  scrollSteps: 20,
  searches: 20,
  warmSwitches: 26,
  weeks: 10,
};
const HOVER_MS = 250;
/** Longer than the editor's and the search's typing bursts, so each open and each search is a
 *  fresh one rather than the tail of the last, as it is when a person does them. */
const PAUSE_MS = 300;
/** `pikos stress seed` puts this word in the same fifty pages whatever the workspace size. */
const SEARCH_WORD = "zephyr";
/** Each launch starts on Inbox with no page open and the calendar on this week, whatever the
 *  last one left, because sizes share the bench build's settings and a page from one corpus
 *  isn't in the next. */
const RESTORED_STATE_KEYS = [
  STORAGE_KEYS.calendarBottomCollapsed,
  STORAGE_KEYS.calendarDensity,
  STORAGE_KEYS.calendarReferenceDate,
  STORAGE_KEYS.calendarScrollHour,
  STORAGE_KEYS.calendarTopCollapsed,
  STORAGE_KEYS.calendarViewMode,
  STORAGE_KEYS.interfaceTextScale,
  STORAGE_KEYS.lastActivePageId,
  STORAGE_KEYS.lastActiveViewId,
  STORAGE_KEYS.lastEditorPageId,
  STORAGE_KEYS.rightPanel,
];
const SMART_VIEWS = ["Today", "Upcoming"];
const DAY_LABEL = /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, /;

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** React keeps its own copy of a field's value, so a script has to go through the native setter. */
function typeInto(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function seeded() {
  let state = 0x5eed;
  return (n: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % n;
  };
}

function hover(el: Element) {
  for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter"]) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: type.endsWith("over") }));
  }
}

async function hoverAndClick(el: HTMLElement, done: () => boolean, what: string) {
  hover(el);
  await sleep(HOVER_MS);
  const start = performance.now();
  el.click();
  await whenShown(done, what);
  await nextPaint();
  return performance.now() - start;
}

const editorShows = (id: string) =>
  document.querySelector<HTMLElement>('[contenteditable="true"][data-page-id]')?.dataset[
    "pageId"
  ] === id;

const listGroup = (name: string) =>
  document.querySelector<HTMLElement>(`[role="group"][aria-label="${CSS.escape(name)}"]`);
const listRows = (name: string) => [
  ...(listGroup(name)?.querySelectorAll<HTMLElement>("[data-page-list-item]") ?? []),
];
const rowById = (id: string) =>
  document.querySelector<HTMLElement>(
    `[role="group"] [data-page-list-item][data-page-id="${CSS.escape(id)}"]`
  );

function sidebarEntry(name: string): HTMLElement {
  const nav = document.querySelector('nav[aria-label="Workspace navigation"]');
  const entry = [...(nav?.querySelectorAll<HTMLElement>("button, [role='button']") ?? [])].find(
    (el) => el.textContent?.trim().startsWith(name)
  );
  if (!entry) throw new Error(`no sidebar entry for ${name}`);
  return entry;
}

/**
 * Switch views through the sidebar. A folder is drawn at its first page row. Today and Upcoming
 * can open on a collapsed section or the empty state, so for them any drawn row counts.
 */
function switchTo(name: string) {
  // A smart list is drawn once it has stopped loading and shows a row, its pages or its empty
  // state: the Completed toggle alone is a row while Today still waits for its lists.
  const drawn = SMART_VIEWS.includes(name)
    ? () => {
        const group = listGroup(name);
        return (
          group?.getAttribute("aria-busy") === "false" &&
          group.querySelector("[data-index]") != null
        );
      }
    : () => listRows(name).length > 0;
  return hoverAndClick(sidebarEntry(name), drawn, `the ${name} list`);
}

function rowInView(list: HTMLElement) {
  const box = list.getBoundingClientRect();
  return [...list.querySelectorAll("[data-page-list-item]")].some((row) => {
    const r = row.getBoundingClientRect();
    return r.bottom > box.top && r.top < box.bottom;
  });
}

export default function BenchRunner() {
  const ui = useUI();
  const uiRef = useRef(ui);
  const calendar = useCalendarSettings();
  const calendarRef = useRef(calendar);
  const textSize = useInterfaceSettings();
  const textSizeRef = useRef(textSize);
  const { storage } = useWorkspace();
  const storageRef = useRef(storage);
  const started = useRef(false);
  useEffect(() => {
    uiRef.current = ui;
    calendarRef.current = calendar;
    textSizeRef.current = textSize;
    storageRef.current = storage;
  });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();

    async function run() {
      const results: Record<string, unknown> = {};
      const pick = seeded();
      const { only, samples } = benchOptions();
      const wants = (area: string) => only == null || only.includes(area);
      const n = (action: keyof typeof COUNTS) => samples ?? COUNTS[action];
      try {
        results["launch"] = await launchStages();
        const today = new Date();
        const plan = await benchPlan(
          n("directOpens"),
          format(subDays(today, 7), "yyyy-MM-dd"),
          format(addDays(today, 7 * (n("weeks") + 2)), "yyyy-MM-dd")
        );
        results["openPages"] = plan.openPages;

        const folders = [...plan.folders];
        const coldFolders: string[] = [];
        while (folders.length > 0 && coldFolders.length < n("coldFolders")) {
          coldFolders.push(folders.splice(pick(folders.length), 1)[0]!.name);
        }
        const visited = new Set(["Inbox"]);
        const goTo = async (name: string) => {
          if (listGroup(name) == null) await switchTo(name);
          visited.add(name);
        };

        if (wants("switch")) {
          const cold: number[] = [];
          for (const name of coldFolders) {
            cold.push(await switchTo(name));
            visited.add(name);
          }
          results["switchColdMs"] = cold;
          const smartCold: number[] = [];
          for (const name of SMART_VIEWS) {
            smartCold.push(await switchTo(name));
            visited.add(name);
          }
          results["switchSmartColdMs"] = smartCold;
        }

        if (wants("open")) {
          const hovered: number[] = [];
          for (let i = 0; i < n("listOpens") && coldFolders.length > 0; i++) {
            const folder = coldFolders[i % coldFolders.length]!;
            await goTo(folder);
            const rows = listRows(folder).filter((row) => row.dataset["active"] !== "true");
            const row = rows[pick(Math.min(rows.length, 12))];
            if (!row) continue;
            const id = row.dataset["pageId"]!;
            hovered.push(await hoverAndClick(row, () => editorShows(id), `page ${id}`));
          }
          results["openHoveredMs"] = hovered;

          // Without a hover first, as a search result or a link does: pages anywhere in the
          // workspace, most of them in no list on screen.
          const direct: number[] = [];
          for (const id of plan.pages) {
            if (editorShows(id)) continue;
            await sleep(PAUSE_MS);
            const start = performance.now();
            uiRef.current.openPage(id);
            await whenShown(() => editorShows(id), `page ${id} in the editor`);
            await nextPaint();
            direct.push(performance.now() - start);
          }
          results["openDirectMs"] = direct;
        }

        if (wants("search")) {
          uiRef.current.setOpenDialog("search");
          const dialog = () => document.querySelector('[aria-label="Search pages"]');
          await whenShown(() => dialog()?.querySelector("input") != null, "the search palette");
          const palette = dialog()!;
          const input = palette.querySelector("input")!;
          const showsMatches = () => palette.querySelector("mark") != null;
          const searches: number[] = [];
          for (let i = 0; i < n("searches"); i++) {
            typeInto(input, "");
            await whenShown(() => !showsMatches(), "the search to clear");
            await sleep(PAUSE_MS);
            const start = performance.now();
            typeInto(input, SEARCH_WORD);
            await whenShown(showsMatches, "search results");
            await nextPaint();
            searches.push(performance.now() - start);
          }
          results["searchMs"] = searches;
          uiRef.current.setOpenDialog(null);
          await nextPaint();
        }

        if (wants("switch")) {
          const order = [...visited];
          const warm: number[] = [];
          const smartWarm: number[] = [];
          for (let i = 0; i < n("warmSwitches") && order.length > 1; i++) {
            const name = order[i % order.length]!;
            if (listGroup(name) != null) continue;
            (SMART_VIEWS.includes(name) ? smartWarm : warm).push(await switchTo(name));
          }
          results["switchWarmMs"] = warm;
          results["switchSmartWarmMs"] = smartWarm;
        }

        if (wants("scroll")) {
          await goTo("Inbox");
          const list = listGroup("Inbox")!;
          const steps = n("scrollSteps");
          const scroll: number[] = [];
          for (let step = 1; step <= steps; step++) {
            const from = list.scrollTop;
            const target = Math.round(((list.scrollHeight - list.clientHeight) * step) / steps);
            if (target <= from + 1) continue;
            const start = performance.now();
            list.scrollTop = target;
            // The list corrects its scroll as rows above the view are measured, so it doesn't come
            // to rest on the target.
            await whenShown(() => list.scrollTop > from && rowInView(list), `rows at ${target}px`);
            await nextPaint();
            scroll.push(performance.now() - start);
          }
          results["scrollMs"] = scroll;
          list.scrollTop = 0;
          await nextPaint();
        }

        if (wants("edit") && coldFolders.length > 0) {
          const folder = coldFolders[0]!;
          await goTo(folder);
          const candidates = () =>
            listRows(folder).filter((row) => row.dataset["active"] !== "true");

          const renames: number[] = [];
          for (let i = 0; i < n("renames"); i++) {
            const row = candidates()[pick(Math.min(candidates().length, 12))];
            if (!row) break;
            const id = row.dataset["pageId"]!;
            row.click();
            await whenShown(() => editorShows(id), `page ${id}`);
            const title = document.querySelector<HTMLElement>(
              '[role="button"][aria-label="Page title"]'
            );
            if (!title) continue;
            title.click();
            const field = () =>
              document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Page title"]');
            await whenShown(() => field() != null, "the title field");
            const renamed = `${field()!.value} r${i}`;
            const start = performance.now();
            typeInto(field()!, renamed);
            // A row's name is its title, then its date and state after commas.
            await whenShown(() => {
              const name = rowById(id)?.getAttribute("aria-label") ?? "";
              return name === renamed || name.startsWith(`${renamed}, `);
            }, `the row renamed to ${renamed}`);
            await nextPaint();
            renames.push(performance.now() - start);
            field()?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
          }
          results["renameMs"] = renames;

          const completes: number[] = [];
          for (let i = 0; i < n("completes"); i++) {
            const row = candidates()[pick(Math.min(candidates().length, 12))];
            const box = row?.querySelector<HTMLElement>('[role="checkbox"][aria-checked="false"]');
            if (!row || !box) break;
            const id = row.dataset["pageId"]!;
            const start = performance.now();
            box.click();
            await whenShown(() => {
              const now = rowById(id);
              return (
                now == null ||
                now.querySelector('[role="checkbox"]')?.getAttribute("aria-checked") === "true"
              );
            }, `page ${id} done`);
            await nextPaint();
            completes.push(performance.now() - start);
          }
          results["completeMs"] = completes;
        }

        if (wants("calendar")) {
          uiRef.current.setRightPanel("calendar");
          const heading = () =>
            document.querySelector('h2[aria-label="Visible week"]')?.textContent ?? null;
          await whenShown(() => heading() != null, "the week calendar");
          await nextPaint();
          const busyDays = new Set(
            plan.busyDays.map((day) => format(parseISO(day), "EEEE, MMMM d"))
          );
          const labels = () =>
            [
              ...(document
                .querySelector('[aria-label="Week calendar"]')
                ?.querySelectorAll("[aria-label]") ?? []),
            ].map((el) => el.getAttribute("aria-label")!);
          const blocks = () =>
            labels()
              .filter((label) => !DAY_LABEL.test(label))
              .join("\n");
          // A week is drawn once the heading moves on, its pages have loaded and, when a seeded page falls
          // in it, its blocks have replaced the last week's. On a busy day most fold into a "+N more"
          // pill, so the test is that the blocks changed, not that a given page is showing.
          const weekDrawn = (before: { heading: string | null; blocks: string }) => () => {
            if (heading() === before.heading) return false;
            const week = document.querySelector('[aria-label="Week calendar"]');
            if (week?.getAttribute("aria-busy") === "true") return false;
            const busy = labels().some((label) => busyDays.has(label));
            return !busy || (blocks() !== "" && blocks() !== before.blocks);
          };
          const move = async (direction: "Next" | "Previous") => {
            const button = document.querySelector<HTMLElement>(
              `button[aria-label="${direction} week"]`
            )!;
            const before = { blocks: blocks(), heading: heading() };
            return hoverAndClick(button, weekDrawn(before), `the ${direction} week`);
          };
          const forward: number[] = [];
          for (let i = 0; i < n("weeks"); i++) forward.push(await move("Next"));
          results["weekColdMs"] = forward;
          const back: number[] = [];
          for (let i = 0; i < n("weeks"); i++) back.push(await move("Previous"));
          results["weekWarmMs"] = back;
          uiRef.current.setRightPanel("editor");
          await nextPaint();
        }

        if (wants("capture")) {
          const opened: number[] = [];
          const committed: number[] = [];
          let cursor: string | null = null;
          for (let i = 0; i < n("captures"); i++) {
            await sleep(PAUSE_MS);
            let start = performance.now();
            uiRef.current.setOpenDialog("quick-add");
            const field = () =>
              document.querySelector<HTMLInputElement>('input[aria-label="Quick Add input"]');
            await whenShown(
              () => field() != null && document.activeElement === field(),
              "quick add"
            );
            await nextPaint();
            opened.push(performance.now() - start);
            const title = `captured thought ${i}`;
            typeInto(field()!, title);
            start = performance.now();
            field()!.dispatchEvent(
              new KeyboardEvent("keydown", { bubbles: true, key: "Enter", shiftKey: true })
            );
            await whenShown(
              () =>
                document.querySelector('[role="button"][aria-label="Page title"]')?.textContent ===
                title,
              `the new page ${title}`
            );
            await nextPaint();
            committed.push(performance.now() - start);
            cursor = document.activeElement?.getAttribute("aria-label") ?? null;
          }
          results["captureOpenMs"] = opened;
          results["captureCommitMs"] = committed;
          results["captureCursor"] = cursor;
        }

        if (wants("ipc") && storageRef.current) {
          // The change counter is the smallest reply there is; a window of the Inbox is the largest the app
          // asks for while you work.
          const adapter = storageRef.current;
          const inbox: ViewKey = {
            dates: null,
            scope: { kind: "inbox" },
            sort: "manual",
            zone: getLocalTimezone(),
          };
          const hop: number[] = [];
          const windowed: number[] = [];
          for (let i = 0; i < n("ipcCalls"); i++) {
            let start = performance.now();
            await adapter.changeState();
            hop.push(performance.now() - start);
            start = performance.now();
            await adapter.listView(inbox, null, 100);
            windowed.push(performance.now() - start);
          }
          results["ipcHopMs"] = hop;
          results["ipcWindowMs"] = windowed;
        }

        // Only when named: a long page costs the same in any workspace, so it runs in launches of
        // its own rather than in every size's.
        if (only?.includes("longpage") && storageRef.current) {
          results["longPage"] = await timeLongPages(storageRef.current, (id) =>
            uiRef.current.openPage(id)
          );
        }

        // Only when named: these play gestures out frame by frame, for `scripts/check-frames.mjs`.
        if (only?.includes("calendarframes")) {
          uiRef.current.setRightPanel("calendar");
          // With the night folded away the densest grids fit the window, and nothing scrolls.
          calendarRef.current.setTopCollapsed(false);
          calendarRef.current.setBottomCollapsed(false);
          results["calendarFrames"] = await timeCalendarFrames((density) =>
            calendarRef.current.setDensity(density)
          );
          uiRef.current.setRightPanel("editor");
          await nextPaint();
        }
        if (only?.includes("textframes")) {
          const controls: TextSizeControls = {
            close: () => uiRef.current.setOpenDialog(null),
            open: (dialog) => uiRef.current.setOpenDialog(dialog),
            openSettings: (open) => uiRef.current.setSettingsOpen(open),
            setScale: (scale) => textSizeRef.current.setTextScale(scale),
            showList: () => uiRef.current.setPageListDrawerOpen(true),
            step: (direction) => textSizeRef.current.stepTextScale(direction),
          };
          await goTo("Inbox");
          results["textSizeFrames"] = await timeTextSizeFrames(() => listGroup("Inbox"), controls);
          results["textSizeSteps"] = await timeTextSizeSteps(controls);
        }
        if (only?.includes("pageframes") && storageRef.current) {
          results["pageFrames"] = await timeLongPageFrames(storageRef.current, (id) =>
            uiRef.current.openPage(id)
          );
        }

        results["memory"] = await benchMemory();
      } catch (e) {
        results["error"] = e instanceof Error ? e.message : String(e);
      }
      for (const key of RESTORED_STATE_KEYS) localStorage.removeItem(key);
      await benchFinish(results);
    }
  }, []);

  return null;
}
