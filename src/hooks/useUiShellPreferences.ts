import { useCallback, useState, useSyncExternalStore } from "react";

const SIDEBAR_NARROW_QUERY = "(max-width: 768px)";
function subscribeNarrowSidebar(callback: () => void) {
  const query = window.matchMedia?.(SIDEBAR_NARROW_QUERY);
  query?.addEventListener("change", callback);
  return () => query?.removeEventListener("change", callback);
}
function isNarrowSidebar() { return window.matchMedia?.(SIDEBAR_NARROW_QUERY).matches ?? false; }

export const APP_SIDEBAR_COLLAPSED_KEY = "wrong-answer-app-sidebar-collapsed";
export const ENTRY_PANE_COLLAPSED_KEY = "wrong-answer-entry-pane-collapsed";
export const ENTRY_PANE_WIDTH_KEY = "wrong-answer-entry-pane-width";
export const ENTRY_PANE_OVERRIDES_KEY = "wrong-answer-entry-pane-overrides";
export const ENTRY_PANE_MIN_WIDTH = 240;
export const ENTRY_PANE_MAX_WIDTH = 460;
export const ENTRY_PANE_DEFAULT_WIDTH = 300;

export interface UiShellPreferences {
  appSidebarCollapsed: boolean;
  entryPaneCollapsed: boolean;
  entryPaneWidth: number;
  entryPaneOverrides: Record<string, boolean>;
}

function readBoolean(key: string): boolean {
  return typeof localStorage !== "undefined" && localStorage.getItem(key) === "true";
}

export function clampEntryPaneWidth(value: number): number {
  if (!Number.isFinite(value)) return ENTRY_PANE_DEFAULT_WIDTH;
  return Math.min(ENTRY_PANE_MAX_WIDTH, Math.max(ENTRY_PANE_MIN_WIDTH, Math.round(value)));
}

function readEntryPaneOverrides(): Record<string, boolean> {
  if (typeof localStorage === "undefined") return {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(ENTRY_PANE_OVERRIDES_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
  } catch { return {}; }
}

function readWidth(): number {
  if (typeof localStorage === "undefined") return ENTRY_PANE_DEFAULT_WIDTH;
  const stored = localStorage.getItem(ENTRY_PANE_WIDTH_KEY);
  return stored?.trim() ? clampEntryPaneWidth(Number(stored)) : ENTRY_PANE_DEFAULT_WIDTH;
}

export function useUiShellPreferences() {
  const narrow = useSyncExternalStore(subscribeNarrowSidebar, isNarrowSidebar, () => false);
  const [mobileCollapsed, setMobileCollapsed] = useState(true);
  const [preferences, setPreferences] = useState<UiShellPreferences>(() => ({
    appSidebarCollapsed: readBoolean(APP_SIDEBAR_COLLAPSED_KEY),
    entryPaneCollapsed: readBoolean(ENTRY_PANE_COLLAPSED_KEY),
    entryPaneWidth: readWidth(),
    entryPaneOverrides: readEntryPaneOverrides(),
  }));

  const setAppSidebarCollapsed = useCallback((collapsed: boolean) => {
    if (narrow) { setMobileCollapsed(collapsed); return; }
    localStorage.setItem(APP_SIDEBAR_COLLAPSED_KEY, String(collapsed));
    setPreferences((current) => ({ ...current, appSidebarCollapsed: collapsed }));
  }, [narrow]);
  const setEntryPaneCollapsed = useCallback((collapsed: boolean) => {
    localStorage.setItem(ENTRY_PANE_COLLAPSED_KEY, String(collapsed));
    setPreferences((current) => ({ ...current, entryPaneCollapsed: collapsed }));
  }, []);
  const setEntryPaneOverride = useCallback((entryId: string, collapsed: boolean) => {
    setPreferences((current) => {
      const entryPaneOverrides = { ...current.entryPaneOverrides, [entryId]: collapsed };
      localStorage.setItem(ENTRY_PANE_OVERRIDES_KEY, JSON.stringify(entryPaneOverrides));
      return { ...current, entryPaneOverrides };
    });
  }, []);
  const setEntryPaneWidth = useCallback((width: number) => {
    const next = clampEntryPaneWidth(width);
    localStorage.setItem(ENTRY_PANE_WIDTH_KEY, String(next));
    setPreferences((current) => ({ ...current, entryPaneWidth: next }));
  }, []);

  const appSidebarCollapsed = narrow ? mobileCollapsed : preferences.appSidebarCollapsed;
  return { ...preferences, appSidebarCollapsed, appSidebarOverlay: narrow && !appSidebarCollapsed, setAppSidebarCollapsed, setEntryPaneCollapsed, setEntryPaneOverride, setEntryPaneWidth };
}
