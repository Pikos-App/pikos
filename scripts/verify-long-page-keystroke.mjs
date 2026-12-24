#!/usr/bin/env node
// Times a keystroke on a 500,000-word page in Pikos Verify, the real app's WKWebView, and fails
// when the letter takes 30 ms or more to paint.
//
//   node scripts/verify-long-page-keystroke.mjs
//
// It launches a fresh Pikos Verify (scripts/verify-desktop.mjs, which builds it), makes one page,
// sets the scale harness's "prose" shape into it through the editor (MockStorageAdapter's
// seededDocument: headings, paragraphs, bullet and task lists, quotes, code blocks), types a
// letter mid-page and times each from the insert to the first task after the next frame. The
// window comes to the front while it runs; it cleans up after itself. Exit 0 under the bar.
//
// The bar is what a keystroke costs once nothing in a list item gets a render layer of its own
// (editor.css, Lists). On 2026-12-02 it read 30 ms with Spotlight indexing in the background,
// where one layer per list item had made it 75 ms on the same run. A busy machine reads slower,
// so run it at rest.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DRIVE = fileURLToPath(new URL("./verify-desktop.mjs", import.meta.url));
const BAR_MS = 30;

function drive(...args) {
  const run = spawnSync(process.execPath, [DRIVE, ...args], { encoding: "utf8" });
  if (run.status !== 0) {
    throw new Error(`verify-desktop ${args[0]} failed:\n${run.stderr || run.stdout}`);
  }
  return run.stdout.trim();
}

// Sets the page's body to the prose shape at 500,000 words, through the editor, so it is saved and
// drawn as a typed page would be.
const FILL = `
const WORDS = 500000;
const SEED = "plan review notes draft meeting budget project idea follow up call design write read ship test fix email team client report week month goal task launch sprint retro roadmap".split(" ");
const MARKS = [{ type: "bold" }, { type: "italic" }, { type: "code" }, { type: "strike" }];
let used = 0;
const run = (n, marks) => {
  const count = Math.min(n, WORDS - used);
  if (count <= 0) return [];
  const text = Array.from({ length: count }, (_, k) => SEED[(used + k) % SEED.length]).join(" ");
  used += count;
  return [{ text, type: "text", ...(marks ? { marks } : {}) }];
};
const paragraph = (content) => ({ content, type: "paragraph" });
const space = { text: " ", type: "text" };
const list = (type, items, n) => ({
  content: Array.from({ length: items }, (_, k) => ({
    content: [paragraph(run(n))],
    type: type === "taskList" ? "taskItem" : "listItem",
    ...(type === "taskList" ? { attrs: { checked: k % 2 === 0 } } : {}),
  })),
  type,
});
const blocks = [];
for (let cycle = 0; used < WORDS; cycle++) {
  blocks.push(
    { attrs: { level: 2 }, content: run(5), type: "heading" },
    paragraph([...run(20), space, ...run(6, [MARKS[cycle % MARKS.length]]), space, ...run(24)]),
    paragraph(run(50)),
    list("bulletList", 3, 10),
    paragraph(run(50)),
    list("taskList", 3, 8),
    { content: [paragraph(run(25))], type: "blockquote" }
  );
  if (cycle % MARKS.length === 0) blocks.push({ attrs: { language: null }, content: run(12), type: "codeBlock" });
}
const ed = document.querySelector('[aria-label="Page content"]');
ed.editor.commands.setContent({ content: blocks.filter((b) => !b.content || b.content.length), type: "doc" }, { emitUpdate: true });
await new Promise((r) => setTimeout(r, 3000));
return { blocks: ed.children.length, words: used };
`;

// Types 15 letters mid-page after two to warm up, and returns the medians of each phase.
const TIME = `
const ed = document.querySelector('[aria-label="Page content"]');
const paragraphs = [...ed.children].filter((b) => b.tagName === "P");
const mid = paragraphs[Math.floor(paragraphs.length / 2)];
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
ed.focus();
const range = document.createRange();
const last = mid.lastChild ?? mid;
range.setStart(last, last.nodeType === 3 ? last.length : 0);
range.collapse(true);
getSelection().removeAllRanges();
getSelection().addRange(range);
mid.scrollIntoView({ block: "center" });
await frame();
await frame();
for (let i = 0; i < 2; i++) {
  document.execCommand("insertText", false, "x");
  await frame();
}
const times = [];
for (let i = 0; i < 15; i++) {
  const start = performance.now();
  document.execCommand("insertText", false, "x");
  const script = performance.now() - start;
  const frameStart = await new Promise((r) => requestAnimationFrame(() => r(performance.now() - start)));
  await new Promise((r) => setTimeout(r));
  times.push({ frameStart, paint: performance.now() - start, script });
  await frame();
}
const median = (k) => Math.round(times.map((t) => t[k]).sort((a, b) => a - b)[7]);
return { frameStart: median("frameStart"), paint: median("paint"), script: median("script") };
`;

let ok = false;
try {
  drive("launch");
  drive("menu", "new_page");
  drive("type", "Long page");
  drive("key", "Shift+Enter");
  drive("click", "Page content", "textbox");
  const filled = JSON.parse(drive("eval", FILL));
  if (filled.words !== 500000) throw new Error(`the page holds ${filled.words} words, not 500,000`);
  const t = JSON.parse(drive("eval", TIME));
  ok = t.paint < BAR_MS;
  console.log(
    `${ok ? "✓" : "✗"} a letter mid-page on ${filled.blocks} blocks paints in ${t.paint} ms ` +
      `(script ${t.script} ms, frame starts ${t.frameStart} ms; bar ${BAR_MS} ms)`
  );
} catch (error) {
  console.error(`✗ ${error.message}`);
} finally {
  try {
    drive("cleanup");
  } catch (error) {
    console.error(`cleanup: ${error.message}`);
  }
}
process.exit(ok ? 0 : 1);
