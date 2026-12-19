/**
 * The competitor comparison, stated once: the compare page and `llms.txt` both render this
 * table. Prose elsewhere restates some of these facts and is checked against this file at
 * release, not generated from it.
 *
 * `scripts/release.sh` reads `COMPARISON_CHECKED` and refuses to tag once it is over three
 * months old, so keep it on one line as an ISO date.
 */

export type Cell = boolean | "Paid" | "Plugin";

export interface ComparedApp {
  name: string;
  notes: Cell;
  tasks: Cell;
  calendar: Cell;
  pageLinks: Cell;
  onDevice: Cell;
  noAccount: Cell;
  phone: Cell;
  sync: Cell;
  noSubscription: Cell;
  price: string;
  sourceAvailable: boolean;
  /** Where each fact was checked. Pikos has none because its row is owned by the release. */
  sources: string[];
}

export const COMPARISON_CHECKED = "2026-09-26";

export const apps: ComparedApp[] = [
  {
    name: "Pikos",
    notes: true,
    tasks: true,
    calendar: true,
    pageLinks: true,
    onDevice: true,
    noAccount: true,
    phone: false,
    sync: false,
    noSubscription: true,
    price: "Free",
    sourceAvailable: true,
    sources: [],
  },
  {
    name: "NotePlan",
    notes: true,
    tasks: true,
    calendar: true,
    pageLinks: true,
    onDevice: true,
    noAccount: true,
    phone: true,
    sync: true,
    noSubscription: false,
    price: "$99/yr",
    sourceAvailable: false,
    sources: [
      "https://noteplan.co/features",
      "https://help.noteplan.co/article/115-linking-notes",
      "https://noteplan.co/pricing",
      "https://help.noteplan.co/article/31-where-are-my-notes-saved",
      "https://help.noteplan.co/article/16-what-is-the-difference-between-cloudkit-vs-icloud-drive",
    ],
  },
  {
    name: "Notion",
    notes: true,
    tasks: true,
    calendar: true,
    pageLinks: true,
    onDevice: false,
    noAccount: false,
    phone: true,
    sync: true,
    noSubscription: true,
    price: "Free",
    sourceAvailable: false,
    sources: [
      "https://www.notion.com/pricing",
      "https://www.notion.com/help/use-pages-offline",
      "https://www.notion.com/help/create-links-and-backlinks",
    ],
  },
  {
    name: "Obsidian",
    notes: true,
    tasks: "Plugin",
    calendar: "Plugin",
    pageLinks: true,
    onDevice: true,
    noAccount: true,
    phone: true,
    sync: "Paid",
    noSubscription: false,
    price: "Free",
    sourceAvailable: false,
    sources: [
      "https://obsidian.md/pricing",
      "https://obsidian.md/help/bases",
      "https://obsidian.md/help/links",
    ],
  },
  {
    name: "Logseq",
    notes: true,
    tasks: true,
    calendar: "Plugin",
    pageLinks: true,
    onDevice: true,
    noAccount: true,
    phone: true,
    sync: "Paid",
    noSubscription: false,
    price: "Free",
    sourceAvailable: true,
    sources: [
      "https://github.com/logseq/docs/blob/master/db-version.md",
      "https://discuss.logseq.com/t/why-linking-matters-in-logseq/8434",
    ],
  },
  {
    name: "TickTick",
    notes: true,
    tasks: true,
    calendar: "Paid",
    pageLinks: true,
    onDevice: false,
    noAccount: false,
    phone: true,
    sync: true,
    noSubscription: false,
    price: "Free",
    sourceAvailable: false,
    sources: [
      "https://ticktick.com/upgrade",
      "https://help.ticktick.com/articles/7055780476358754304",
      "https://help.ticktick.com/articles/7351523697951244288",
    ],
  },
  {
    name: "Things",
    notes: false,
    tasks: true,
    calendar: false,
    pageLinks: false,
    onDevice: true,
    noAccount: true,
    phone: "Paid",
    sync: true,
    noSubscription: true,
    price: "$49.99",
    sourceAvailable: false,
    sources: [
      "https://apps.apple.com/us/app/things-3/id904280696?mt=12",
      "https://apps.apple.com/us/app/things-3/id904237743",
      "https://culturedcode.com/things/support/articles/2803583/",
      "https://culturedcode.com/things/support/articles/2803586/",
    ],
  },
  {
    name: "Todoist",
    notes: false,
    tasks: true,
    calendar: "Paid",
    pageLinks: false,
    onDevice: false,
    noAccount: false,
    phone: true,
    sync: true,
    noSubscription: false,
    price: "Free",
    sourceAvailable: false,
    sources: [
      "https://www.todoist.com/pricing",
      "https://todoist.com/help/articles/use-the-calendar-layout-in-todoist-lPHRQTu0o",
      "https://www.todoist.com/help/articles/add-a-task-description-rOryWIHn",
    ],
  },
];

type FeatureKey = Exclude<keyof ComparedApp, "name" | "sources">;

interface Feature {
  key: FeatureKey;
  label: string;
  longLabel: string;
  /** Off where the page is too narrow for it; `llms.txt` shows every feature. */
  onSite: boolean;
  /** Joins the legend wherever the feature is shown. */
  note?: string;
}

export const features: Feature[] = [
  { key: "notes", label: "Notes", longLabel: "Notes", onSite: true },
  { key: "tasks", label: "Tasks", longLabel: "Tasks", onSite: true },
  { key: "calendar", label: "Calendar", longLabel: "Calendar view", onSite: true },
  {
    key: "pageLinks",
    label: "Links",
    longLabel: "Links between notes",
    onSite: true,
    note: "Links means linking one note or task to another by its name, not pasting a copied address.",
  },
  {
    key: "onDevice",
    label: "On your computer",
    longLabel: "Stored on your computer",
    onSite: true,
  },
  { key: "noAccount", label: "No account", longLabel: "No account required", onSite: true },
  { key: "phone", label: "Phone app", longLabel: "Phone app", onSite: true },
  { key: "sync", label: "Sync", longLabel: "Sync", onSite: true },
  {
    key: "noSubscription",
    label: "No subscription",
    longLabel: "No subscription needed",
    onSite: true,
    note: "No subscription means nothing in the row needs one; a one-off purchase doesn't count.",
  },
  {
    key: "price",
    label: "Price",
    longLabel: "Price",
    onSite: false,
    note: "Price is the base app.",
  },
  { key: "sourceAvailable", label: "Source", longLabel: "Source available", onSite: false },
];

export function legend(shown: Feature[]): string {
  const notes = shown.flatMap((f) => (f.note ? [f.note] : []));
  return [
    ...notes,
    "Paid means that part costs extra, and Plugin means it needs a community plugin.",
  ].join(" ");
}

/** "September 2026". Parsed by hand for the reason `formatDate` in `posts.ts` gives. */
export function checkedMonth(): string {
  const [year, month] = COMPARISON_CHECKED.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

export function comparisonMarkdown(): string {
  const text = (v: Cell | string) => (v === true ? "Yes" : v === false ? "No" : v);
  const rows = [
    ["Feature", ...apps.map((a) => a.name)],
    ...features.map((f) => [f.longLabel, ...apps.map((a) => text(a[f.key]))]),
  ];
  const widths = rows[0].map((_, col) => Math.max(...rows.map((r) => r[col].length)));
  const line = (r: string[]) => `| ${r.map((c, i) => c.padEnd(widths[i])).join(" | ")} |`;
  const rule = `|${widths.map((w) => "-".repeat(w + 2)).join("|")}|`;
  return [line(rows[0]), rule, ...rows.slice(1).map(line)].join("\n");
}
