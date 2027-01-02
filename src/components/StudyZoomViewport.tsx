import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { writeUiStorageValue } from "../services/uiStorage";
import { EyeOff, Minus, Plus, RotateCcw, ZoomIn } from "lucide-react";

interface StudyZoomViewportProps {
  storageKey: string;
  dockControls?: boolean;
  children: ReactNode;
}

const MIN_ZOOM = 80;
const MAX_ZOOM = 180;
const STEP = 10;

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value / STEP) * STEP));
}

function loadZoom(storageKey: string): number {
  const raw = localStorage.getItem(storageKey);
  if (raw === null) return 100;
  const saved = Number(raw);
  return Number.isFinite(saved) ? clampZoom(saved) : 100;
}

function loadHidden(storageKey: string): boolean {
  return localStorage.getItem(`${storageKey}:hidden`) === "true";
}

export function getQuestionZoomStorageKey(entryId: string, mode: "paper" | "focus" | "theater" = "paper") {
  return `wrong-answer-question-zoom:${mode}:${entryId}`;
}

export default function StudyZoomViewport({ storageKey, children, dockControls }: StudyZoomViewportProps) {
  return <KeyedStudyZoomViewport key={storageKey} storageKey={storageKey} dockControls={dockControls}>{children}</KeyedStudyZoomViewport>;
}

function KeyedStudyZoomViewport({ storageKey, children, dockControls }: StudyZoomViewportProps) {
  const [zoom, setZoom] = useState(() => loadZoom(storageKey));
  const [hidden, setHidden] = useState(() => loadHidden(storageKey));
  const viewportRef = useRef<HTMLDivElement>(null);
  const [controlsOpen, setControlsOpen] = useState(false);

  useEffect(() => {
    writeUiStorageValue(storageKey, String(zoom));
  }, [storageKey, zoom]);

  useEffect(() => {
    writeUiStorageValue(`${storageKey}:hidden`, String(hidden));
  }, [hidden, storageKey]);

  useEffect(() => {
    const restore = (event: Event) => {
      const target = (event as CustomEvent<string | undefined>).detail;
      if (!target || target === storageKey) setHidden(false);
    };
    window.addEventListener("wrong-answer:restore-study-zoom", restore);
    return () => window.removeEventListener("wrong-answer:restore-study-zoom", restore);
  }, [storageKey]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.defaultPrevented || !event.deltaY) return;
      event.preventDefault();
      setZoom((current) => clampZoom(current + (event.deltaY < 0 ? STEP : -STEP)));
    };
    viewport?.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport?.removeEventListener("wheel", onWheel);
  }, []);

  const scale = useMemo(() => zoom / 100, [zoom]);

  const changeZoom = (delta: number) => {
    setZoom((current) => clampZoom(current + delta));
  };

  const zoomControls = !hidden && (
    <div className={`study-zoom-hud${controlsOpen ? " is-open" : ""}`} aria-label="문제지 줌 조절">
        <button type="button" className="ui-icon-button ui-icon-button--compact" aria-expanded={controlsOpen} aria-label={controlsOpen ? "줌 조절 접기" : "줌 조절 열기"} onClick={() => setControlsOpen((open) => !open)}><ZoomIn size={17} /></button>
        {controlsOpen && <div className="study-zoom-popover" role="group" aria-label="문제지 콘텐츠 크기"><strong>{zoom}%</strong><button type="button" className="ui-icon-button ui-icon-button--compact" onClick={() => changeZoom(-STEP)} disabled={zoom <= MIN_ZOOM} aria-label="문제지 축소"><Minus size={15} /></button><button type="button" className="ui-icon-button ui-icon-button--compact" onClick={() => changeZoom(STEP)} disabled={zoom >= MAX_ZOOM} aria-label="문제지 확대"><Plus size={15} /></button><button type="button" className="study-zoom-reset" onClick={() => setZoom(100)} disabled={zoom === 100} aria-label="초기화"><RotateCcw size={15} /></button><button type="button" className="ui-icon-button ui-icon-button--compact" onClick={() => { setControlsOpen(false); setHidden(true); }} aria-label="줌 컨트롤 숨기기"><EyeOff size={15} /></button></div>}
      </div>
  );

  return (
    <div
      className="study-zoom-viewport"
      role="region"
      tabIndex={0}
      ref={viewportRef}
      onKeyDown={(event) => {
        if (!event.ctrlKey) return;
        if (event.key === "0") {
          event.preventDefault();
          setZoom(100);
        } else if (event.key === "+" || event.key === "=") {
          event.preventDefault();
          changeZoom(STEP);
        } else if (event.key === "-") {
          event.preventDefault();
          changeZoom(-STEP);
        }
      }}
      style={{ "--study-zoom-scale": String(scale) } as CSSProperties}
      aria-label="문제지 확대 축소 영역"
    >
      {dockControls && zoomControls && <div className="study-zoom-dock">{zoomControls}</div>}
      <div className="study-zoom-content">{children}</div>
      {!dockControls && zoomControls}
    </div>
  );
}
