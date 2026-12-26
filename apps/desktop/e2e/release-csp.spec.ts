/**
 * Boots the production bundle under the CSP the packaged app actually enforces.
 *
 * Nothing else in the suite sees that policy. Every other spec runs against the
 * vite dev server, which serves `devCsp` — and `devCsp` carries 'unsafe-eval'
 * while the shipped `csp` does not. A gap there is a window that never paints: the
 * recurrence engine compiles WebAssembly at import time, `script-src 'self'` denies it, and the
 * throw takes down the entry module graph before any app code runs.
 *
 * The policy is read from tauri.conf.json, never copied here. A copy would keep
 * passing while the shipped app broke, which is exactly the failure this guards.
 *
 * Injection mirrors tauri-utils: a meta tag appended to the end of <head>, with
 * sha256 hashes of the inline scripts folded into script-src. Placement is
 * load-bearing. A meta CSP governs only what the parser reaches after it, so
 * injecting at the top of <head> would police the inline theme script the real
 * app never applies it to, and fail on a bundle the shipped binary runs fine.
 *
 * Violations are read two ways because neither half catches the other: WebKit
 * throws on a denied wasm compile without firing securitypolicyviolation, and a
 * blocked script or font fires the event without throwing. Both are asserted
 * before the render check, which degrades to "element not found" on a page that
 * never booted.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { expect, mod, quickAdd, test, typedDate } from "./fixtures";

declare global {
  interface Window {
    __cspViolations?: string[];
  }
}

const TAURI_CONF = join(import.meta.dirname, "..", "src-tauri", "tauri.conf.json");

function releaseCsp(): string {
  const conf = JSON.parse(readFileSync(TAURI_CONF, "utf8")) as {
    app: { security: { csp: string } };
  };
  return conf.app.security.csp;
}

/** sha256/base64 over LF-normalized script text — the hash browsers compute, and
 *  the one tauri-codegen's CspHashes emits for every inline script it finds. */
function inlineScriptHashes(html: string): string[] {
  const inlineScript = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  return [...html.matchAll(inlineScript)].map((match) => {
    const body = (match[1] ?? "").replace(/\r\n?/g, "\n");
    return `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`;
  });
}

function withInlineHashes(csp: string, hashes: string[]): string {
  if (hashes.length === 0) return csp;
  return csp.replace(
    /script-src ([^;]*)/,
    (_, sources: string) => `script-src ${sources} ${hashes.join(" ")}`
  );
}

/** Load the production bundle under the shipped policy, and return a check that no violation or
 *  page error has happened since. */
async function bootUnderReleaseCsp(page: Page): Promise<() => Promise<void>> {
  const csp = releaseCsp();

  await page.route(
    (url) => url.pathname === "/" || url.pathname === "/index.html",
    async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const meta = `<meta http-equiv="Content-Security-Policy" content="${withInlineHashes(csp, inlineScriptHashes(html))}">`;
      await route.fulfill({ body: html.replace("</head>", `${meta}</head>`), response });
    }
  );

  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations?.push(
        `${event.violatedDirective} blocked ${event.blockedURI || "an inline resource"}`
      );
    });
  });

  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");

  const expectClean = async () => {
    expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([]);
    expect(pageErrors).toEqual([]);
  };
  await expectClean();
  await expect(page.getByRole("main", { name: "Workspace" })).toBeVisible();
  return expectClean;
}

test(
  "the packaged CSP boots the app and runs its main surfaces @csp-prod",
  { tag: ["@PROD-01", "@PROD-02", "@PROD-04"] },
  async ({ page }) => {
    const expectClean = await bootUnderReleaseCsp(page);

    // A policy can also deny what only loads on use: a lazy chunk, a font, a worker.
    await quickAdd(page, `Under the shipped policy ${await typedDate(page, 1)} at 3pm`);
    await page
      .locator("[data-page-list-item]")
      .filter({ hasText: "Under the shipped policy" })
      .click();
    const body = page.getByRole("textbox", { name: "Page content" });
    await body.click();
    await page.keyboard.type("Written under the release CSP.");
    await expect(body).toContainText("Written under the release CSP.");
    await page.getByRole("button", { name: "Show calendar" }).click();
    await expect(page.getByRole("region", { name: "Week calendar" })).toBeVisible();
    await page.keyboard.press("m");
    await page.keyboard.press(mod("Mod+k"));
    await page.keyboard.type("policy");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { exact: true, name: "Settings" }).click();
    await page.keyboard.press("Escape");

    await expectClean();
  }
);

test(
  "a weekly series renders its repeats under the packaged CSP @csp-prod",
  { tag: ["@PROD-03"] },
  async ({ page }) => {
    const expectClean = await bootUnderReleaseCsp(page);

    await quickAdd(page, "Weekly review every week");
    await page.getByRole("button", { name: "Show calendar" }).click();
    await page.getByLabel("Next week", { exact: true }).click();
    await expect(
      page
        .getByRole("region", { name: "Week calendar" })
        .getByRole("button", { name: /^Weekly review/ })
        .filter({ has: page.getByLabel("Repeat", { exact: true }) })
    ).toHaveCount(1);

    await expectClean();
  }
);

test(
  "the packaged build's Settings has no Developer panel @csp-prod",
  { tag: ["@PROD-05"] },
  async ({ page }) => {
    const expectClean = await bootUnderReleaseCsp(page);

    await page.getByRole("button", { exact: true, name: "Settings" }).click();
    await expect(page.getByRole("button", { exact: true, name: "General" })).toBeVisible();
    await expect(page.getByRole("button", { exact: true, name: "Developer" })).toHaveCount(0);
    await expect(page.getByText("Mock calendar sync")).toHaveCount(0);

    await expectClean();
  }
);
