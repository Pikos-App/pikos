// What the page list draws when the view cache serves it: the view's lists as sections, each row
// as the store shows it (unsaved edits included), without the rows an edit took out of their
// section.

import type { ListSection, ListSlot, PageSummary } from "@pikos/core";
import {
  belongsToView,
  compareByScheduledStart,
  dateKey,
  isOpen,
  upcomingDayLabel,
  viewerStart,
  withTodayOccurrences,
} from "@pikos/core";

import type { CachedView } from "./useCachedView";

export interface CachedList {
  sections: ListSection[];
  pages: PageSummary[];
  ids: string[];
  loading: boolean;
  ensure: (section: string, first: number, last: number) => void;
  allIds: () => Promise<string[]>;
  rows: (ids: string[]) => Promise<PageSummary[]>;
  single: CachedView | null;
  sectionPages: (section: string) => Promise<PageSummary[]>;
}

interface Section {
  key: string;
  header: ListSection["header"];
  holds: (page: PageSummary) => boolean;
}

function startDay(page: PageSummary): string | null {
  const start = viewerStart(page);
  return start ? dateKey(start) : null;
}

function sectionsOf(viewId: string, views: CachedView[], today: string): Section[] {
  if (viewId === "today") {
    return [
      {
        header: { collapsible: true, label: "Overdue" },
        holds: (p) => isOpen(p) && (startDay(p) ?? today) < today,
        key: "overdue",
      },
      {
        // Headed only beside an Overdue section; see `buildCachedList`.
        header: { collapsible: false, label: "Scheduled" },
        holds: (p) => isOpen(p) && startDay(p) === today,
        key: "today",
      },
    ];
  }
  if (viewId === "upcoming") {
    return views.map((view) => {
      const day = view.key.dates?.from ?? today;
      return {
        header: { collapsible: false, label: upcomingDayLabel(day, today) },
        holds: (p) => isOpen(p) && startDay(p) === day,
        key: day,
      };
    });
  }
  return [
    { header: null, holds: (p) => isOpen(p) && belongsToView(p, viewId, today), key: "list" },
  ];
}

/**
 * Synced series whose occurrence today stands in for a head on another day, by head id; the
 * occurrence moves the row into today's section, as `withTodayOccurrences` does for the full list.
 */
function todaySwaps(pages: PageSummary[], occurrences: PageSummary[], today: string) {
  const synced = pages.filter((p) => p.syncState != null);
  const swapped = withTodayOccurrences(synced, occurrences, today);
  const swaps = new Map<string, { head: PageSummary; occurrence: PageSummary }>();
  swapped.forEach((page, i) => {
    const head = synced[i];
    if (head && page !== head) swaps.set(head.id, { head, occurrence: page });
  });
  return swaps;
}

export function buildCachedList(input: {
  viewId: string;
  views: CachedView[];
  pages: PageSummary[];
  hiddenIds: Set<string>;
  occurrences: PageSummary[];
  today: string;
  /** Show nothing yet, as loading: Today waits for the series heads rather than draw without its
   *  occurrences and then gain them. */
  waiting?: boolean;
}): CachedList {
  const list = buildList(input);
  // A view of several lists, as Upcoming is one a day, also waits for every list's first rows:
  // drawn as each landed, it would redraw once per list, each redraw holding up the next arrival.
  if (!input.waiting && !list.loading) return list;
  return {
    ...list,
    loading: true,
    pages: [],
    sections: list.sections.map((s) => ({ ...s, header: null, slots: [], tail: 0 })),
  };
}

/** A row a section shows, and its place in the view's own list. */
interface Shown {
  slot: ListSlot;
  place: number;
}

/** Put an occurrence after the loaded pages that start no later than it. */
function insertByTime(shown: Shown[], occurrence: PageSummary): void {
  let at = 0;
  for (const [index, { slot }] of shown.entries()) {
    if ("placeholder" in slot) continue;
    if (compareByScheduledStart(slot, occurrence) > 0) break;
    at = index + 1;
  }

  shown.splice(at, 0, { place: shown[at - 1]?.place ?? 0, slot: occurrence });
}

function buildList(input: Parameters<typeof buildCachedList>[0]): CachedList {
  const { hiddenIds, occurrences, pages, today, viewId, views } = input;
  const swaps =
    viewId === "today" ? todaySwaps(pages, occurrences, today) : new Map<string, never>();
  const defs = sectionsOf(viewId, views, today);

  // Each shown slot's place in its list, so loading asks for what the list needs: rows left out
  // or added here would otherwise shift every place after them.
  const places = new Map<string, number[]>();
  const sections: ListSection[] = defs.map((def, i) => {
    const view = views[i];
    if (!view) return { count: 0, header: def.header, key: def.key, slots: [], tail: 0 };
    let count = view.total;
    const shown: Shown[] = [];
    view.slots.forEach((slot, place) => {
      const isLeftOut =
        !("placeholder" in slot) &&
        (swaps.has(slot.id) || hiddenIds.has(slot.id) || !def.holds(slot));
      if (isLeftOut) {
        count -= 1;
        return;
      }

      shown.push({ place, slot });
    });
    if (def.key === "today") {
      for (const { occurrence } of swaps.values()) insertByTime(shown, occurrence);
      count += swaps.size;
    }
    places.set(
      def.key,
      shown.map((s) => s.place)
    );
    return {
      count,
      header: def.header,
      key: def.key,
      slots: shown.map((s) => s.slot),
      tail: view.tail,
    };
  });

  const [overdue, todays] = sections;
  if (viewId === "today" && overdue && todays && overdue.count <= 0) todays.header = null;

  const viewOf = new Map(defs.map((def, i) => [def.key, views[i]]));
  const shownPages = sections.flatMap((s) =>
    s.slots.filter((x): x is PageSummary => !("placeholder" in x))
  );
  return {
    allIds: async () => (await Promise.all(views.map((v) => v.allIds()))).flat(),
    ensure: (section, first, last) => {
      const view = viewOf.get(section);
      if (!view) return;
      const placed = places.get(section) ?? [];
      const placeOf = (at: number) => placed[at] ?? view.ids.length + (at - placed.length);
      const known = placed.slice(first, last + 1);
      view.ensure(Math.min(placeOf(first), ...known), Math.max(placeOf(last), ...known));
    },
    ids: views.flatMap((v) => v.ids),
    loading: views.some((v) => v.loading),
    pages: shownPages,
    rows: (ids) => views[0]?.rows(ids) ?? Promise.resolve([]),
    sectionPages: async (section) => {
      const view = viewOf.get(section);
      const def = defs.find((d) => d.key === section);
      if (!view || !def) return [];
      const fetched = await view.rows(await view.allIds());
      return fetched.filter(
        (page) => !swaps.has(page.id) && !hiddenIds.has(page.id) && def.holds(page)
      );
    },
    sections,
    single: viewId === "today" || viewId === "upcoming" ? null : (views[0] ?? null),
  };
}
