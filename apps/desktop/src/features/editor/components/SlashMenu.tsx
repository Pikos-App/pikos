import "tippy.js/dist/tippy.css";

import { type Editor, Extension } from "@tiptap/core";
import { ReactRenderer } from "@tiptap/react";
import Suggestion from "@tiptap/suggestion";
import type {
  SuggestionKeyDownProps,
  SuggestionOptions,
  SuggestionProps,
} from "@tiptap/suggestion";
import {
  Code,
  Heading1,
  Heading2,
  Heading3,
  Image,
  List,
  ListOrdered,
  ListTodo,
  type LucideIcon,
  Minus,
  Quote,
  Table,
} from "lucide-react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import tippy from "tippy.js";
import type { Instance as TippyInstance } from "tippy.js";

import { cn } from "@/lib/utils";
import {
  MENU_EMPTY_CLASS,
  MENU_ITEM_CLASS,
  MENU_ITEM_DETAIL_CLASS,
  MENU_ITEM_TWO_LINE_CLASS,
  MENU_PANEL_CLASS,
  MENU_SCROLL_CLASS,
} from "@/shared/components/floatingPanel";
import { Keyboard } from "@/shared/keyboard/registry";
import { markHiddenContent } from "@/shared/utils/markHiddenContent";

import { insertImageFromDialog } from "../extensions/PikosImage";

interface SlashCommand {
  title: string;
  description: string;
  aliases?: string[];
  icon: LucideIcon;
  command: (editor: Editor) => void;
}

/**
 * A table typed into an empty list item takes that item's place, lifted out to the page body.
 * Inserted in place, it would nest under a blank bullet, since a list item must open with a
 * paragraph.
 */
function insertTableOnBody(editor: Editor) {
  editor.commands.focus();
  let isInEmptyListItem = editor.state.selection.$from.parent.content.size === 0;

  while (isInEmptyListItem) {
    isInEmptyListItem =
      editor.commands.liftListItem("listItem") || editor.commands.liftListItem("taskItem");
  }

  editor.commands.insertTable({ cols: 3, rows: 3, withHeaderRow: true });
}

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    aliases: ["h1", "heading1"],
    command: (editor) => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    description: "Large section heading",
    icon: Heading1,
    title: "Heading 1",
  },
  {
    aliases: ["h2", "heading2"],
    command: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    description: "Medium section heading",
    icon: Heading2,
    title: "Heading 2",
  },
  {
    aliases: ["h3", "heading3"],
    command: (editor) => editor.chain().focus().toggleHeading({ level: 3 }).run(),
    description: "Small section heading",
    icon: Heading3,
    title: "Heading 3",
  },
  {
    aliases: ["ul", "unordered", "list"],
    command: (editor) => editor.chain().focus().toggleBulletList().run(),
    description: "Unordered list of items",
    icon: List,
    title: "Bullet list",
  },
  {
    aliases: ["ol", "numbered", "list"],
    command: (editor) => editor.chain().focus().toggleOrderedList().run(),
    description: "Numbered list of items",
    icon: ListOrdered,
    title: "Numbered list",
  },
  {
    aliases: ["todo", "check", "checkbox"],
    command: (editor) => editor.chain().focus().toggleTaskList().run(),
    description: "Interactive checkboxes",
    icon: ListTodo,
    title: "Task list",
  },
  {
    aliases: ["code", "pre", "codeblock"],
    command: (editor) => editor.chain().focus().toggleCodeBlock().run(),
    description: "Monospaced code block",
    icon: Code,
    title: "Code block",
  },
  {
    aliases: ["quote", "bq"],
    command: (editor) => editor.chain().focus().toggleBlockquote().run(),
    description: "Indented quote block",
    icon: Quote,
    title: "Quote",
  },
  {
    aliases: ["hr", "divider", "separator"],
    command: (editor) => editor.chain().focus().setHorizontalRule().run(),
    description: "Divider between sections",
    icon: Minus,
    title: "Horizontal rule",
  },
  {
    aliases: ["grid", "spreadsheet"],
    command: insertTableOnBody,
    description: "Insert a data table",
    icon: Table,
    title: "Table",
  },
  {
    aliases: ["img", "picture", "photo", "upload"],
    command: (editor) => void insertImageFromDialog(editor.view),
    description: "Upload an image from your files",
    icon: Image,
    title: "Image",
  },
];

function filterCommands(query: string): SlashCommand[] {
  const q = query.toLowerCase().trim();
  if (!q) return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter(
    (cmd) =>
      cmd.title.toLowerCase().includes(q) ||
      cmd.description.toLowerCase().includes(q) ||
      cmd.aliases?.some((alias) => alias.includes(q))
  );
}

interface SlashMenuListProps {
  items: SlashCommand[];
  command: (item: SlashCommand) => void;
}

