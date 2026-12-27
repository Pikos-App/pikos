import { storageErrorUserMessage, toStorageError } from "@pikos/core";
import { createPikosImageNode } from "@pikos/editor-schema";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import { cn } from "@/lib/utils";
import { FLOATING_CLASS } from "@/shared/components/floatingPanel";
import { postNotice } from "@/shared/events/noticeBus";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

const log = createLogger("PikosImage");

function imageSaveFailed(e: unknown): string {
  return storageErrorUserMessage(toStorageError(e), "saving the image");
}

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"];

function isImageFile(filename: string): boolean {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXTENSIONS.includes(ext);
}

async function uploadFromPath(path: string): Promise<string> {
  return getPlatform().saveAsset(path);
}

async function uploadFromBytes(data: Uint8Array, ext: string): Promise<string> {
  return getPlatform().saveAssetBytes(data, ext);
}

function assetUrl(storedPath: string): string {
  return getPlatform().assetUrl(storedPath);
}

async function handleFiles(files: File[], view: EditorView, pos?: number): Promise<boolean> {
  const imageFiles = files.filter((f) => f.type.startsWith("image/") || isImageFile(f.name));
  if (imageFiles.length === 0) return false;

  for (const file of imageFiles) {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "png";
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    try {
      const savedPath = await uploadFromBytes(bytes, ext);

      const { schema } = view.state;
      const node = schema.nodes["image"]?.create({
        alt: file.name.replace(/\.[^.]+$/, ""),
        "data-asset-path": savedPath,
        src: savedPath,
      });

      if (node) {
        const insertPos = pos ?? view.state.selection.anchor;
        const tr = view.state.tr.insert(insertPos, node);
        view.dispatch(tr);
      }
    } catch (e) {
      log.error("Failed to save asset", e);
      postNotice(imageSaveFailed(e));
    }
  }

  return true;
}

/** Lucide's maximize-2, built by hand because a node view is drawn outside React. */
function openIcon(): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(namespace, "svg");
  const attributes = {
    "aria-hidden": "true",
    fill: "none",
    height: "14",
    stroke: "currentColor",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "stroke-width": "2",
    viewBox: "0 0 24 24",
    width: "14",
  };
  for (const [name, value] of Object.entries(attributes)) icon.setAttribute(name, value);

  const arrows = document.createElementNS(namespace, "path");
  arrows.setAttribute("d", "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7");
  icon.append(arrows);

  return icon;
}

/** An image smaller than this would be mostly covered by its Open button, so it opens without one. */
const MIN_SIZE_FOR_BUTTON_PX = 96;

/** The image with its Open button in the corner, which shows only once there is a photo to open. */
function photoFrame(img: HTMLImageElement) {
  const frame = document.createElement("div");
  frame.classList.add("pikos-image-frame");

  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.hidden = true;
  openButton.className = cn("pikos-image-open focus-ring", FLOATING_CLASS);
  openButton.title = "Open photo";
  openButton.setAttribute("aria-label", img.alt ? `Open photo, ${img.alt}` : "Open photo");
  openButton.append(openIcon());

  img.addEventListener("load", () => {
    openButton.hidden = Math.min(img.naturalWidth, img.naturalHeight) < MIN_SIZE_FOR_BUTTON_PX;
  });
  img.addEventListener("error", () => (openButton.hidden = true));
  frame.append(img, openButton);

  return { frame, openButton };
}

const pikosImagePluginKey = new PluginKey("pikosImage");

/**
 * The desktop image node: the shared schema plus the Tauri half, a node view rendering through the
 * asset protocol and a drop handler copying files into the workspace. Attributes live in the shared
 * package because they are what `getJSON()` serialises and a second client must agree on them
 * byte-for-byte; node views and drop handling can differ per platform.
 */
export const PikosImage = createPikosImageNode(assetUrl).extend({
  addNodeView() {
    return ({ node }: { node: { attrs: Record<string, unknown> } }) => {
      const dom = document.createElement("div");
      dom.classList.add("pikos-image-wrapper");

      const img = document.createElement("img");

      let src = (node.attrs["src"] as string) ?? "";
      const path = node.attrs["data-asset-path"] as string | null;
      if (path) {
        src = assetUrl(path);
      } else if (src && !src.startsWith("http") && !src.startsWith("blob:")) {
        src = assetUrl(src);
      }

      img.src = src;
      img.alt = (node.attrs["alt"] as string) ?? "";
      if (node.attrs["title"]) {
        img.title = node.attrs["title"] as string;
      }

      const { frame, openButton } = photoFrame(img);
      dom.appendChild(frame);

      return {
        deselectNode() {
          dom.classList.remove("pikos-image-selected");
        },
        dom,
        selectNode() {
          dom.classList.add("pikos-image-selected");
        },
        stopEvent: (event: Event) => {
          const isOnOpenButton = event.target instanceof Node && openButton.contains(event.target);

          return isOnOpenButton || event.type === "dblclick" || event.type === "selectstart";
        },
      };
    };
  },

  addProseMirrorPlugins() {
    const parentPlugins = this.parent?.() ?? [];

    return [
      ...parentPlugins,
      new Plugin({
        key: pikosImagePluginKey,
        props: {
          handleDrop(view, event) {
            const files = event.dataTransfer?.files;
            if (!files || files.length === 0) return false;

            const imageFiles = Array.from(files).filter(
              (f) => f.type.startsWith("image/") || isImageFile(f.name)
            );
            if (imageFiles.length === 0) return false;

            event.preventDefault();
            const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            void handleFiles(imageFiles, view, pos);
            return true;
          },

          handlePaste(view, event) {
            const items = event.clipboardData?.items;
            if (!items) return false;

            const imageItems: File[] = [];
            for (const item of Array.from(items)) {
              if (item.type.startsWith("image/")) {
                const file = item.getAsFile();
                if (file) imageItems.push(file);
              }
            }

            if (imageItems.length === 0) return false;

            event.preventDefault();
            void handleFiles(imageItems, view);
            return true;
          },
        },
      }),
    ];
  },
});

export async function insertImageFromDialog(view: EditorView): Promise<void> {
  const filePath = await getPlatform().pickFile({
    extensions: [...IMAGE_EXTENSIONS],
    filterName: "Images",
    title: "Select an image",
  });
  if (!filePath) return;

  try {
    const savedPath = await uploadFromPath(filePath);
    const filename = filePath.split("/").pop() ?? "image";

    const { schema } = view.state;
    const node = schema.nodes["image"]?.create({
      alt: filename.replace(/\.[^.]+$/, ""),
      "data-asset-path": savedPath,
      src: savedPath,
    });

    if (node) {
      const { anchor } = view.state.selection;
      const tr = view.state.tr.insert(anchor, node);
      view.dispatch(tr);
    }
  } catch (e) {
    log.error("Failed to upload from dialog", e);
    postNotice(imageSaveFailed(e));
  }
}
