import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { AppSettings } from "../../../types";
import type { AppUpdateState, AvailableUpdate } from "../model/appUpdate";
import { calculateUpdatePercent, classifyUpdaterError, UPDATE_AUTO_CHECK_INTERVAL_MS, UPDATE_STARTUP_DELAY_MS, tauriUpdater, updaterErrorMessage } from "../services/appUpdater";
import { sanitizeReleaseNotes } from "../services/updateNotes";

export function useAppUpdater(settings: AppSettings, patchSettings: (patch: Partial<AppSettings>) => Promise<void>, beforeInstall?: (update: AvailableUpdate) => Promise<boolean>, showVersion = false) {
  const [state, setState] = useState<AppUpdateState>({ status: "idle" });
  const [installedVersion, setInstalledVersion] = useState<string>();
  const updateRef = useRef<AvailableUpdate | null>(null);
  const checkingRef = useRef(false);
  const installingRef = useRef(false);

  useEffect(() => {
    if (!showVersion || !isTauri()) return;
    let active = true;
    void tauriUpdater.getCurrentVersion().then(version => {
      if (active) setInstalledVersion(version);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [showVersion]);

  const checkForUpdate = useCallback(async (options?: { ignoreSkipped?: boolean }) => {
    if (checkingRef.current) return state;
    checkingRef.current = true;
    setState({ status: "checking" });
    try {
      const now = new Date().toISOString();
      if (!isTauri()) {
        setState({ status: "offline", message: "자동 업데이트는 설치된 데스크톱 앱에서 사용할 수 있습니다.", checkedAt: now });
        return { status: "offline" } as const;
      }
      const currentVersion = installedVersion ?? await tauriUpdater.getCurrentVersion();
      setInstalledVersion(currentVersion);
      const update = await tauriUpdater.check();
      await patchSettings({ updatePreferences: { ...settings.updatePreferences, lastCheckedAt: now } });
      if (!update) { setState({ status: "up_to_date", currentVersion, checkedAt: now }); return { status: "up_to_date" } as const; }
      update.notes = sanitizeReleaseNotes(update.notes);
      updateRef.current = update;
      if (!options?.ignoreSkipped && settings.updatePreferences.skippedVersion === update.latestVersion) { setState({ status: "up_to_date", currentVersion, checkedAt: now }); return { status: "up_to_date" } as const; }
      setState({ status: "available", ...update });
      return { status: "available" } as const;
    } catch (error) {
      const code = classifyUpdaterError(error, "check");
      setState({ status: "error", code, message: updaterErrorMessage(code) });
      return { status: "error", code } as const;
    } finally { checkingRef.current = false; }
  }, [installedVersion, patchSettings, settings, state]);

  const installUpdate = useCallback(async () => {
    const update = updateRef.current;
    if (!update || state.status !== "available" || installingRef.current) return;
    installingRef.current = true;
    let phase: "download" | "install" = "download";
    try {
      if (beforeInstall && !(await beforeInstall(update))) return;
      setState({ status: "downloading", latestVersion: update.latestVersion, downloadedBytes: 0 });
      await tauriUpdater.download(update, (progress) => {
        setState((current) => current.status === "downloading" ? { ...current, downloadedBytes: progress.downloadedBytes, totalBytes: progress.totalBytes, percent: calculateUpdatePercent(progress.downloadedBytes, progress.totalBytes) } : current);
      });
      phase = "install";
      setState({ status: "installing", latestVersion: update.latestVersion });
      await tauriUpdater.install(update);
      setState({ status: "restart_required", latestVersion: update.latestVersion });
    } catch (error) {
      const code = classifyUpdaterError(error, phase);
      setState({ status: "error", code, message: updaterErrorMessage(code) });
    } finally { installingRef.current = false; }
  }, [beforeInstall, state.status]);

  const restart = useCallback(async () => { if (state.status === "restart_required") await tauriUpdater.restart(); }, [state.status]);
  useEffect(() => {
    if (!settings.updatePreferences.autoCheckEnabled) return;
    const last = settings.updatePreferences.lastCheckedAt ? Date.parse(settings.updatePreferences.lastCheckedAt) : 0;
    let active = true;
    let timer: number | undefined;
    const schedule = (delay: number) => {
      timer = window.setTimeout(async () => {
        if (!active) return;
        if (Date.now() - last >= UPDATE_AUTO_CHECK_INTERVAL_MS) await checkForUpdate();
        if (active) schedule(UPDATE_AUTO_CHECK_INTERVAL_MS);
      }, delay);
    };
    schedule(UPDATE_STARTUP_DELAY_MS);
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [checkForUpdate, settings.updatePreferences]);
  const displayState = useMemo<AppUpdateState>(() => installedVersion && !state.currentVersion
    ? { ...state, currentVersion: installedVersion }
    : state, [installedVersion, state]);
  return { state: displayState, checkForUpdate, installUpdate, restart };
}
