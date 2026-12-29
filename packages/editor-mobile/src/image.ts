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
      const dom = document.createElement("div");
      const photo = document.createElement("img");
      dom.append(photo);
      for (const [name, value] of Object.entries(HTMLAttributes)) {
        if (value !== null && value !== undefined) photo.setAttribute(name, String(value));
      }
      if (isJustAdded(photo.src)) {
        revealCaretOnceDrawn(editor, photo);
        void storeAddedPhoto(photo.src);
      }
      photo.setAttribute("role", "button");
      photo.setAttribute("aria-label", photo.alt ? `Open photo, ${photo.alt}` : "Open photo");
      photo.addEventListener("error", () => {
        photo.hidden = true;
        dom.replaceChildren(photo, missingPhoto(photo));
      });

      return {
        dom,
        // A new element would be empty until its file loads, and the page would jump up and back.
        update: (next) => {
          const path: unknown = next.attrs["data-asset-path"];
          const wasStored = next.type === shown.type && isJustAdded(photo.src) && Boolean(path);
          if (!wasStored) return next.sameMarkup(shown);

          shown = next;
          photo.src = resolveAssetUrl(String(path));
          photo.dataset["assetPath"] = String(path);
          photo.hidden = false;
          dom.replaceChildren(photo);
          return true;
        },
      };
    };
  },
});

/** What stands in for a photo with nothing to draw, which WebKit marks with only a small "?". */
function missingPhoto(photo: HTMLImageElement): HTMLElement {
  const isStored = photo.dataset["assetPath"] !== undefined;
  const note = document.createElement("div");
  note.className = "missing-photo";
  note.textContent = isStored
    ? "This photo isn’t on this device."
    : "This photo couldn’t be loaded.";
  if (photo.alt) {
    note.setAttribute("role", "img");
    note.setAttribute("aria-label", `${photo.alt}. ${note.textContent}`);
  }

  return note;
}

/** A photo has no height until it's drawn, and then pushes the line being typed off the screen. */
export function revealCaretOnceDrawn(editor: Editor, photo: HTMLImageElement): void {
  photo.addEventListener("load", () => editor.commands.scrollIntoView(), { once: true });
}

/** The photo under a tap, or null for anything else and for a photo whose file hasn't loaded. */
export function photoAt(target: EventTarget | null): HTMLImageElement | null {
  const isPhoto = target instanceof HTMLImageElement && target.naturalWidth > 0;

  return isPhoto ? target : null;
}
