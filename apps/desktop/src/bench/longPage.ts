import type { StorageAdapter } from "@pikos/core";
import { seededDocument, type SeedShape } from "@pikos/core/seed";

import { nextPaint, whenShown } from "./session";

/** The shapes and lengths the large-page research measured, and 0.6.0's speed bars hold at the
 *  longest. */
const SHAPES: SeedShape[] = ["prose", "log"];
const WORDS = [20_000, 100_000, 500_000];
const KEY_SAMPLES = 15;
const ENTER_SAMPLES = 5;
const FIND_SAMPLES = 5;
const PAUSE_MS = 300;
/** Long enough for the last long page's editor to be torn down and collected before the next opens,
 *  so its cost isn't counted in the next page's first paint. */
const SETTLE_MS = 1_000;
/** Drawing the rest of a 500,000-word page after its first screen takes seconds, not milliseconds. */
const LOADED_TIMEOUT_MS = 120_000;

export interface LongPageTimes {
  shape: SeedShape;
  words: number;
  openMs: number[];
  keyMs: number[];
  enterMs: number[];
  findFirstMs: number[];
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

const editorFor = (id: string) =>
  document.querySelector<HTMLElement>(`[contenteditable="true"][data-page-id="${CSS.escape(id)}"]`);

/** From a change to the frame after it has painted, as a person sees it. */
async function untilPainted(change: () => void): Promise<number> {
  const start = performance.now();
  change();
  await nextPaint();
  return performance.now() - start;
}

/** React keeps its own copy of a field's value, so a script has to go through the native setter. */
function typeInto(field: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** A caret at the end of the paragraph halfway down, where an edit reflows the most below it. */
async function caretMidPage(editor: HTMLElement) {
  const paragraphs = [...editor.children].filter((block) => block.tagName === "P");
  const mid = paragraphs[Math.floor(paragraphs.length / 2)];
  if (!mid) throw new Error("the long page has no paragraphs");
  editor.focus();
  const last = mid.lastChild ?? mid;
  const range = document.createRange();
  range.setStart(last, last.nodeType === Node.TEXT_NODE ? (last.textContent?.length ?? 0) : 0);
  range.collapse(true);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(range);
  mid.scrollIntoView({ block: "center" });
  await nextPaint();
  await nextPaint();
}

/** Opens a page and waits until the whole of it is drawn. */
async function openAndSettle(openPage: (id: string) => void, id: string, what: string) {
  openPage(id);
  await whenShown(() => editorFor(id) != null, what);
  await whenShown(() => !editorFor(id)?.hasAttribute("aria-busy"), what, LOADED_TIMEOUT_MS);
  await nextPaint();
}

async function timePage(
  storage: StorageAdapter,
  openPage: (id: string) => void,
  shortPage: string,
  shape: SeedShape,
  words: number
): Promise<LongPageTimes> {
  const page = await storage.createPage({
    content: seededDocument(words, 0, shape).content,
    folderId: null,
    priority: 0,
    status: "not_started",
    tags: [],
    title: `A ${words}-word ${shape} page`,
  });

  // From a short page, as a person comes to a long one, rather than from the last long page.
  await openAndSettle(openPage, shortPage, "the short page");
  await sleep(SETTLE_MS);
  // First paint: the editor holds the page and the frame after it has drawn its first screen.
  const start = performance.now();
  openPage(page.id);
  await whenShown(() => editorFor(page.id) != null, `the ${shape} page in the editor`);
  await nextPaint();
  const openMs = [performance.now() - start];

  const editor = editorFor(page.id)!;
  await whenShown(
    () => !editor.hasAttribute("aria-busy"),
    `the whole ${shape} page drawn`,
    LOADED_TIMEOUT_MS
  );
  await caretMidPage(editor);

  // A letter goes in as typing does, through the browser's own insert; the first two carry focus
  // work unrelated to the page's length.
  const letter = () => document.execCommand("insertText", false, "x");
  for (let i = 0; i < 2; i++) await untilPainted(letter);
  const keyMs: number[] = [];
  for (let i = 0; i < KEY_SAMPLES; i++) keyMs.push(await untilPainted(letter));

  const enter = () =>
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
  const enterMs: number[] = [];
  for (let i = 0; i < ENTER_SAMPLES; i++) enterMs.push(await untilPainted(enter));

  // ⌘F as the keyboard sends it: an import of the page menu would split the editor into a chunk
  // of its own in the bench build, and time a different bundle from the one that ships.
  editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "f", metaKey: true }));
  const field = () => document.querySelector<HTMLInputElement>('input[placeholder="Find…"]');
  await whenShown(() => field() != null, "Find");
  const input = field()!;
  input.focus();
  const count = () => input.nextElementSibling?.textContent ?? "";
  const findFirstMs: number[] = [];
  for (let i = 0; i < FIND_SAMPLES; i++) {
    typeInto(input, "");
    await whenShown(() => count() === "", "Find to clear");
    await sleep(PAUSE_MS);
    const begin = performance.now();
    typeInto(input, "t");
    await whenShown(() => /^\d+ of [1-9]/.test(count()), "Find's matches");
    await nextPaint();
    findFirstMs.push(performance.now() - begin);
  }
  document.querySelector<HTMLElement>('button[aria-label="Close find"]')?.click();
  await nextPaint();

  return { enterMs, findFirstMs, keyMs, openMs, shape, words };
}

/** Each shape at each length: opening it, a letter and Enter mid-page, and Find's first letter. */
export async function timeLongPages(
  storage: StorageAdapter,
  openPage: (id: string) => void
): Promise<LongPageTimes[]> {
  const short = await storage.createPage({
    content: seededDocument(50, 0, "prose").content,
    folderId: null,
    priority: 0,
    status: "not_started",
    tags: [],
    title: "A short page",
  });
  const times: LongPageTimes[] = [];
  for (const shape of SHAPES) {
    for (const words of WORDS) {
      times.push(await timePage(storage, openPage, short.id, shape, words));
    }
  }
  return times;
}
