// Supported shapes:
//   pikos://page/<uuid>            → navigate to a page
//   pikos://folder/<uuid>          → a folder's page list
//   pikos://today                  → smart view "Today"
//   pikos://upcoming               → smart view "Upcoming"
//   pikos://inbox                  → smart view "Inbox"
//   pikos://calendar               → Today beside today's calendar (notification click)
//   pikos://quick-add?text=...     → open quick-add prefilled
//   pikos://search?q=...           → open search prefilled
//
// The staging and Verify builds register `pikos-staging://` and `pikos-verify://` instead, with
// the same shapes, so a link meant for the installed app never opens either. Unknown or malformed
// URLs return null.

import type { SmartViewId } from "@pikos/core";

export type DeepLinkAction =
  | { type: "page"; pageId: string }
  | { type: "view"; viewId: SmartViewId }
  | { type: "folder"; folderId: string }
  | { type: "calendar" }
  | { type: "quick-add"; prefill: string }
  | { type: "search"; prefill: string };

const SCHEMES = new Set(["pikos:", "pikos-staging:", "pikos-verify:"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseDeepLink(raw: string): DeepLinkAction | null {
  let url: URL;
  try {
    url = new URL(raw);
    // eslint-disable-next-line pikos/no-silent-catch -- null is this parser's answer for a link it can't read, and the router logs it
  } catch {
    return null;
  }
  if (!SCHEMES.has(url.protocol)) return null;

  // URL.host is empty for `pikos://today` on some implementations and `today` on others, so join
  // host + pathname and trim separators.
  const path = `${url.host}${url.pathname}`.replace(/^\/+|\/+$/g, "");
  const segments = path.split("/").filter(Boolean);
  const [head, ...rest] = segments;
  if (!head) return null;

  switch (head) {
    case "page": {
      const id = rest[0];
      if (!id || !UUID_RE.test(id)) return null;
      return { pageId: id, type: "page" };
    }
    case "folder": {
      const id = rest[0];
      if (rest.length !== 1 || !id || !UUID_RE.test(id)) return null;
      return { folderId: id, type: "folder" };
    }
    case "today":
    case "upcoming":
    case "inbox":
      if (rest.length > 0) return null;
      return { type: "view", viewId: head };
    case "calendar":
      if (rest.length > 0) return null;
      return { type: "calendar" };
    case "quick-add": {
      if (rest.length > 0) return null;
      const text = url.searchParams.get("text") ?? "";
      return { prefill: text, type: "quick-add" };
    }
    case "search": {
      if (rest.length > 0) return null;
      const q = url.searchParams.get("q") ?? "";
      return { prefill: q, type: "search" };
    }
    default:
      return null;
  }
}
