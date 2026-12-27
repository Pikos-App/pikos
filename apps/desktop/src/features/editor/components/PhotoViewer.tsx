import { EASE_OUT, MOTION } from "@pikos/ui";
import { NodeSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  type CSSProperties,
  type MouseEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useReturnFocus } from "@/components/ui/return-focus";
import { cn } from "@/lib/utils";
import { ICON_BUTTON_CLASS } from "@/shared/components/TooltipIconButton";
import { useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";
import { prefersReducedMotion } from "@/shared/reducedMotion";

/** WebKit's trackpad pinch, which TypeScript's DOM types leave out. `scale` counts from the pinch's start. */
interface GestureEvent extends UIEvent {
  clientX: number;
  clientY: number;
  scale: number;
}

const MAX_ZOOM = 8;
const DOUBLE_CLICK_ZOOM = 2.5;

function photoIn(target: EventTarget | null): HTMLImageElement | null {
  const frame = target instanceof Element ? target.closest(".pikos-image-frame") : null;

  return frame?.querySelector("img") ?? null;
}

/** The photo the selection is on, or null for text and for one whose file didn't load. */
function selectedPhoto(editor: Editor): HTMLImageElement | null {
  const { selection } = editor.state;
  const isOnImage = selection instanceof NodeSelection && selection.node.type.name === "image";
  if (!isOnImage) return null;

  const node = editor.view.nodeDOM(selection.from);
  const photo = node instanceof Element ? node.querySelector("img") : null;

  return photo && isLoaded(photo) ? photo : null;
}

function isLoaded(photo: HTMLImageElement): boolean {
  return photo.complete && photo.naturalWidth > 0;
}

/** Opens a photo in the page over the whole window: its Open button, a double-click, or Space with it
 *  selected. One click still selects the photo, which is how it's deleted, copied and dragged. */
export function PhotoViewer({ editor }: { editor: Editor }) {
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (editor.isDestroyed) return;
    const { dom } = editor.view;

    function openFromButton(event: Event) {
      const isOnButton =
        event.target instanceof Element && event.target.closest(".pikos-image-open") !== null;
      if (isOnButton) setPhoto(photoIn(event.target));
    }

    function openFromPhoto(event: Event) {
      const pressed = photoIn(event.target);
      if (pressed && isLoaded(pressed)) setPhoto(pressed);
    }

    dom.addEventListener("click", openFromButton);
    dom.addEventListener("dblclick", openFromPhoto);

    return () => {
      dom.removeEventListener("click", openFromButton);
      dom.removeEventListener("dblclick", openFromPhoto);
    };
  }, [editor]);

  useKeyboardShortcut("Space", () => setPhoto(selectedPhoto(editor)), {
    allowInInputs: true,
    group: "Editor",
    label: "Open the selected photo",
    preventDefault: true,
    scope: "editor",
    when: () => !editor.isDestroyed && selectedPhoto(editor) !== null,
  });

  if (!photo) return null;
  return (
    <DialogPrimitive.Root open>
      <DialogPrimitive.Portal>
        <OpenPhoto onClosed={() => setPhoto(null)} source={photo} />
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Rendered inside the portal, which draws its children a commit late, so its effects find the photo. */
function OpenPhoto({ onClosed, source }: { onClosed: () => void; source: HTMLImageElement }) {
  const ground = useRef<HTMLDivElement | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const zoom = useRef(1);
  const isClosing = useRef(false);
  const returnFocus = useReturnFocus({});

  /** Sizes the photo around the point under the pointer, which stays where it is. */
  function zoomTo(wanted: number, x: number, y: number) {
    const photo = image.current;
    const view = scroller.current;
    if (!photo || !view) return;

    const next = Math.min(MAX_ZOOM, Math.max(1, wanted));
    const before = photo.getBoundingClientRect();
    photo.style.setProperty("--photo-zoom", String(next));
    zoom.current = next;

    const after = photo.getBoundingClientRect();
    view.scrollLeft += after.left + ((x - before.left) / before.width) * after.width - x;
    view.scrollTop += after.top + ((y - before.top) / before.height) * after.height - y;
  }

  // Before paint, so the photo is never drawn at its full size before it grows from the page.
  useLayoutEffect(() => {
    if (!image.current || !ground.current) return;

    move(image.current, ground.current, source, "open");
    leavePlace(source);

    return () => returnToPlace(source);
  }, [source]);

  useEffect(() => {
    const view = scroller.current;
    if (!view) return;
    let startedAt = 1;

    function pinchStarted(event: Event) {
      event.preventDefault();
      startedAt = zoom.current;
    }

    function pinched(event: Event) {
      event.preventDefault();
      const { clientX, clientY, scale } = event as GestureEvent;
      zoomTo(startedAt * scale, clientX, clientY);
    }

    view.addEventListener("gesturestart", pinchStarted);
    view.addEventListener("gesturechange", pinched);

    return () => {
      view.removeEventListener("gesturestart", pinchStarted);
      view.removeEventListener("gesturechange", pinched);
    };
  }, []);

  function toggleZoom(event: MouseEvent) {
    const isFitted = zoom.current === 1;
    zoomTo(isFitted ? DOUBLE_CLICK_ZOOM : 1, event.clientX, event.clientY);
  }

  function close() {
    if (isClosing.current || !image.current || !ground.current) return;

    isClosing.current = true;
    move(image.current, ground.current, source, "close").addEventListener("finish", onClosed);
  }

  return (
    <DialogPrimitive.Content
      aria-describedby={undefined}
      // eslint-disable-next-line pikos/no-bare-outline-none -- Radix focuses the viewer itself only until its Close button takes focus
      className="fixed inset-0 z-50 outline-none"
      data-slot="dialog-content"
      onEscapeKeyDown={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        if (event.key !== " ") return;

        event.preventDefault();
        if (!event.repeat) close();
      }}
      {...returnFocus}
    >
      <DialogPrimitive.Title className="sr-only">{source.alt || "Photo"}</DialogPrimitive.Title>
      <div className="absolute inset-0 bg-surface-content" ref={ground} />
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a click beside the photo closes it; Escape, Space and the Close button do the same */}
      <div
        className="absolute inset-0 flex overflow-auto p-(--photo-inset) [--photo-inset:48px]"
        onClick={(event) => {
          const isBesideThePhoto = event.target === event.currentTarget;
          if (isBesideThePhoto) close();
        }}
        ref={scroller}
      >
        <img
          alt={source.alt}
          className="m-auto h-auto max-w-none shrink-0 rounded-md"
          draggable={false}
          onDoubleClick={toggleZoom}
          ref={image}
          src={source.src}
          style={fittedSize(source)}
        />
      </div>
      <button
        aria-label="Close"
        className={cn(ICON_BUTTON_CLASS, "absolute top-[12px] right-[12px] bg-surface-content")}
        onClick={close}
        type="button"
      >
        <X aria-hidden="true" size={16} />
      </button>
    </DialogPrimitive.Content>
  );
}

