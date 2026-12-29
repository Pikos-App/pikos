import type { Editor } from "@tiptap/core";

const MARKDOWN_PATTERNS: readonly RegExp[] = [
  /^#{1,6}\s+\S/m, // ATX heading: "# Title"
  /^\s*>\s+\S/m, // blockquote: "> quote"
  /^\s*[-*+]\s+\[[ xX]\]\s/m, // task item: "- [ ] todo"
  /^\s*[-*+]\s+\S/m, // bullet list: "- item"
  /^\s*\d+[.)]\s+\S/m, // ordered list: "1. item"
  /^\s*(?:```|~~~)/m, // fenced code block
  /^\s*(?:\*\s*){3,}$/m, // thematic break: "***"
  /^\s*(?:-\s*){3,}$/m, // thematic break: "---"
  /^\s*(?:_\s*){3,}$/m, // thematic break: "___"
  /^\|.*\|\s*$/m, // table row: "| a | b |"
  /\*\*[^\s*][^*]*\*\*/, // bold: "**text**"
  /__[^\s_][^_]*__/, // bold: "__text__"
  /(?:^|[^*\w])\*[^\s*][^*]*\*(?:[^*\w]|$)/, // italic: "*text*"
  /`[^`\n]+`/, // inline code: "`code`"
  /!?\[[^\]]+\]\([^)\s]+\)/, // link or image: "[text](url)"
];

/** Does this plain text contain markdown worth converting on paste? Conservative: bare prose and bare URLs return false so link-on-paste is preserved. */
export function looksLikeMarkdown(text: string): boolean {
  if (!text || text.length < 2) return false;
  return MARKDOWN_PATTERNS.some((re) => re.test(text));
}

/**
 * Paste the clipboard's plain text as Markdown when it looks like Markdown, and say whether it did.
 * tiptap-markdown converts a paste only when the clipboard has no `text/html`, and VS Code, browsers
 * and ChatGPT all attach some. Rich text whose plain copy has no syntax is left to the HTML paste.
 */
export function pasteMarkdown(editor: Editor, event: ClipboardEvent): boolean {
  const isInCode = editor.state.selection.$from.parent.type.spec.code === true;
  if (isInCode) return false;

  const text = event.clipboardData?.getData("text/plain") ?? "";
  if (!looksLikeMarkdown(text)) return false;

  // tiptap-markdown overrides insertContent to parse a string as Markdown.
  return editor.chain().setMeta("paste", true).insertContent(text).run();
}
