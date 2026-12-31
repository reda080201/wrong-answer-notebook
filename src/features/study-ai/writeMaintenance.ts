let maintenanceBlocked = false;
let flushLoadedStore: (() => Promise<void>) | undefined;
let onMaintenanceReleased: (() => void) | undefined;

export function isAiStudyMaintenanceBlocked(): boolean {
  return maintenanceBlocked;
}

export function registerAiStudyWrites(flush: () => Promise<void>, release: () => void): void {
  flushLoadedStore = flush;
  onMaintenanceReleased = release;
}

export async function flushRegisteredAiStudyWrites(): Promise<void> {
  await flushLoadedStore?.();
}

export function setAiStudyMaintenanceBlocked(blocked: boolean): void {
  if (maintenanceBlocked && !blocked) onMaintenanceReleased?.();
  maintenanceBlocked = blocked;
  window.dispatchEvent(new CustomEvent("ai-study-maintenance", { detail: blocked }));
}