/** Whole in the window and never larger than its own pixels, times the zoom. A drawing has no pixels, and
 *  WebKit gives an SVG's natural size as the size it's shown at, so it fills the window. Set from the photo in the
 *  page, so it holds before this copy has loaded. */
function fittedSize({ naturalHeight, naturalWidth, src }: HTMLImageElement): CSSProperties {
  const isDrawing = src.toLowerCase().endsWith(".svg");
  const ownWidth = isDrawing ? "100%" : `${naturalWidth}px`;
  const ratio = naturalWidth / naturalHeight;
  const widthAtFullHeight = `(100vh - 2 * var(--photo-inset)) * ${ratio}`;

  return {
    aspectRatio: String(ratio),
    width: `calc(var(--photo-zoom, 1) * min(${ownWidth}, 100%, ${widthAtFullHeight}))`,
  };
}

function leavePlace(source: HTMLImageElement) {
  source.style.visibility = "hidden";
}

function returnToPlace(source: HTMLImageElement) {
  source.style.visibility = "";
}

/** Grows the photo out of its place in the page, or takes it back there. With Reduce Motion, or once
 *  a newer body has replaced the photo it came from, it only fades. */
function move(
  photo: HTMLImageElement,
  ground: HTMLElement,
  source: HTMLImageElement,
  direction: "close" | "open"
): Animation {
  const canTravel = !prefersReducedMotion() && source.isConnected;
  const timing: KeyframeAnimationOptions = {
    direction: direction === "open" ? "normal" : "reverse",
    duration: canTravel ? MOTION.slow : MOTION.quick,
    easing: EASE_OUT,
    fill: "both",
  };
  const fade = [{ opacity: 0 }, { opacity: 1 }];

  ground.animate(fade, timing);
  return photo.animate(canTravel ? growFrom(source, photo) : fade, timing);
}

function growFrom(source: HTMLImageElement, photo: HTMLImageElement): Keyframe[] {
  const from = source.getBoundingClientRect();
  const to = photo.getBoundingClientRect();
  const x = from.left - to.left;
  const y = from.top - to.top;
  const scale = from.width / to.width;

  return [
    { transform: `translate(${x}px, ${y}px) scale(${scale})`, transformOrigin: "0 0" },
    { transform: "none", transformOrigin: "0 0" },
  ];
}
