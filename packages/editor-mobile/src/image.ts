import { createPikosImageNode } from "@pikos/editor-schema";

import { resolveAssetUrl } from "./assetUrl";

/** The shared image node, drawn as a button so VoiceOver says a photo can be opened. A node view, so
 *  none of that reaches the stored document or what is copied out of it. */
export const TappableImage = createPikosImageNode(resolveAssetUrl).extend({
  addNodeView() {
    return ({ HTMLAttributes }) => {
      const dom = document.createElement("img");
      for (const [name, value] of Object.entries(HTMLAttributes)) {
        if (value !== null && value !== undefined) dom.setAttribute(name, String(value));
      }
      dom.setAttribute("role", "button");
      dom.setAttribute("aria-label", dom.alt ? `Open photo, ${dom.alt}` : "Open photo");

      return { dom };
    };
  },
});

/** The photo under a tap, or null for anything else and for a photo whose file hasn't loaded. */
export function photoAt(target: EventTarget | null): HTMLImageElement | null {
  const isPhoto = target instanceof HTMLImageElement && target.naturalWidth > 0;

  return isPhoto ? target : null;
}
