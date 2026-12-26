import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";

// Without vitest globals Testing Library can't unmount after each test itself, and a tree left
// mounted keeps its providers subscribed: a view-cache refresh landing after the file's window is
// gone then throws "window is not defined" and fails the run (src/test/cleanup.test.tsx).
afterEach(() => {
  cleanup();
});

// jsdom has no ResizeObserver, and Radix measures its floating layers on mount.
globalThis.ResizeObserver ??= class {
  disconnect() {}
  observe() {}
  unobserve() {}
};

// jsdom has no IntersectionObserver either, which the page uses to tell when its title scrolls away.
globalThis.IntersectionObserver ??= class {
  readonly root = null;
  readonly rootMargin = "";
  readonly scrollMargin = "";
  readonly thresholds = [];
  disconnect() {}
  observe() {}
  takeRecords() {
    return [];
  }
  unobserve() {}
};

// jsdom ships PointerEvent but not pointer capture, which the calendar's resize handles use. A
// test dispatching at the handle already reaches those listeners, so the stand-ins only need to
// exist. Assigned through an index signature because reading `Element.prototype.setPointerCapture`
// trips the unbound-method rule.
const elementProto = Element.prototype as unknown as Record<string, unknown>;
elementProto["setPointerCapture"] ??= () => {};
elementProto["releasePointerCapture"] ??= () => {};
elementProto["hasPointerCapture"] ??= () => false;

// localStorage persists activeViewId + activePageId across UIProvider mounts; reset so each test
// starts from defaults.
beforeEach(() => {
  localStorage.clear();
});
