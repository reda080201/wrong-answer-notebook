import { Children, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { paginatePaper, PAPER_WIDTH, PAPER_PADDING, PAPER_COLUMN_WIDTH, type PaperNavigationMode, type PaperPageItem } from "./paperPagination";
import "./ExamPaperCompositor.css";

export type ExamPaperLayout = "auto" | "single" | "columns";
export interface ExamPaperItem extends PaperPageItem { node: ReactNode }
interface Props {
  enabled: boolean; children?: ReactNode; items?: ExamPaperItem[]; layout?: ExamPaperLayout;
  navigation?: PaperNavigationMode; title?: string; subject?: string; minutes?: number;
  showHeader?: boolean; showPageNumbers?: boolean;
  measurementKey?: string;
  windowHorizontalPages?: boolean;
  windowVerticalPages?: boolean;
  currentQuestionNumber?: string; onQuestionChange?(number: string): void;
}
const INTERACTIVE_PAPER_TARGETS = "button, a[href], input, textarea, select, summary, [contenteditable], [role='button'], [role='radio'], [role='checkbox'], [role='option'], [role='listbox'], [role='menu'], [role='dialog']";

export function isInteractivePaperTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(INTERACTIVE_PAPER_TARGETS));
}

export function ownsPresentationNavigation(paperPresentation?: "a4" | "two-question", paperNavigation?: PaperNavigationMode): boolean {
  return paperPresentation === "two-question" || paperNavigation === "horizontal-pages";
}
export default function ExamPaperCompositor({ enabled, children, items: suppliedItems, layout = "columns", navigation = "vertical-pages", title = "문제지", subject, minutes, showHeader = true, showPageNumbers = true, currentQuestionNumber, onQuestionChange, measurementKey, windowHorizontalPages = false, windowVerticalPages = false }: Props) {
  const items = useMemo<ExamPaperItem[]>(() => suppliedItems ?? Children.toArray(children).map((node, index) => ({ id: `item-${index}`, node })), [children, suppliedItems]);
  const root = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [measurements, setMeasurements] = useState(() => ({ key: "", narrow: new Map<string, number>(), wide: new Map<string, number>() }));
  const measurementSnapshot = useRef(measurements);
  const synchronizeObservedItems = useRef<(() => void) | null>(null);
  const lastNavigation = useRef<string | null>(null);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const number = currentQuestionNumber ?? selected ?? items[0]?.questionNumber ?? items[0]?.id;
  const structuralMeasurementKey = measurementKey ?? items.map(item => `${item.id}:${item.questionNumber ?? ""}:${item.groupId ?? ""}`).join("|");
  const measurementVersion = JSON.stringify([layout, structuralMeasurementKey]);
  const pages = useMemo(() => paginatePaper(items, measurements.narrow, measurements.wide, layout === "single" ? 1 : 2, showHeader ? 108 : 0), [items, measurements, layout, showHeader]);
  const pageIndex = Math.max(0, pages.findIndex(page => page.questionNumbers.includes(number ?? "")));
  const [pageWindow, setPageWindow] = useState<{ key: string; visible: Set<string>; heights: Map<string, number> }>();
  const [focusedPage, setFocusedPage] = useState<string>();
  const [printing, setPrinting] = useState(false);
  const vertical = enabled && windowVerticalPages && navigation === "vertical-pages";
  const measured = measurements.key === measurementVersion && measurements.narrow.size === items.length;
  const pageKey = JSON.stringify([measurementVersion, pages.map(page => [page.id, page.questionNumbers])]);
  const currentWindow = measured && pageWindow?.key === pageKey ? pageWindow : undefined;
  useLayoutEffect(() => {
    const container = root.current;
    if (!vertical || !measured || !container || typeof IntersectionObserver === "undefined") return;
    const sections = container.querySelectorAll<HTMLElement>("[data-paper-window-page]");
    const heights = new Map<string, number>();
    const track = (section: HTMLElement) => {
      const id = section.dataset.paperWindowPage!;
      if (section.dataset.paperWindowPlaceholder !== undefined) return false;
      const height = section.offsetHeight;
      if (height <= 0 || height === heights.get(id)) return false;
      heights.set(id, height);
      return true;
    };
    sections.forEach(track);
    let scrollRoot: HTMLElement | null = container.parentElement;
    while (scrollRoot && !/^(auto|scroll)$/.test(getComputedStyle(scrollRoot).overflowY)) scrollRoot = scrollRoot.parentElement;
    const nearby = new Set<string>();
    let hasIntersection = false;
    const publish = () => {
      const next = { key: pageKey, visible: new Set(nearby), heights: new Map(heights) };
      setPageWindow(previous => previous?.key === next.key
        && previous.visible.size === next.visible.size
        && previous.heights.size === next.heights.size
        && [...next.visible].every(id => previous.visible.has(id))
        && [...next.heights].every(([id, height]) => previous.heights.get(id) === height)
        ? previous : next);
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const section = entry.target as HTMLElement;
        track(section);
        const id = section.dataset.paperWindowPage!;
        if (entry.isIntersecting) nearby.add(id);
        else nearby.delete(id);
      }
      hasIntersection = true;
      publish();
    }, { root: scrollRoot, rootMargin: "700px 0px" });
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(entries => {
      let changed = false;
      for (const { target } of entries) {
        if (track(target as HTMLElement)) changed = true;
      }
      if (hasIntersection && changed) publish();
    });
    sections.forEach(section => { observer.observe(section); resize?.observe(section); });
    return () => { observer.disconnect(); resize?.disconnect(); };
  }, [vertical, measured, pageKey]);
  useEffect(() => {
    if (!vertical && !windowHorizontalPages) return;
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => { window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, [vertical, windowHorizontalPages]);
  useLayoutEffect(() => {
    const container = root.current;
    if (!enabled || !container) return;
    let cancelled = false, frame = 0, measuredReady = false;
    const liveSizes = new Map<string, Map<number, number>>();
    const markReady = (ready: boolean): void => {
      // Image intrinsic size can change before its load/ResizeObserver callback.
      // A committed model must cover the currently visible canonical boxes.
      if (ready && [...container.querySelectorAll<HTMLElement>("[data-paper-item]:not([data-paper-window-empty])")].some(item => !item.closest("[hidden]") && item.offsetHeight > Number(item.dataset.paperMeasuredHeight ?? 0) + 1)) {
        schedule();
        return;
      }
      container.dataset.paperLayoutState = ready ? "ready" : "pending";
      container.setAttribute("aria-busy", String(!ready));
    };
    // DOM clones do not mount another React editor, image subscription, or target ID.
    const measure = () => {
      if (cancelled || (vertical && container.ownerDocument.visibilityState === "hidden")) return;
      const previous = measurementSnapshot.current;
      const sameStructure = previous.key === measurementVersion;
      const next = {
        key: measurementVersion,
        narrow: new Map(sameStructure ? previous.narrow : undefined),
        wide: new Map(sameStructure ? previous.wide : undefined),
      };
      const host = container.ownerDocument.createElement("div");
      host.className = "exam-paper-measure";
      host.inert = true;
      host.setAttribute("aria-hidden", "true");
      const samples: Array<{ id: string; item: HTMLElement; clone: HTMLElement; mediaPending: boolean }> = [];
      for (const item of container.querySelectorAll<HTMLElement>("[data-paper-item]:not([data-paper-window-empty])")) {
        const id = item.dataset.paperItem!;
        const width = item.offsetWidth;
        const height = item.offsetHeight;
        // Vertical page remounts can reuse both widths when the live box still
        // has the measured size. Media and font events invalidate this sample.
        if (vertical && sameStructure && width > 0 && height > 0
          && height <= Number(item.dataset.paperMeasuredHeight ?? 0) + 1
          && liveSizes.get(id)?.get(width) === height) continue;
        const clone = item.cloneNode(true) as HTMLElement;
        clone.removeAttribute("data-paper-item");
        for (const element of [clone, ...clone.querySelectorAll<HTMLElement>("*")]) {
          element.removeAttribute("id"); element.removeAttribute("autofocus"); element.removeAttribute("name"); element.removeAttribute("aria-current");
        }
        // Offscreen lazy clones do not decode reliably, even when the visible
        // image has loaded. Reserve the source's intrinsic ratio without
        // changing the original, requesting more decodes, or overriding sizing CSS.
        const originalImages = item.querySelectorAll<HTMLImageElement>("img");
        const mediaPending = Boolean(item.querySelector('[data-image-loading="true"]')) || [...originalImages].some(image => !image.complete);
        clone.querySelectorAll<HTMLImageElement>("img").forEach((image, index) => {
          const source = originalImages[index];
          if (!source?.complete || !source.naturalWidth || !source.naturalHeight) return;
          const ratio = source.naturalWidth / source.naturalHeight;
          if (!image.hasAttribute("width")) image.setAttribute("width", String(image.hasAttribute("height") ? Math.round(Number(image.getAttribute("height")) * ratio) : source.naturalWidth));
          if (!image.hasAttribute("height")) image.setAttribute("height", String(Math.round(Number(image.getAttribute("width")) / ratio)));
        });
        samples.push({ id, item, clone, mediaPending });
        host.append(clone);
        if (vertical && width > 0 && height > 0 && !mediaPending) {
          const known = liveSizes.get(id) ?? new Map<number, number>();
          if (known.has(width)) known.clear();
          known.set(width, height);
          liveSizes.set(id, known);
        }
      }
      // Batch writes before reads: two width/layout phases, rather than forcing
      // two layouts per item. Each clone remains an independent item box.
      if (samples.length) {
        container.append(host);
        for (const [kind, width] of [["narrow", layout === "single" ? PAPER_WIDTH - 2 * PAPER_PADDING : PAPER_COLUMN_WIDTH], ["wide", PAPER_WIDTH - 2 * PAPER_PADDING]] as const) {
          host.style.width = `${width}px`;
          for (const { id, item, clone, mediaPending } of samples) {
            const cloneHeight = clone.offsetHeight || Math.ceil(clone.getBoundingClientRect().height);
            const height = !item.closest("[hidden]") && Math.abs(item.offsetWidth - width) <= 1 ? Math.max(cloneHeight, item.offsetHeight) : cloneHeight;
            // Remounted URL placeholders must not undo a decoded measurement.
            // Resolved content, including error content, can shrink normally.
            next[kind].set(id, mediaPending ? Math.max(height, previous[kind].get(id) ?? 0) : height);
          }
        }
        host.remove();
      }
      // Unrequested offscreen lazy images remain progressive. Their load/error
      // events remeasure the current nodes rather than keeping the whole paper busy.
      const visiblePlaceholder = [...container.querySelectorAll('[data-paper-item] [data-image-loading="true"]')].some(element => !element.closest("[hidden]"));
      const ready = !visiblePlaceholder && container.ownerDocument.fonts?.status !== "loading" && [...container.querySelectorAll<HTMLImageElement>("[data-paper-item] img")].every(image => image.complete || image.loading === "lazy");
      const unchanged = sameStructure && (["narrow", "wide"] as const).every(key => previous[key].size === next[key].size && [...next[key]].every(([id, height]) => previous[key].get(id) === height));
      measuredReady = ready;
      if (unchanged) markReady(ready);
      else {
        // Publish readiness after React commits the pages for these measurements.
        measurementSnapshot.current = next;
        setMeasurements(next);
      }
    };
    const schedule = (): void => {
      if (cancelled) return;
      measuredReady = false;
      markReady(false);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    let observed = new Set<Element>();
    const synchronize = () => {
      const current = new Set(container.querySelectorAll<HTMLElement>("[data-paper-item]:not([data-paper-window-empty])"));
      if (current.size === observed.size && [...current].every(element => observed.has(element))) { markReady(measuredReady); return; }
      // Pagination can move React items to a different page/column, replacing
      // their DOM nodes. Watching the removed nodes misses later font/image growth.
      observer?.disconnect();
      observed = current;
      current.forEach(element => observer?.observe(element));
      schedule();
    };
    synchronizeObservedItems.current = synchronize;
    synchronize();
    // Resolution/error can replace a placeholder without changing its height.
    // Ignore our detached measurement hosts to avoid observing our own clones.
    const markerChanged = (node: Node) => node instanceof Element && !node.matches(".exam-paper-measure") && (node.matches('[data-image-loading="true"]') || Boolean(node.querySelector('[data-image-loading="true"]')));
    const invalidateItem = (target: EventTarget | null) => {
      const id = target instanceof Element ? target.closest<HTMLElement>("[data-paper-item]")?.dataset.paperItem : undefined;
      if (id) liveSizes.delete(id);
      schedule();
    };
    const mediaChanged = (event: Event) => invalidateItem(event.target);
    const mediaObserver = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(records => {
      for (const record of records) {
        if (!(record.target instanceof Element && record.target.closest(".exam-paper-measure")) && [...record.addedNodes, ...record.removedNodes].some(markerChanged)) invalidateItem(record.target);
      }
    });
    mediaObserver?.observe(container, { subtree: true, childList: true });
    container.addEventListener("load", mediaChanged, true);
    container.addEventListener("error", mediaChanged, true);
    const fonts = container.ownerDocument.fonts;
    const fontsChanged = () => { liveSizes.clear(); schedule(); };
    fonts?.addEventListener("loading", fontsChanged);
    fonts?.addEventListener("loadingdone", fontsChanged);
    fonts?.addEventListener("loadingerror", fontsChanged);
    container.ownerDocument.addEventListener("visibilitychange", schedule);
    void fonts?.ready.then(schedule);
    return () => {
      cancelled = true; cancelAnimationFrame(frame); observer?.disconnect(); mediaObserver?.disconnect();
      if (synchronizeObservedItems.current === synchronize) synchronizeObservedItems.current = null;
      container.removeEventListener("load", mediaChanged, true);
      container.removeEventListener("error", mediaChanged, true);
      fonts?.removeEventListener("loading", fontsChanged);
      fonts?.removeEventListener("loadingdone", fontsChanged);
      fonts?.removeEventListener("loadingerror", fontsChanged);
      container.ownerDocument.removeEventListener("visibilitychange", schedule);
    };
  }, [enabled, layout, measurementVersion, vertical]);
  // Rebind after every React commit, including commits caused by new measurements.
  useLayoutEffect(() => { synchronizeObservedItems.current?.(); });
  useLayoutEffect(() => {
    const container = root.current;
    if (!container || !enabled) return;
    const resize = () => container.style.setProperty("--paper-scale", String(Math.min(1.25, Math.max(0.25, container.clientWidth / PAPER_WIDTH))));
    resize();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(resize);
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    const key = `${navigation}:${number}`;
    if (lastNavigation.current === key) return;
    const initial = lastNavigation.current === null;
    lastNavigation.current = key;
    if (initial && number === (items[0]?.questionNumber ?? items[0]?.id)) return;
    const frame = requestAnimationFrame(() => {
      const item = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-paper-number]") ?? []).find(element => element.dataset.paperNumber === number);
      if (!item) return;
      item.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (document.activeElement === document.body) item.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [enabled, number, navigation, pageIndex, items]);
  const go = (index: number) => {
    if (index < 0 || index >= pages.length) return;
    const next = pages[index].questionNumbers[0];
    if (!next) return;
    setSelected(next); onQuestionChange?.(next);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-paper-page="${index + 1}"]`)?.scrollIntoView({ block: "start" }));
  };
  const controls = (position: string) => <nav className="exam-paper-pager__navigation" aria-label={`시험지 페이지 ${position} 이동`}><button type="button" onClick={() => go(pageIndex - 1)} disabled={pageIndex === 0}>이전 페이지</button><span aria-live="polite">{pageIndex + 1} / {pages.length}</span><button type="button" onClick={() => go(pageIndex + 1)} disabled={pageIndex === pages.length - 1}>다음 페이지</button></nav>;
  if (!enabled) return <>{items.map(item => <div key={item.id}>{item.node}</div>)}</>;
  const byId = new Map(items.map(item => [item.id, item]));
  const horizontalWindow = windowHorizontalPages && navigation === "horizontal-pages" && measured && !printing;
  return <div ref={root} className={`exam-paper-reader exam-paper-reader--${navigation}`} data-layout={layout} data-paper-layout-state="pending"
    onKeyDown={event => {
      if (navigation !== "horizontal-pages" || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || isInteractivePaperTarget(event.target)) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); event.stopPropagation(); go(pageIndex + (event.key === "ArrowLeft" ? -1 : 1)); }
    }}
    onTouchStart={event => { touch.current = null; if (navigation === "horizontal-pages" && !isInteractivePaperTarget(event.target)) touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }; }}
    onTouchEnd={event => { const start = touch.current; touch.current = null; if (!start || navigation !== "horizontal-pages" || isInteractivePaperTarget(event.target)) return; const dx = event.changedTouches[0].clientX - start.x, dy = event.changedTouches[0].clientY - start.y; if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) go(pageIndex + (dx < 0 ? 1 : -1)); }}>
    {navigation === "horizontal-pages" && controls("상단")}
    <div className="exam-paper-compositor">
      {pages.map((page, index) => {
        const height = currentWindow?.heights.get(page.id);
        const placeholder = vertical && !printing && currentWindow && height !== undefined
          && !currentWindow.visible.has(page.id) && Math.abs(index - pageIndex) > 1 && focusedPage !== page.id;
        const empty = Boolean(placeholder || (horizontalWindow && Math.abs(index - pageIndex) > 1));
        return <section key={page.id} className={`exam-paper-page${page.oversized ? " exam-paper-page--oversized" : ""}${page.fullWidth ? " exam-paper-page--full" : ""}`} data-paper-page={index + 1}
          data-paper-window-page={vertical ? page.id : undefined} data-paper-window-placeholder={placeholder ? "" : undefined}
          style={placeholder ? { minHeight: height } : undefined}
          onFocusCapture={vertical ? () => setFocusedPage(page.id) : undefined}
          onBlurCapture={vertical ? event => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocusedPage(undefined);
          } : undefined}
          hidden={navigation === "horizontal-pages" && index !== pageIndex} aria-label={`시험지 ${index + 1}페이지`}>
        {showHeader && index === 0 && <header className="exam-paper-title"><p>{subject || "시험"} 영역 · {items.length}문항{minutes ? ` · ${minutes}분` : ""}</p><h2>{title}</h2><div>성명 __________ 수험번호 __________</div></header>}
        <div className="exam-paper-page__columns" style={{ gridTemplateColumns: page.columns.length === 2 ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)" }}>
          {page.columns.map((column, columnIndex) => <div key={columnIndex} className="exam-paper-page__column">{column?.items.map(item => {
            const height = (page.fullWidth ? measurements.wide : measurements.narrow).get(item.id);
            return <div key={item.id} tabIndex={-1} data-paper-window-empty={empty ? "" : undefined} style={placeholder ? { minHeight: height } : undefined} data-paper-item={item.id} data-paper-number={item.questionNumber ?? item.id} aria-current={(item.questionNumber ?? item.id) === number ? "step" : undefined} className="exam-paper-page__item" data-paper-measured-height={height} onFocus={() => { setSelected(item.questionNumber ?? item.id); onQuestionChange?.(item.questionNumber ?? item.id); }}>{empty ? null : byId.get(item.id)?.node}</div>;
          })}</div>)}
        </div>{showPageNumbers && <footer className="exam-paper-page__number">{index + 1} / {pages.length}</footer>}
      </section>; })}
    </div>{navigation === "horizontal-pages" && controls("하단")}
  </div>;
}
