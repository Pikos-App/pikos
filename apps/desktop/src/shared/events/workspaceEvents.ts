// Lives outside WorkspaceContext so callers (e.g. useEditorPage) can subscribe without the full
// provider tree, and so the emitter can be unit-tested without React.

import type { Page, Workspace } from "@pikos/core";

export type WorkspaceEvent =
  | "page:created"
  | "page:updated"
  | "page:merged"
  | "page:deleted"
  | "page:replaced"
  | "folder:deleted"
  | "workspace:loaded";

export interface WorkspaceEventPayloadMap {
  "page:created": Page;
  "page:updated": Page;
  /** A body typed over an older one was merged with the stored one (`page`), so what was saved is not
   *  what was `typed`. */
  "page:merged": { page: Page; typed: string };
  "page:deleted": string;
  /** The page a person moved is now `to`, though `from` still exists: moving a repeating page's own
   *  date puts that date on a copy and leaves the series on the head. Whatever showed `from`
   *  follows to `to`, so the move reads as the page moving. */
  "page:replaced": { from: string; to: string };
  /** A folder went to the trash with its pages. Its own event because the adapter soft-deletes those
   *  pages itself, so no page write announces them. */
  "folder:deleted": string;
  "workspace:loaded": Workspace;
}

type AnyHandler = (payload: unknown) => void;

export interface WorkspaceEventBus {
  emit: <E extends WorkspaceEvent>(event: E, payload: WorkspaceEventPayloadMap[E]) => void;
  on: <E extends WorkspaceEvent>(
    event: E,
    handler: (payload: WorkspaceEventPayloadMap[E]) => void
  ) => () => void;
}

export function createWorkspaceEventBus(): WorkspaceEventBus {
  const listeners = new Map<WorkspaceEvent, Set<AnyHandler>>();

  function emit<E extends WorkspaceEvent>(event: E, payload: WorkspaceEventPayloadMap[E]): void {
    listeners.get(event)?.forEach((h) => h(payload as unknown));
  }

  function on<E extends WorkspaceEvent>(
    event: E,
    handler: (payload: WorkspaceEventPayloadMap[E]) => void
  ): () => void {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(handler as AnyHandler);
    return () => {
      listeners.get(event)?.delete(handler as AnyHandler);
    };
  }

  return { emit, on };
}
