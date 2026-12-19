import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import {
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Columns3,
  Rows3,
  Trash2,
} from "lucide-react";
import { useEffect, useRef } from "react";

import { cn } from "@/lib/utils";
import { FLOATING_CLASS } from "@/shared/components/floatingPanel";
import { TooltipIconButton } from "@/shared/components/TooltipIconButton";

interface TableToolbarProps {
  editor: Editor;
}

function findTableElement(editor: Editor): HTMLTableElement | null {
  const pos = editor.state.selection.$from;
  for (let d = pos.depth; d > 0; d--) {
    const node = pos.node(d);
    if (node.type.name === "table") {
      const domNode = editor.view.nodeDOM(pos.before(d));
      if (domNode instanceof HTMLTableElement) return domNode;
      if (domNode instanceof HTMLElement) {
        const table = domNode.querySelector("table");
        if (table) return table;
      }
      return null;
    }
  }
  return null;
}

export function TableToolbar({ editor }: TableToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement>(null);

  const { isInHeaderRow, isInTable } = useEditorState({
    editor,
    selector: (ctx) => ({
      isInHeaderRow: ctx.editor.isActive("tableHeader"),
      isInTable: ctx.editor.isActive("table"),
    }),
  });

  useEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !isInTable) return;

    function reposition() {
      const table = findTableElement(editor);
      if (!table || !toolbar) {
        toolbar?.style.setProperty("display", "none");
        return;
      }

      const tableRect = table.getBoundingClientRect();
      const toolbarWidth = toolbar.offsetWidth;
      const toolbarHeight = toolbar.offsetHeight;
      const gap = 6;

      let left = tableRect.left + tableRect.width / 2 - toolbarWidth / 2;
      left = Math.max(8, Math.min(left, window.innerWidth - toolbarWidth - 8));
      const top = tableRect.top - toolbarHeight - gap;

      toolbar.style.display = "";
      toolbar.style.left = `${left}px`;
      toolbar.style.top = `${top}px`;
    }

    reposition();

    const scrollContainer = editor.view.dom.closest(".overflow-y-auto");
    scrollContainer?.addEventListener("scroll", reposition, { passive: true });
    return () => scrollContainer?.removeEventListener("scroll", reposition);
  }, [isInTable, editor]);

  if (!isInTable) return null;

  const buttons: ({
    command: () => void;
    destructive?: boolean;
    disabled?: boolean;
    icon: React.ReactNode;
    title: string;
  } | null)[] = [
    {
      command: () => editor.chain().focus().addColumnBefore().run(),
      icon: <BetweenVerticalStart size={16} />,
      title: "Add column before",
    },
    {
      command: () => editor.chain().focus().addColumnAfter().run(),
      icon: <BetweenVerticalEnd size={16} />,
      title: "Add column after",
    },
    {
      command: () => editor.chain().focus().deleteColumn().run(),
      icon: <Columns3 size={16} />,
      title: "Delete column",
    },
    null,
    {
      command: () => editor.chain().focus().addRowBefore().run(),
      disabled: isInHeaderRow,
      icon: <BetweenHorizontalStart size={16} />,
      title: "Add row above",
    },
    {
      command: () => editor.chain().focus().addRowAfter().run(),
      icon: <BetweenHorizontalEnd size={16} />,
      title: "Add row below",
    },
    {
      command: () => editor.chain().focus().deleteRow().run(),
      disabled: isInHeaderRow,
      icon: <Rows3 size={16} />,
      title: "Delete row",
    },
    null,
    {
      command: () => editor.chain().focus().deleteTable().run(),
      destructive: true,
      icon: <Trash2 size={16} />,
      title: "Delete table",
    },
  ];

  return (
    <div
      className={cn("bubble-toolbar table-toolbar", FLOATING_CLASS)}
      ref={toolbarRef}
      style={{ position: "fixed", zIndex: 50 }}
    >
      {buttons.map((btn, i) =>
        btn === null ? (
          <div className="bubble-toolbar-divider" key={i} />
        ) : (
          <TooltipIconButton
            className={cn(btn.destructive && "text-destructive hover:text-destructive")}
            disabled={btn.disabled}
            icon={btn.icon}
            key={i}
            label={btn.title}
            onMouseDown={(e) => {
              e.preventDefault();
              if (!btn.disabled) btn.command();
            }}
            side="top"
          />
        )
      )}
    </div>
  );
}
