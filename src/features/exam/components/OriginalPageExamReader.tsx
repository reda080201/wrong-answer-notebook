import LoadingPlaceholder from "../../../shared/ui/LoadingPlaceholder";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { prefersCompactExamLayout } from "../services/examLayout";
import type { QuestionSolutionHotspot } from "../../../types";
import Dialog from "../../../shared/ui/Dialog";
import { validSolutionHotspot } from "../../solutions/solutionModel";
import "../../solutions/solutions.css";
import { getImageUrl } from "../../../api";
import "./OriginalPageExamReader.css";

interface Props {
  preferenceKey?: string;
  extraTools?: ReactNode;
  hotspots?: QuestionSolutionHotspot[];
  onOpenSolution?(key: string): void;
  questionLabels?: Record<string, string>;
  filenames: string[];
  selectedFilenames?: string[];
  currentFilename?: string;
  emptyMessage?: string;
  onSelectPages(filenames: string[]): void;
  onChangePage(filename: string): void;
}

function PageThumbnail({ filename, label }: { filename: string; label: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [preview, setPreview] = useState("");
  useEffect(() => {
    const element = anchor.current;
    if (!element) return;
    let current = true;
    let nearby = false;
    let pending = false;
    let retained = false;
    let expiry: number | undefined;
    const load = () => {
      if (pending || retained) return;
      pending = true;
      void invoke<string>("read_image_thumbnail", { filename }).then(url => {
        if (!current || !nearby) return;
        retained = Boolean(url);
        setPreview(url);
      }).catch(() => undefined).finally(() => { pending = false; });
    };
    if (typeof IntersectionObserver === "undefined") {
      nearby = true;
      load();
      return () => { current = false; };
    }
    const observer = new IntersectionObserver(entries => {
      nearby = entries.some(entry => entry.isIntersecting);
      window.clearTimeout(expiry);
      if (nearby) load();
      else if (retained) expiry = window.setTimeout(() => {
        retained = false;
        setPreview("");
      }, 15_000);
    }, { rootMargin: "48px" });
    observer.observe(element);
    return () => { current = false; window.clearTimeout(expiry); observer.disconnect(); };
  }, [filename]);
  return <span ref={anchor} className="original-page-thumbnail-preview">{preview && <img src={preview} alt={label} />}</span>;
}

const clampZoom = (zoom: number) => Math.min(2.5, Math.max(0.2, zoom));

type ZoomState = { mode: "width" | "page" | "manual"; value: number };
function initialZoomState(preferenceKey?: string): ZoomState {
  if (preferenceKey) {
    try {
      const stored = localStorage.getItem(preferenceKey);
      if (stored) {
        const value = JSON.parse(stored) as Partial<ZoomState>;
        if ((value.mode === "width" || value.mode === "page" || value.mode === "manual") && typeof value.value === "number" && Number.isFinite(value.value)) return { mode: value.mode, value: clampZoom(value.value) };
      }
    } catch { /* Use the readable width-fit default when stored view settings are unavailable. */ }
  }
  return { mode: preferenceKey || prefersCompactExamLayout() ? "width" : "page", value: 1 };
}

export default function OriginalPageExamReader({ preferenceKey, extraTools, filenames, selectedFilenames, currentFilename, emptyMessage, onSelectPages, onChangePage, hotspots = [], onOpenSolution, questionLabels = {} }: Props) {
  const toolsId = useId();
  const [toolsOpen, setToolsOpen] = useState(false);
  const [selectionOpen, setSelectionOpen] = useState(false);
  const desktop = isTauri();
  const [overlapChoices, setOverlapChoices] = useState<QuestionSolutionHotspot[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [zoomState, setZoomState] = useState<ZoomState>(() => initialZoomState(preferenceKey));
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const loadGeneration = useRef({ cancelled: false });
  const retryingImages = useRef(new Set<string>());
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [imageSize, setImageSize] = useState({ filename: "", width: 0, height: 0 });
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const selectedSet = useMemo(() => new Set(selectedFilenames ?? filenames), [filenames, selectedFilenames]);
  const visiblePages = useMemo(() => filenames.filter((filename) => selectedSet.has(filename)), [filenames, selectedSet]);
  const activeFilename = currentFilename === "" ? undefined : visiblePages.includes(currentFilename ?? "") ? currentFilename! : visiblePages[0];
  const requestedFiles = useMemo(() => desktop ? (activeFilename ? [activeFilename] : []) : filenames, [desktop, activeFilename, filenames]);
  const activeIndex = activeFilename === undefined ? -1 : visiblePages.indexOf(activeFilename);
  const fitWidth = Math.max(0, viewportSize.width);
  const fitHeight = Math.max(0, viewportSize.height);
  const activeImageSize = imageSize.filename === activeFilename ? imageSize : { width: 0, height: 0 };
  const pageWidth = activeImageSize.width && activeImageSize.height
    ? Math.min(fitWidth, fitHeight * activeImageSize.width / activeImageSize.height)
    : fitWidth;
  const displayWidth = zoomState.mode === "page" ? pageWidth : zoomState.mode === "width" ? fitWidth : fitWidth * zoomState.value;
  const zoom = fitWidth > 0 ? displayWidth / fitWidth : 1;
  const activeHotspots = onOpenSolution ? hotspots.filter(hotspot => validSolutionHotspot(hotspot) && hotspot.sourcePageImage === activeFilename && questionLabels[hotspot.questionKey]) : [];
  const openHotspot = (hotspot: QuestionSolutionHotspot) => {
    const displayHeight = activeImageSize.width ? displayWidth * activeImageSize.height / activeImageSize.width : 0;
    const nearby = activeHotspots.filter(other => Math.abs(other.x - hotspot.x) * displayWidth < 32 && Math.abs(other.y - hotspot.y) * displayHeight < 32);
    const unique = nearby.filter((other, index) => nearby.findIndex(item => item.questionKey === other.questionKey) === index);
    if (unique.length > 1) setOverlapChoices(unique); else onOpenSolution?.(hotspot.questionKey);
  };
  const displayedPercent = fitWidth > 0 ? Math.round(displayWidth / fitWidth * 100) : 100;
  const updateZoomState = (next: ZoomState) => {
    setZoomState(next);
    if (!preferenceKey) return;
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* Zoom still works when browser storage is unavailable. */ }
  };
  const changeZoom = (update: (value: number) => number) => updateZoomState({ mode: "manual", value: clampZoom(update(zoom)) });
  const [pageDirection, setPageDirection] = useState("forward");

  useEffect(() => {
    const generation = { cancelled: false };
    loadGeneration.current = generation;
    retryingImages.current.clear();
    const loadPages = async () => {
      const nextUrls: Record<string, string> = {};
      const nextFailures = new Set<string>();
      // Avoid starting hundreds of filesystem or blob reads together.
      const batchSize = 4;
      for (let offset = 0; offset < requestedFiles.length; offset += batchSize) {
        const batch = requestedFiles.slice(offset, offset + batchSize);
        const results = await Promise.allSettled(batch.map(filename => getImageUrl(filename)));
        if (generation.cancelled) return;
        results.forEach((result, index) => {
          const filename = batch[index];
          if (result.status === "fulfilled" && result.value?.trim()) nextUrls[filename] = result.value;
          else nextFailures.add(filename);
        });
      }
      setUrls(nextUrls);
      setFailedImages(nextFailures);
    };
    void loadPages();
    return () => { generation.cancelled = true; };
  }, [requestedFiles]);

  const retryImage = async (filename: string) => {
    if (retryingImages.current.has(filename)) return;
    retryingImages.current.add(filename);
    const generation = loadGeneration.current;
    setFailedImages(current => { const next = new Set(current); next.delete(filename); return next; });
    setUrls(current => { const next = { ...current }; delete next[filename]; return next; });
    try {
      const url = await getImageUrl(filename);
      if (!url?.trim()) throw new Error("원본 이미지가 없습니다.");
      if (!generation.cancelled) setUrls(current => ({ ...current, [filename]: url }));
    } catch {
      if (!generation.cancelled) setFailedImages(current => new Set(current).add(filename));
    } finally {
      if (!generation.cancelled) retryingImages.current.delete(filename);
    }
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(([entry]) => {
      // A temporarily hidden/collapsed parent must not erase a valid fitted
      // scale. The next usable measurement replaces it after layout settles.
      if (entry && entry.contentRect.width > 0 && entry.contentRect.height > 0) {
        setViewportSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (activeFilename && activeFilename !== currentFilename) onChangePage(activeFilename);
  }, [activeFilename, currentFilename, onChangePage]);

  useEffect(() => {
    viewportRef.current?.scrollTo({ left: 0, top: 0 });
  }, [activeFilename]);

  const go = (nextIndex: number) => {
    const next = visiblePages[nextIndex];
    if (next) {
      setPageDirection(nextIndex < activeIndex ? "backward" : "forward");
      onChangePage(next);
    }
  };
  const fitPage = () => updateZoomState({ ...zoomState, mode: "page" });
  const fitToWidth = () => updateZoomState({ ...zoomState, mode: "width" });

  if (!filenames.length) return <section className="original-page-empty" role="status"><h3>원본 문제지가 없습니다</h3><p>이 문제지에 페이지 전체 이미지가 연결되지 않았습니다. 문항 텍스트 보기로 계속 풀 수 있습니다.</p></section>;

  return <section className="original-page-reader" aria-label="원본 문제지 페이지 보기" onKeyDown={(event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing || (event.target instanceof Element && event.target.closest("button, input, textarea, select, summary, [contenteditable='true']"))) return;
    // At an enlarged scale the arrows pan the original image instead.
    const viewport = viewportRef.current;
    if (viewport && viewport.scrollWidth > viewport.clientWidth + 1) { event.stopPropagation(); return; }
    if (event.key === "ArrowLeft") { event.preventDefault(); event.stopPropagation(); go(activeIndex - 1); }
    if (event.key === "ArrowRight") { event.preventDefault(); event.stopPropagation(); go(activeIndex + 1); }
  }} onTouchStart={(event) => {
    touchStart.current = null;
    if (event.target instanceof Element && event.target.closest("button, input, textarea, select, summary, [role='checkbox'], [contenteditable='true']")) return;
    const point = event.touches[0];
    touchStart.current = point ? { x: point.clientX, y: point.clientY } : null;
  }} onTouchEnd={(event) => {
    const start = touchStart.current;
    touchStart.current = null;
    const point = event.changedTouches[0];
    if (!start || !point) return;
    const viewport = viewportRef.current;
    if (viewport && viewport.scrollWidth > viewport.clientWidth + 1) return;
    const dx = point.clientX - start.x;
    const dy = point.clientY - start.y;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) go(activeIndex + (dx < 0 ? 1 : -1));
  }} onTouchCancel={() => { touchStart.current = null; }}>
    <header className="original-page-toolbar">
      <button type="button" aria-label="이전 페이지" onClick={() => go(activeIndex - 1)} disabled={activeIndex <= 0}><span aria-hidden="true">← </span>이전 페이지</button>
      <strong aria-live="polite">{!visiblePages.length ? "페이지를 선택해 주세요" : activeIndex < 0 ? "현재 문항의 연결 페이지 없음" : `${activeIndex + 1} / ${visiblePages.length} 페이지`}</strong>
      <button type="button" aria-label="다음 페이지" onClick={() => go(activeIndex < 0 ? 0 : activeIndex + 1)} disabled={!visiblePages.length || activeIndex >= visiblePages.length - 1}>다음 페이지<span aria-hidden="true"> →</span></button>
      <button type="button" onClick={fitToWidth} aria-pressed={zoomState.mode === "width"}>너비 맞춤</button>
      <button type="button" aria-expanded={toolsOpen} aria-controls={toolsId} onClick={() => setToolsOpen(value => !value)}>보기·도구</button>
    </header>
    <div id={toolsId} className="original-page-settings" hidden={!toolsOpen}>
      <div className="original-page-zoom-tools" aria-label="페이지 확대 설정">
        <button type="button" onClick={() => changeZoom(value => value - 0.2)} disabled={zoom <= 0.2}>축소</button>
        <span aria-live="polite">{displayedPercent}%</span>
        <button type="button" onClick={() => changeZoom(value => value + 0.2)} disabled={zoom >= 2.5}>확대</button>
        <button type="button" onClick={fitPage} aria-pressed={zoomState.mode === "page"}>전체 맞춤</button>
        {extraTools}
      </div>
    <details className="original-page-selection" onToggle={event => setSelectionOpen(event.currentTarget.open)}>
      <summary>문제 페이지 선택 <span>{visiblePages.length} / {filenames.length}</span></summary>
      <p>문제지와 해설 페이지가 함께 들어 있다면 풀이에 사용할 문제 페이지만 선택하세요.</p>
      <div className="original-page-selection-actions"><button type="button" onClick={() => onSelectPages([...filenames])}>모두 선택</button><button type="button" onClick={() => onSelectPages([])}>모두 해제</button></div>
      <div className="original-page-thumbnails">
        {filenames.map((filename, index) => <label key={filename} className={selectedSet.has(filename) ? "is-selected" : ""}>
          <input type="checkbox" checked={selectedSet.has(filename)} onChange={(event) => {
            const next = new Set(selectedSet);
            if (event.target.checked) next.add(filename); else next.delete(filename);
            onSelectPages(filenames.filter((page) => next.has(page)));
          }} />
          <span>페이지 {index + 1}</span>
          {desktop ? toolsOpen && selectionOpen && <PageThumbnail filename={filename} label={`페이지 ${index + 1} 미리보기`} />
            : urls[filename] && <img src={urls[filename]} alt={`페이지 ${index + 1} 미리보기`} loading="lazy" />}
        </label>)}
      </div>
    </details>
    </div>
    <div ref={viewportRef} className={`original-page-viewport${zoomState.mode === "page" ? " original-page-viewport--fit-page" : ""}`} tabIndex={0} aria-label="원본 페이지. 좌우 방향키로 넘길 수 있습니다.">
      {!activeFilename ? <div className="original-page-no-selection" role="status"><h3>표시할 문제 페이지를 선택하세요</h3><p>{emptyMessage ?? "페이지 선택을 펼쳐 풀이에 사용할 페이지를 고르세요."}</p><button type="button" onClick={() => onSelectPages([...filenames])}>모든 페이지 표시</button></div> : failedImages.has(activeFilename) ? <div><p role="alert">이 페이지를 불러오지 못했습니다. 다른 페이지는 계속 볼 수 있습니다. 문항 텍스트 보기에서 계속 풀 수도 있습니다.</p><button type="button" onClick={() => void retryImage(activeFilename)}>이 페이지 다시 불러오기</button></div> : urls[activeFilename] ? <div key={activeFilename} className={`solution-hotspot-stage original-page-frame original-page-frame--${pageDirection}`} style={{ width: `${displayWidth}px` }}><img className="original-page-image" src={urls[activeFilename]} alt={`원본 문제지 페이지 ${filenames.indexOf(activeFilename) + 1}`} draggable={false} style={{ width: `${displayWidth}px` }} onLoad={(event) => setImageSize({ filename: activeFilename, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} onError={() => setFailedImages(current => new Set(current).add(activeFilename))} />{activeHotspots.map(hotspot => <button type="button" key={hotspot.id} data-solution-question-key={hotspot.questionKey} className="solution-hotspot solution-hotspot--manual" style={{ left: `${hotspot.x * 100}%`, top: `${hotspot.y * 100}%` }} aria-label={`${questionLabels[hotspot.questionKey]}번 정답·해설 열기`} onPointerDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); openHotspot(hotspot); }} />)}</div> : <LoadingPlaceholder layout="page" message="원본 페이지를 불러오는 중…" />}
    </div>
    <Dialog open={overlapChoices.length > 0} onClose={() => setOverlapChoices([])} title="열 문항의 해설을 선택하세요">{overlapChoices.map(hotspot => <button type="button" key={hotspot.id} onClick={() => { setOverlapChoices([]); onOpenSolution?.(hotspot.questionKey); }}>{questionLabels[hotspot.questionKey]}번 정답·해설</button>)}</Dialog>
  </section>;
}
