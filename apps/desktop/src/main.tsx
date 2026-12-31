import "./app.css";

import { setUnplaceablePageReporter } from "@pikos/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import { loadMockStorage } from "./shared/adapters/mockStorageChunk";
import { STORAGE_BACKEND } from "./shared/constants/testMode";
import { followDeviceClock } from "./shared/deviceClock";
import { followDeviceWeekStart } from "./shared/deviceWeekStart";
import { followLastUse, forgetAnEarlierDaysScroll, openOnTodayAfterAWhile } from "./shared/lastUse";
import { createLogger, installGlobalErrorHandlers } from "./shared/logger";
import { keepNativeContextMenuToText } from "./shared/nativeContextMenu";
import { followReducedMotion } from "./shared/reducedMotion";
import { followScrolling } from "./shared/scrollIndicator";
import { writeTimingsWhenHidden } from "./shared/timings";
import { followWindowFocus } from "./shared/windowFocus";

installGlobalErrorHandlers();
const calendarLog = createLogger("calendar");
setUnplaceablePageReporter((pageId, zone, cause) =>
  calendarLog.warn(`calendar_page_unplaceable page=${pageId} zone=${zone ?? "none"}`, cause)
);
followReducedMotion();
followWindowFocus();
followScrolling();
openOnTodayAfterAWhile();
forgetAnEarlierDaysScroll();
followLastUse();
writeTimingsWhenHidden();

keepNativeContextMenuToText();

// ProseMirror preventDefault()s inside its own drop handler, so in-editor drops still work.
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => e.preventDefault());

async function mount() {
  // Fetched before the first render because WorkspaceProvider picks its adapter synchronously.
  // Stryker disable next-line ConditionalExpression,EqualityOperator,StringLiteral: the e2e lane always runs the bridge backend; only another build takes this branch
  if (STORAGE_BACKEND === "mock") await loadMockStorage();
  // Stryker disable next-line ConditionalExpression: the e2e lane always runs the bridge backend; only another build takes this branch
  if (STORAGE_BACKEND === "bridge") (await import("@bridge/transport")).installBridgeTransport();
  // Stryker disable next-line ConditionalExpression,EqualityOperator,StringLiteral: the e2e lane always runs the bridge backend; only another build takes this branch
  if (STORAGE_BACKEND === "tauri") {
    await Promise.all([followDeviceClock(), followDeviceWeekStart()]);
  }

  const root = document.getElementById("root");
  if (!root) throw new Error("#root element not found");

  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

void mount();
