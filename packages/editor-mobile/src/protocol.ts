// The editor bridge protocol, declared once as plain data. The TypeScript types and
// validators derive from it, and `scripts/gen-swift-protocol.ts` emits the Swift types, so
// the two ends cannot drift: a hand-renamed field would not fail to compile, it would
// arrive as undefined and the editor would quietly stop saving.
//
// Wire format for every message:
//
//   { "v": 1, "type": "docChanged", "payload": { ... } }
//
// The version rides every message because an app update can replace the native shell while
// a webview is still live, so the receiver can reject what it does not understand.

export const PROTOCOL_VERSION = 1;

export type FieldType =
  | "string"
  /** Distinct from `number` so Swift gets an `Int`. */
  | "integer"
  | "number"
  | "boolean"
  | "json"
  | "stringArray";

export interface MessageSpec {
  readonly doc: string;
  readonly fields: Readonly<Record<string, FieldType>>;
}

/** Host to webview. Swift owns persistence, so these only say what to show and where focus goes. */
export const HOST_TO_WEBVIEW = {
  beginPageLink: {
    doc: "Start a link to another page at the caret, as typing [[ does. Text selected in one line becomes the title looked for. Answered with pageLinkTyped.",
    fields: {},
  },
  blur: {
    doc: "Release focus and dismiss the keyboard.",
    fields: {},
  },
  closeFind: {
    doc: "Take the marks find drew back out of the page.",
    fields: {},
  },
  closePageLink: {
    doc: "Stop asking for the page being linked. A [[ the writer typed stays as text; one beginPageLink typed comes back out, and the text that was selected is selected again.",
    fields: {},
  },
  find: {
    doc: "Open the page at the words a search found it by: mark every match, bring the first to the middle of the screen and flash it once. `words` is what was searched for; the editor looks for them together, or else for the first of them the page holds, and answers with findResult. It waits for the page's first screen to be drawn.",
    fields: { words: "string" },
  },
  flush: {
    doc: "Send typing still inside the docChanged debounce now, before the host stores the body.",
    fields: {},
  },
  focus: {
    doc: "Put the caret in the editor and raise the keyboard.",
    fields: {},
  },
  indent: {
    doc: "Move the lines selected one step in, or back out with `outdent`: a list item under the one above it, any other line by the indent Tab gives it on the desktop.",
    fields: { outdent: "boolean" },
  },
  insertImage: {
    doc: "Insert an image the host has already saved into the workspace. `assetPath` is the durable reference stored in the document; the webview resolves it for display.",
    fields: { assetPath: "string" },
  },
  insertPageLink: {
    doc: "The page chosen for the link being typed: put a link to it in place of the [[ and what follows. `title` is its title now, kept as the fallback the link shows. Ignored once the caret has left that link.",
    fields: { pageId: "string", title: "string" },
  },
  load: {
    doc: "Replace the editor's contents with a page's document.",
    fields: { doc: "json", pageId: "string" },
  },
  photoStored: {
    doc: "The answer to photoAdded: where the photo at `url` now lives in the workspace, for the document to point at. An empty `assetPath` means it couldn't be stored, and the photo comes out of the document.",
    fields: { assetPath: "string", url: "string" },
  },
  reload: {
    doc: "Show a newer body of the open page in place, keeping the caret in the text it was in. `changesSeen` is how many docChanged the host has had since the page loaded. The editor refuses the body while it holds typing the host hasn't had, which the body would wipe from the screen, and answers with reloadResult either way.",
    fields: { changesSeen: "integer", doc: "json", pageId: "string" },
  },
  restorePlace: {
    doc: "Put the reader back where they were, after the body was loaded into an editor started in place of one that ended. `caret` is the last position reported by selectionChanged. With `focused` the document takes the keyboard there; without it, the page scrolls to `scrollY`, in CSS pixels.",
    fields: { caret: "integer", focused: "boolean", scrollY: "number" },
  },
  setCursorBlinks: {
    doc: "Whether the cursor the editor draws itself, beside a block with no text to sit in, blinks. The host sends false for the system's non-blinking cursor setting, which no media query carries. WebKit applies the setting to the ordinary caret.",
    fields: { blinks: "boolean" },
  },
  setEditable: {
    doc: "Make the document read-only or editable. The host sends false for a page written by a newer schema than it can save, so the surface refuses input instead of accepting keystrokes it will never persist.",
    fields: { editable: "boolean" },
  },
  setLink: {
    doc: "Link the selection, or the whole link under the caret, to `href`; an empty `href` removes that link. With nothing selected and no link under the caret, the address goes in as its own linked text. An address with no scheme gets https://, as on the desktop.",
    fields: { href: "string" },
  },
  setTextSize: {
    doc: "Size the document's text to the reader's. `bodyPx` is the body text's size in CSS pixels, and headings, lists and checkboxes follow it.",
    fields: { bodyPx: "number" },
  },
  setTheme: {
    doc: "Apply the host's colour scheme so the editor matches the app around it.",
    fields: { accent: "string", scheme: "string" },
  },
  stepFind: {
    doc: "Go to the next match, or the one before with `back`, round from either end. Answered with findResult.",
    fields: { back: "boolean" },
  },
  toggleBlock: {
    doc: "Toggle the block type of the selection — paragraph, heading, bulletList, orderedList, taskList, blockquote or codeBlock. `headingLevel` is read only when nodeType is heading, and ignored otherwise.",
    fields: { headingLevel: "integer", nodeType: "string" },
  },
  toggleMark: {
    doc: "Toggle an inline mark on the selection — bold, italic, underline, strike or code. Named rather than enumerated so the two ends need not agree on an ordering; an unknown mark is ignored.",
    fields: { mark: "string" },
  },
} as const satisfies Record<string, MessageSpec>;

