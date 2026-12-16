import { invoke, isTauri } from "@tauri-apps/api/core";

const IDLE_DELAY_MS = 6_000;

export function trackWebviewIdleMemory() {
  if (!isTauri() || !navigator.userAgent.includes("Windows")) return;

  let lastActivity = performance.now();
  let timer: number | undefined;
  let idle = false;
  let printing = false;

  const setIdle = (next: boolean) => {
    if (idle === next) return;
    idle = next;
    void invoke("set_webview_idle", { idle }).catch(() => undefined);
  };

  const checkIdle = () => {
    timer = undefined;
    if (printing) return;
    const remaining = IDLE_DELAY_MS - (performance.now() - lastActivity);
    if (remaining > 0) timer = window.setTimeout(checkIdle, remaining);
    else setIdle(true);
  };

  const activate = () => {
    lastActivity = performance.now();
    setIdle(false);
    if (timer === undefined && !printing) timer = window.setTimeout(checkIdle, IDLE_DELAY_MS);
  };

  for (const name of ["pointerdown", "pointermove", "keydown", "input", "scroll", "focus"]) {
    window.addEventListener(name, activate, { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") activate();
  });
  window.addEventListener("beforeprint", () => { printing = true; activate(); });
  window.addEventListener("afterprint", () => { printing = false; activate(); });
  activate();
}
