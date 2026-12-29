import type { Editor } from "@tiptap/core";

import { send } from "./bridge";

/** Photos the host is storing, by the address WebKit gave them. */
const beingStored = new Set<string>();

/** Whether a photo is one WebKit has just put in the page, by paste, drop or the keyboard. Its
 *  address stops working when the page closes, and never works on another device. */
export function isJustAdded(url: string): boolean {
  return url.startsWith("blob:");
}

/** Whether a paste holds a photo, which only its HTML carries. */
export function bringsPhoto(event: ClipboardEvent): boolean {
  const html = event.clipboardData?.getData("text/html") ?? "";
  const { images } = new DOMParser().parseFromString(html, "text/html");

  return Array.from(images).some((image) => isJustAdded(image.src));
}

/** Hand the host a photo that was just added, once however often it's redrawn meanwhile. */
export async function storeAddedPhoto(url: string): Promise<void> {
  if (beingStored.has(url)) return;
  beingStored.add(url);

  try {
    const photo = await fetch(url);
    send("photoAdded", { data: toBase64(await photo.arrayBuffer()), url });
  } catch (error) {
    // The address of a photo added in an earlier session has nothing behind it any more.
    beingStored.delete(url);
    // eslint-disable-next-line no-console
    console.error("[pikos-bridge] could not read an added photo", error);
  }
}

/** Point every copy of a photo at the file the host stored, or take them out when it couldn't. */
export function showStoredPhoto(editor: Editor, url: string, assetPath: string): void {
  beingStored.delete(url);

  const isStored = assetPath !== "";
  const { from, to } = editor.state.selection;
  let selectedPhotoEnd: number | null = null;
  const tr = editor.state.tr.setMeta("addToHistory", false);
  editor.state.doc.descendants((node, position) => {
    const isThisPhoto = node.type.name === "image" && node.attrs["src"] === url;
    if (!isThisPhoto) return;

    const place = tr.mapping.map(position);
    if (isStored) {
      const attrs = { ...node.attrs, "data-asset-path": assetPath, src: assetPath };
      tr.setNodeMarkup(place, undefined, attrs);
      const isSelected = from === position && to === position + node.nodeSize;
      if (isSelected) selectedPhotoEnd = to;
    } else {
      tr.delete(place, place + node.nodeSize);
    }
  });

  if (tr.docChanged) editor.view.dispatch(tr);
  if (selectedPhotoEnd !== null) goToBlankLineAt(editor, selectedPhotoEnd);
}

/** Put the caret in a blank line at `position`, making one if need be. A photo that was just put in
 *  is left selected otherwise, and the next letter typed replaces it. */
export function goToBlankLineAt(editor: Editor, position: number): void {
  const { doc, schema, tr } = editor.state;
  const next = doc.resolve(position).nodeAfter;
  const isBlankLine = next?.type.name === "paragraph" && next.content.size === 0;
  if (!isBlankLine) editor.view.dispatch(tr.insert(position, schema.node("paragraph")));

  editor.commands.setTextSelection(position + 1);
}

function toBase64(buffer: ArrayBuffer): string {
  // Passing a whole photo to one fromCharCode call overflows the stack.
  const CHUNK = 0x8000;
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK));
  }

  return btoa(binary);
}