/** Webview to host. */
export const WEBVIEW_TO_HOST = {
  docChanged: {
    doc: "The document changed. Debounced in the webview. `plainText` is the extracted text for the search index, sent alongside so the host does not have to re-derive it.",
    fields: { doc: "json", pageId: "string", plainText: "string" },
  },
  findResult: {
    doc: "What find has marked: the words it looked for, how many matches the page holds, and which one is current, counted from 1 and 0 when there are none. Sent for each find and stepFind, and when an edit changes the matches.",
    fields: { current: "integer", total: "integer", words: "string" },
  },
  focusChanged: {
    doc: "The document took or lost the caret. The host can't tell from the keyboard alone: with a hardware keyboard attached, iOS can report the keyboard hidden while the document is still being typed in.",
    fields: { focused: "boolean" },
  },
  heightChanged: {
    doc: "The content's height in CSS pixels, for hosts sizing the webview inline rather than letting it scroll itself.",
    fields: { px: "number" },
  },
  imageTapped: {
    doc: "A photo in the page was tapped, or activated by VoiceOver. `url` is the address it was loaded from and `label` its description, empty when it has none. The rest is its place in the document, in CSS pixels, for the viewer to grow out of and go back to.",
    fields: {
      height: "number",
      label: "string",
      url: "string",
      width: "number",
      x: "number",
      y: "number",
    },
  },
  inputTiming: {
    doc: "How long the keystrokes since the last report took from input to the next painted frame, sent with each docChanged. What the phone's typing speed is measured by.",
    fields: { count: "integer", medianMs: "number", worstMs: "number" },
  },
  linkTapped: {
    doc: "A link was tapped. The webview does not navigate — the host decides whether to open it.",
    fields: { url: "string" },
  },
  pageLinkTyped: {
    doc: "A link to another page is being typed, and `query` is what follows the [[ so far, or `isTyping` is false because it has ended. `isBegun` says beginPageLink started it, not the writer's own [[. The host lists the pages that match and answers with insertPageLink or closePageLink. Sent only when one of them changes.",
    fields: { isBegun: "boolean", isTyping: "boolean", query: "string" },
  },
  photoAdded: {
    doc: "A photo was pasted or dropped into the page. WebKit gives it a `url` that stops working when the page closes, so the host stores the bytes, base64 in `data`, and answers with photoStored.",
    fields: { data: "string", url: "string" },
  },
  ready: {
    doc: "The editor has mounted and can accept messages. Carries the protocol version the webview was built against so the host can refuse a mismatch loudly rather than misbehave quietly.",
    fields: { protocolVersion: "integer" },
  },
  reloadResult: {
    doc: "Whether the editor showed the body a reload sent. One for every reload, in order, so the host knows which body later typing was typed over.",
    fields: { applied: "boolean", pageId: "string" },
  },
  requestImagePicker: {
    doc: "The user asked to insert an image. The host presents a picker and replies with insertImage.",
    fields: {},
  },
  selectionChanged: {
    doc: "The selection moved. Drives the native formatting toolbar, so it fires on every selection change and must stay cheap. `headingLevel` is 0 outside a heading; `linkHref` is empty outside a link. `nodeType` is the list or quote the caret is in, by the name toggleBlock takes, or the block itself for a heading, a code block and text in neither. `caret` is the moving end's position in the document, for restorePlace.",
    fields: {
      caret: "integer",
      headingLevel: "integer",
      isEmpty: "boolean",
      linkHref: "string",
      marks: "stringArray",
      nodeType: "string",
    },
  },
  wordCount: {
    doc: "How many words the open page holds, counted as the desktop counts them. Sent when a page loads or a newer body is shown, and with each docChanged.",
    fields: { words: "integer" },
  },
} as const satisfies Record<string, MessageSpec>;

