import type { QuickAddHighlightKind, QuickAddHighlightToken } from "@pikos/core";

import { cn } from "@/lib/utils";

/** A pill's padding is cancelled by an equal negative margin, so it widens the fill without moving a letter. */
const PILL_CLASS = "-mx-0.5 rounded-[4px] px-0.5";

const KIND_CLASS: Record<QuickAddHighlightKind, string> = {
  folder: cn(PILL_CLASS, "bg-surface-chip"),
  note: "text-subtle",
  priority: cn(PILL_CLASS, "bg-due-soon/15 text-due-soon"),
  tag: cn(PILL_CLASS, "bg-surface-chip text-muted-foreground"),
  when: cn(PILL_CLASS, "bg-interactive-primary/15 text-action"),
};

interface QuickAddSentenceProps {
  /** The colour of the folder the text names, which its pill takes; grey when it names none. */
  folderColor: string | null;
  tokens: QuickAddHighlightToken[];
  value: string;
}

/** A quick-add line with the words the parser read drawn as pills. */
export function QuickAddSentence({ folderColor, tokens, value }: QuickAddSentenceProps) {
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (const token of tokens) {
    if (token.start > cursor) nodes.push(value.slice(cursor, token.start));

    const isColouredFolder = token.kind === "folder" && folderColor !== null;
    nodes.push(
      <span
        className={KIND_CLASS[token.kind]}
        data-token={token.kind}
        key={token.start}
        style={
          isColouredFolder
            ? { backgroundColor: `color-mix(in srgb, ${folderColor} 22%, transparent)` }
            : undefined
        }
      >
        {value.slice(token.start, token.end)}
      </span>
    );
    cursor = token.end;
  }

  if (cursor < value.length) nodes.push(value.slice(cursor));

  return <span>{nodes}</span>;
}