interface SlashMenuListRef {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

const SlashMenuList = forwardRef<SlashMenuListRef, SlashMenuListProps>(
  ({ command, items }, ref) => {
    const [selectedIndex, setSelectedIndex] = useState(0);
    const ignoreMouseUntilMove = useRef(true);
    const containerRef = useRef<HTMLDivElement>(null);

    const [prevItems, setPrevItems] = useState(items);
    if (items !== prevItems) {
      setPrevItems(items);
      setSelectedIndex(0);
    }

    useEffect(() => {
      ignoreMouseUntilMove.current = true;
    }, [items]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const selected = container.querySelector<HTMLElement>("[data-selected='true']");
      selected?.scrollIntoView({ block: "nearest" });
    }, [selectedIndex]);

    useImperativeHandle(ref, () => ({
      onKeyDown: ({ event }: SuggestionKeyDownProps) => {
        if (event.key === "ArrowUp") {
          ignoreMouseUntilMove.current = true;
          setSelectedIndex((i) => (i - 1 + items.length) % items.length);
          return true;
        }
        if (event.key === "ArrowDown") {
          ignoreMouseUntilMove.current = true;
          setSelectedIndex((i) => (i + 1) % items.length);
          return true;
        }
        if (event.key === "Enter") {
          const item = items[selectedIndex];
          if (item) {
            command(item);
            return true;
          }
        }
        return false;
      },
    }));

    if (items.length === 0) {
      return (
        <div className={cn("slash-menu-empty", MENU_PANEL_CLASS)} role="status">
          <p className={MENU_EMPTY_CLASS}>No blocks found</p>
        </div>
      );
    }

    return (
      // eslint-disable-next-line jsx-a11y/interactive-supports-focus -- listbox keyboard nav is handled by Tiptap suggestion (ArrowUp/Down/Enter intercepted from the editor); tabindex/focus on the container is the post-launch listbox refactor
      <div
        aria-label="Slash commands"
        className={cn("slash-menu", MENU_PANEL_CLASS)}
        onMouseMove={() => {
          ignoreMouseUntilMove.current = false;
        }}
        ref={containerRef}
        role="listbox"
      >
        <div className={cn("slash-menu-items", MENU_SCROLL_CLASS)} ref={markHiddenContent}>
          {items.map((item, index) => (
            <button
              aria-selected={index === selectedIndex}
              className={cn(MENU_ITEM_CLASS, MENU_ITEM_TWO_LINE_CLASS, "hover:bg-accent")}
              data-selected={index === selectedIndex}
              key={item.title}
              onMouseDown={(e) => {
                e.preventDefault(); // keep focus in the editor
                command(item);
              }}
              onMouseEnter={() => {
                if (!ignoreMouseUntilMove.current) {
                  setSelectedIndex(index);
                }
              }}
              role="option"
              tabIndex={-1}
            >
              <item.icon aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.title}</span>
                <span className={MENU_ITEM_DETAIL_CLASS}>{item.description}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }
);
SlashMenuList.displayName = "SlashMenuList";

type SlashSuggestionOptions = Omit<SuggestionOptions<SlashCommand>, "editor">;

function buildSuggestionConfig(): SlashSuggestionOptions {
  return {
    allow: ({ editor }) => {
      return editor.isFocused;
    },
    allowSpaces: false,
    char: "/",

    command: ({
      editor,
      props,
      range,
    }: {
      editor: Editor;
      range: { from: number; to: number };
      props: { item: SlashCommand };
    }) => {
      editor.chain().focus().deleteRange(range).run();
      props.item.command(editor);
    },

    items: ({ query }: { query: string }) => filterCommands(query),

    render: () => {
      let renderer: ReactRenderer<SlashMenuListRef> | null = null;
      let popup: TippyInstance[] | null = null;

      return {
        onExit() {
          popup?.[0]?.destroy();
          popup = null;
          renderer?.destroy();
          renderer = null;
        },

        onKeyDown(props: SuggestionKeyDownProps) {
          if (props.event.key === "Escape") {
            popup?.[0]?.hide();
            Keyboard.markUsed(props.event);
            return true;
          }
          return renderer?.ref?.onKeyDown(props) ?? false;
        },

        onStart(props: SuggestionProps<SlashCommand>) {
          renderer = new ReactRenderer(SlashMenuList, {
            editor: props.editor,
            props: {
              command: (item: SlashCommand) => {
                props.command({ id: item.title, item, label: item.title });
              },
              items: props.items,
            },
          });

          if (!props.clientRect) return;

          popup = tippy("body", {
            appendTo: () => document.body,
            arrow: false,
            content: renderer.element,
            duration: 0,
            getReferenceClientRect: props.clientRect as () => DOMRect,
            interactive: true,
            placement: "bottom-start",
            showOnCreate: true,
            theme: "slash-menu",
            trigger: "manual",
          });
        },

        onUpdate(props: SuggestionProps<SlashCommand>) {
          renderer?.updateProps({
            command: (item: SlashCommand) => {
              props.command({ id: item.title, item, label: item.title });
            },
            items: props.items,
          });

          if (!props.clientRect) return;

          popup?.[0]?.setProps({
            getReferenceClientRect: props.clientRect as () => DOMRect,
          });
        },
      };
    },

    startOfLine: false,
  };
}

export const SlashMenuExtension = Extension.create({
  addOptions() {
    return {
      suggestion: buildSuggestionConfig(),
    };
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        ...this.options.suggestion,
      }),
    ];
  },

  name: "slashMenu",
});
