import { invoke, isTauri } from "@tauri-apps/api/core";

const IDLE_DELAY_MS = 6_000;
const EXAM_CLOSE_IDLE_DELAY_MS = 1_000;
const examClosedEvent = "notebook:exam-closed";

export function requestWebviewIdleAfterExam() {
  window.dispatchEvent(new Event(examClosedEvent));
}

export function trackWebviewIdleMemory() {
  if (!isTauri() || !navigator.userAgent.includes("Windows")) return;

  let lastActivity = performance.now();
  let timer: number | undefined;
  let idle = false;
  let printing = false;
  let idleDelay = IDLE_DELAY_MS;
  let examCleanupPending = false;

  const setIdle = (next: boolean, trimAfterExam = false) => {
    if (idle === next && !trimAfterExam) return;
    idle = next;
    void invoke("set_webview_idle", { idle, trimAfterExam }).catch(() => undefined);
  };

  const checkIdle = () => {
    timer = undefined;
    if (printing) return;
    const remaining = idleDelay - (performance.now() - lastActivity);
    if (remaining > 0) timer = window.setTimeout(checkIdle, remaining);
    else {
      setIdle(true, examCleanupPending);
      examCleanupPending = false;
    }
  };

  const activate = () => {
    lastActivity = performance.now();
    idleDelay = IDLE_DELAY_MS;
    examCleanupPending = false;
    setIdle(false);
    if (timer === undefined && !printing) timer = window.setTimeout(checkIdle, IDLE_DELAY_MS);
  };

  for (const name of ["pointerdown", "pointermove", "keydown", "input", "wheel", "touchmove"]) {
    window.addEventListener(name, activate, { capture: true, passive: true });
  }
  window.addEventListener(examClosedEvent, () => {
    if (printing) return;
    examCleanupPending = true;
    lastActivity = performance.now();
    idleDelay = EXAM_CLOSE_IDLE_DELAY_MS;
    window.clearTimeout(timer);
    timer = window.setTimeout(checkIdle, idleDelay);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") activate();
  });
  window.addEventListener("beforeprint", () => { printing = true; activate(); });
  window.addEventListener("afterprint", () => { printing = false; activate(); });
  activate();
}
