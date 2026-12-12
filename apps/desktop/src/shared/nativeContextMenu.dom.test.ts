import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { keepNativeContextMenuToText } from "./nativeContextMenu";

function rightClickIsBlocked(html: string): boolean {
  document.body.innerHTML = html;
  const target = document.querySelector("[data-target]") ?? document.body.firstElementChild;
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  target?.dispatchEvent(event);

  return event.defaultPrevented;
}

let stop: () => void;

beforeEach(() => {
  stop = keepNativeContextMenuToText();
});

afterEach(() => {
  stop();
  document.body.innerHTML = "";
});

describe("keepNativeContextMenuToText", () => {
  // qa: WIN-14:2
  it("keeps the system menu on every field text is typed in", () => {
    const textEntries = [
      "<input />",
      "<input type='text' />",
      "<input type='search' />",
      "<input type='url' />",
      "<input type='password' />",
      "<textarea></textarea>",
      "<div class='editor-content'><p><span data-target>word</span></p></div>",
      "<div contenteditable='true'><span data-target>word</span></div>",
    ];

    expect(textEntries.filter(rightClickIsBlocked)).toEqual([]);
  });

  // qa: WIN-14:2
  it("blocks the system menu where no text is typed", () => {
    const elsewhere = [
      "<div>empty space</div>",
      "<input type='checkbox' />",
      "<button>Add</button>",
      "<div contenteditable='false'><span data-target>chip</span></div>",
    ];

    expect(elsewhere.filter((html) => !rightClickIsBlocked(html))).toEqual([]);
  });
});
