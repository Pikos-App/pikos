import { createPikosImageNode } from "@pikos/editor-schema";
import type { Editor } from "@tiptap/core";

import { isJustAdded, storeAddedPhoto } from "./addedPhotos";
import { resolveAssetUrl } from "./assetUrl";

/** The shared image node, drawn as a button so VoiceOver says a photo can be opened. A node view, so
 *  none of that reaches the stored document or what is copied out of it. */
export const TappableImage = createPikosImageNode(resolveAssetUrl).extend({
  addNodeView() {
    return ({ editor, HTMLAttributes, node }) => {
      let shown = node;
      const dom = document.createElement("img");
      for (const [name, value] of Object.entries(HTMLAttributes)) {
        if (value !== null && value !== undefined) dom.setAttribute(name, String(value));
      }
      if (isJustAdded(dom.src)) {
        revealCaretOnceDrawn(editor, dom);
        void storeAddedPhoto(dom.src);
      }
      dom.setAttribute("role", "button");
      dom.setAttribute("aria-label", dom.alt ? `Open photo, ${dom.alt}` : "Open photo");

      return {
        dom,
        // A new element would be empty until its file loads, and the page would jump up and back.
        update: (next) => {
          const path: unknown = next.attrs["data-asset-path"];
          const wasStored = next.type === shown.type && isJustAdded(dom.src) && Boolean(path);
          if (!wasStored) return next.sameMarkup(shown);

          shown = next;
          dom.src = resolveAssetUrl(String(path));
          dom.dataset["assetPath"] = String(path);
          return true;
        },
      };
    };
  },
});

/** A photo has no height until it's drawn, and then pushes the line being typed off the screen. */
export function revealCaretOnceDrawn(editor: Editor, photo: HTMLImageElement): void {
  photo.addEventListener("load", () => editor.commands.scrollIntoView(), { once: true });
}

/** The photo under a tap, or null for anything else and for a photo whose file hasn't loaded. */
export function photoAt(target: EventTarget | null): HTMLImageElement | null {
  const isPhoto = target instanceof HTMLImageElement && target.naturalWidth > 0;

  return isPhoto ? target : null;
}
