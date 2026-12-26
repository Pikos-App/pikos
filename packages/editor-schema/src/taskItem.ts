import { TaskItem as BaseTaskItem } from "@tiptap/extension-task-item";

/**
 * A task item whose text, read from Markdown, starts at its first word. tiptap-markdown removes
 * the checkbox but leaves the space after it, which an insert keeps as part of the text. Its
 * `parse` is replaced whole by this one, so this also marks the item and reads its checkbox.
 */
export const TaskItem = BaseTaskItem.extend({
  addStorage() {
    return {
      markdown: {
        parse: {
          updateDOM(element: HTMLElement) {
            for (const item of Array.from(element.querySelectorAll(".task-list-item"))) {
              item.setAttribute("data-type", "taskItem");

              const checkbox = item.querySelector("input");
              if (!checkbox) continue;

              item.setAttribute("data-checked", String(checkbox.checked));

              const text = checkbox.nextSibling;
              if (text?.nodeType === Node.TEXT_NODE) {
                text.textContent = (text.textContent ?? "").trimStart();
              }

              checkbox.remove();
            }
          },
        },
      },
    };
  },
});
