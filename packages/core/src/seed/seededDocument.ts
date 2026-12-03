// The long pages the large-page research measured, shared by the test double that seeds them and
// the app benchmark that types into them, so both time the same document.

/** One word in twenty is "the", about its share of English, so Find on it matches as often as it
 *  would on a real page. */
const SEED_WORDS = [
  "the",
  "meeting",
  "draft",
  "review",
  "garden",
  "budget",
  "travel",
  "notes",
  "design",
  "plan",
  "call",
  "week",
  "about",
  "from",
  "project",
  "after",
  "morning",
  "list",
  "idea",
  "follow",
];

export type SeedShape = "prose" | "log";

const SEED_MARKS = [
  { type: "bold" },
  { type: "italic" },
  { type: "code" },
  { attrs: { href: "https://example.com" }, type: "link" },
];

/**
 * An editor document of exactly `words` words in one of the two shapes the large-page research
 * measured: prose mixing headings, bullet and task lists, quotes, code blocks, and marks on a third
 * of its paragraphs; or a log of one short line per paragraph under a heading every 20 lines, as a dated journal runs.
 * Words vary by page so text shaping can't serve one repeated run from cache.
 */
export function seededDocument(
  words: number,
  page: number,
  shape: SeedShape
): { content: string; text: string } {
  const runs: string[] = [];
  let used = 0;

  // ProseMirror rejects an empty text node, so a run past the last word is no node at all.
  const run = (n: number, marks?: object[]): object[] => {
    const count = Math.min(n, words - used);
    if (count <= 0) return [];

    const text = Array.from(
      { length: count },
      (_, k) => SEED_WORDS[(used + k + page) % SEED_WORDS.length]
    ).join(" ");
    used += count;
    runs.push(text);

    return [{ text, type: "text", ...(marks ? { marks } : {}) }];
  };
  const paragraph = (content: object[]) => ({ content, type: "paragraph" });
  const space = { text: " ", type: "text" };
  const markedParagraph = (mark: object) =>
    paragraph([...run(20), space, ...run(6, [mark]), space, ...run(24)]);
  const list = (type: "bulletList" | "taskList", items: number, n: number) => ({
    content: Array.from({ length: items }, (_, k) => ({
      content: [paragraph(run(n))],
      type: type === "taskList" ? "taskItem" : "listItem",
      ...(type === "taskList" ? { attrs: { checked: k % 2 === 0 } } : {}),
    })),
    type,
  });

  const blocks: object[] = [];
  for (let cycle = 0; used < words; cycle += 1) {
    if (shape === "log") {
      blocks.push({ attrs: { level: 3 }, content: run(3), type: "heading" });
      for (let line = 0; line < 20; line += 1) blocks.push(paragraph(run(10)));
      continue;
    }

    blocks.push(
      { attrs: { level: 2 }, content: run(5), type: "heading" },
      markedParagraph(SEED_MARKS[cycle % SEED_MARKS.length] ?? {}),
      paragraph(run(50)),
      list("bulletList", 3, 10),
      paragraph(run(50)),
      list("taskList", 3, 8),
      { content: [paragraph(run(25))], type: "blockquote" }
    );
    if (cycle % SEED_MARKS.length === 0) {
      blocks.push({ attrs: { language: null }, content: run(12), type: "codeBlock" });
    }
  }

  return { content: JSON.stringify({ content: blocks, type: "doc" }), text: runs.join("\n") };
}