export type HostToWebviewType = keyof typeof HOST_TO_WEBVIEW;
export type WebviewToHostType = keyof typeof WEBVIEW_TO_HOST;

type FieldValue<T extends FieldType> = T extends "string"
  ? string
  : T extends "integer" | "number"
    ? number
    : T extends "boolean"
      ? boolean
      : T extends "stringArray"
        ? string[]
        : unknown;

type PayloadOf<S extends MessageSpec> = {
  [K in keyof S["fields"]]: FieldValue<S["fields"][K]>;
};

export type HostToWebviewPayload<T extends HostToWebviewType> = PayloadOf<
  (typeof HOST_TO_WEBVIEW)[T]
>;
export type WebviewToHostPayload<T extends WebviewToHostType> = PayloadOf<
  (typeof WEBVIEW_TO_HOST)[T]
>;

export interface Envelope<T extends string, P> {
  v: number;
  type: T;
  payload: P;
}

function isValid(value: unknown, type: FieldType): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      // NaN and Infinity serialise as null through JSON.
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "stringArray":
      return Array.isArray(value) && value.every((v) => typeof v === "string");
    case "json":
      // The editor validates the document itself.
      return value !== undefined;
  }
}

/**
 * Returns the parsed envelope, or an error string explaining the rejection. It never throws:
 * the caller is a message handler at the platform boundary, where a throw loses the context.
 */
export function parseHostMessage(
  raw: unknown
):
  | { ok: true; type: HostToWebviewType; payload: Record<string, unknown> }
  | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null) {
    return { error: "message is not an object", ok: false };
  }
  const envelope = raw as Partial<Envelope<string, unknown>>;

  if (envelope.v !== PROTOCOL_VERSION) {
    return {
      error: `protocol version ${String(envelope.v)} is not supported (this build speaks ${PROTOCOL_VERSION})`,
      ok: false,
    };
  }
  const type = envelope.type;
  if (typeof type !== "string" || !(type in HOST_TO_WEBVIEW)) {
    return { error: `unknown message type: ${String(type)}`, ok: false };
  }
  const spec = HOST_TO_WEBVIEW[type as HostToWebviewType];
  const payload = (envelope.payload ?? {}) as Record<string, unknown>;

  for (const [field, fieldType] of Object.entries(spec.fields)) {
    if (!isValid(payload[field], fieldType)) {
      return {
        error: `message "${type}" field "${field}" should be ${fieldType}`,
        ok: false,
      };
    }
  }
  return { ok: true, payload, type: type as HostToWebviewType };
}

export function envelope<T extends WebviewToHostType>(
  type: T,
  payload: WebviewToHostPayload<T>
): Envelope<T, WebviewToHostPayload<T>> {
  return { payload, type, v: PROTOCOL_VERSION };
}
