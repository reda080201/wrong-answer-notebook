import { useCallback, useRef, useState, useSyncExternalStore } from "react";

import { readUiStorageValue, writeUiStorageJson, writeUiStorageValue } from "../services/uiStorage";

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

export function clampEntryPaneWidth(value: number): number {
  if (!Number.isFinite(value)) return ENTRY_PANE_DEFAULT_WIDTH;
  return Math.min(ENTRY_PANE_MAX_WIDTH, Math.max(ENTRY_PANE_MIN_WIDTH, Math.round(value)));
}

function readEntryPaneOverrides(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(readUiStorageValue(ENTRY_PANE_OVERRIDES_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
  } catch { return {}; }
}

function readWidth(): number {
  const stored = readUiStorageValue(ENTRY_PANE_WIDTH_KEY);
  return stored?.trim() ? clampEntryPaneWidth(Number(stored)) : ENTRY_PANE_DEFAULT_WIDTH;
}

export function useUiShellPreferences() {
  const narrow = useSyncExternalStore(subscribeNarrowSidebar, isNarrowSidebar, () => false);
  const [mobileCollapsed, setMobileCollapsed] = useState(true);
  const [preferences, setPreferences] = useState<UiShellPreferences>(() => ({
    appSidebarCollapsed: readUiStorageValue(APP_SIDEBAR_COLLAPSED_KEY) === "true",
    entryPaneCollapsed: readUiStorageValue(ENTRY_PANE_COLLAPSED_KEY) === "true",
    entryPaneWidth: readWidth(),
    entryPaneOverrides: readEntryPaneOverrides(),
  }));

  const overridesRef = useRef(preferences.entryPaneOverrides);

  const setAppSidebarCollapsed = useCallback((collapsed: boolean) => {
    if (narrow) { setMobileCollapsed(collapsed); return; }
    setPreferences((current) => ({ ...current, appSidebarCollapsed: collapsed }));
    writeUiStorageValue(APP_SIDEBAR_COLLAPSED_KEY, String(collapsed));
  }, [narrow]);
  const setEntryPaneCollapsed = useCallback((collapsed: boolean) => {
    setPreferences((current) => ({ ...current, entryPaneCollapsed: collapsed }));
    writeUiStorageValue(ENTRY_PANE_COLLAPSED_KEY, String(collapsed));
  }, []);
  const setEntryPaneOverride = useCallback((entryId: string, collapsed: boolean) => {
    const entryPaneOverrides = { ...overridesRef.current, [entryId]: collapsed };
    overridesRef.current = entryPaneOverrides;
    setPreferences((current) => ({ ...current, entryPaneOverrides }));
    writeUiStorageJson(ENTRY_PANE_OVERRIDES_KEY, entryPaneOverrides);
  }, []);
  const setEntryPaneWidth = useCallback((width: number) => {
    const next = clampEntryPaneWidth(width);
    setPreferences((current) => ({ ...current, entryPaneWidth: next }));
    writeUiStorageValue(ENTRY_PANE_WIDTH_KEY, String(next));
  }, []);

  const appSidebarCollapsed = narrow ? mobileCollapsed : preferences.appSidebarCollapsed;
  return { ...preferences, appSidebarCollapsed, appSidebarOverlay: narrow && !appSidebarCollapsed, setAppSidebarCollapsed, setEntryPaneCollapsed, setEntryPaneOverride, setEntryPaneWidth };
}
