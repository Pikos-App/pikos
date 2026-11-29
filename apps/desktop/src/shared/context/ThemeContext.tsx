import { tokenHex } from "@pikos/ui";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

import { IS_LINUX } from "@/shared/constants/platform";
import { STORAGE_KEYS } from "@/shared/constants/storage";
import { getKeyValueStore } from "@/shared/kv";
import { createLogger } from "@/shared/logger";

const log = createLogger("Theme");

export type ThemeMode = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

export interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setTheme: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const META_COLORS: Record<ResolvedTheme, string> = {
  dark: tokenHex("surface-content", "dark"),
  light: tokenHex("surface-content", "light"),
};

/** A new install follows the system's appearance, as the HIG asks, except on Linux, which hides
 *  System (see platform.ts) and so starts dark. */
const DEFAULT_MODE: ThemeMode = IS_LINUX ? "dark" : "system";

function readStoredMode(): ThemeMode {
  const t = getKeyValueStore().getItem(STORAGE_KEYS.theme);

  if (t === "system" && IS_LINUX) return "dark";

  if (t === "dark" || t === "light" || t === "system") return t;

  return DEFAULT_MODE;
}

function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return mode;
}

function applyToDOM(resolved: ResolvedTheme) {
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");

  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", META_COLORS[resolved]);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => resolveTheme(mode));

  function setTheme(next: ThemeMode) {
    const root = document.documentElement;
    root.classList.add("theme-transitioning");

    setModeState(next);
    getKeyValueStore().setItem(STORAGE_KEYS.theme, next);

    const resolved = resolveTheme(next);
    setResolvedTheme(resolved);
    applyToDOM(resolved);

    setTimeout(() => root.classList.remove("theme-transitioning"), 250);
  }

  useEffect(() => {
    if (mode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    function handler() {
      const resolved = resolveTheme("system");
      setResolvedTheme(resolved);
      applyToDOM(resolved);
    }
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [mode]);

  useEffect(() => {
    applyToDOM(resolvedTheme);
    log.debug(`Applied theme on mount: mode=${mode} resolved=${resolvedTheme}`);
  }, []);

  const value: ThemeContextValue = { mode, resolvedTheme, setTheme };

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within <ThemeProvider>");
  return ctx;
}
