import { useCallback, useEffect, useRef } from "react";

export type NavigationDestination = "section" | "learning_hub" | "question_bank" | "library";

export interface NavigationSnapshot {
  destination: NavigationDestination;
  section: string;
  selectedId: string | null;
  search: string;
  subjectFilter: string | null;
  listFilter: string;
  sortKey: string;
  difficultyScoreFilter: string;
  scrollTop?: Record<string, number>;
}

interface Options {
  snapshot: NavigationSnapshot;
  restore(snapshot: NavigationSnapshot): void;
  canRestore?(snapshot: NavigationSnapshot): boolean | Promise<boolean>;
}

const HISTORY_KEY = "wrong-answer-navigation";
const INDEX_KEY = "wrong-answer-navigation-index";

/** Browser and Tauri WebView history stays session-only and never touches entries/settings. */
export function useNavigationHistory({ snapshot, restore, canRestore }: Options) {
  const firstRef = useRef(true);
  const currentIndex = useRef(0);
  const traversal = useRef(0);
  const scrollContainers = useRef(new Map<string, { element: HTMLElement; cleanup: () => void }>());
  const pendingScroll = useRef<Record<string, number>>({});
  const latestSnapshot = useRef(snapshot);
  useEffect(() => {
    latestSnapshot.current = snapshot;
  }, [snapshot]);

  const withScroll = useCallback((): NavigationSnapshot => ({
    ...latestSnapshot.current,
    scrollTop: {
      ...Object.fromEntries([...scrollContainers.current.entries()].map(([key, value]) => [key, value.element.scrollTop])),
      ...pendingScroll.current,
    },
  }), []);

  const snapshotKey = JSON.stringify(snapshot);
  useEffect(() => {
    const next = withScroll();
    const state = window.history.state;
    if (!firstRef.current && state?.[INDEX_KEY] !== currentIndex.current) return;
    const previous = state?.[HISTORY_KEY] as NavigationSnapshot | undefined;
    const sameScreen = previous?.destination === next.destination && previous.section === next.section && previous.selectedId === next.selectedId;
    if (firstRef.current || sameScreen) {
      if (firstRef.current) currentIndex.current = state?.[INDEX_KEY] ?? 0;
      firstRef.current = false;
      window.history.replaceState({ ...state, [HISTORY_KEY]: next, [INDEX_KEY]: currentIndex.current }, "");
    } else {
      currentIndex.current += 1;
      window.history.pushState({ [HISTORY_KEY]: next, [INDEX_KEY]: currentIndex.current }, "");
    }
  }, [snapshotKey, withScroll]);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const value = event.state?.[HISTORY_KEY] as NavigationSnapshot | undefined;
      const index = event.state?.[INDEX_KEY] as number | undefined;
      const request = ++traversal.current;
      if (!value) return;
      if (index === currentIndex.current) return;
      const complete = (allowed: boolean) => {
        if (request !== traversal.current) return;
        if (!allowed) {
          // A popstate arrives after the browser moved. Return to the visible screen's entry.
          if (index !== undefined) window.history.go(currentIndex.current - index);
          return;
        }
        if (index !== undefined) currentIndex.current = index;
        pendingScroll.current = value.scrollTop ?? {};
        restore(value);
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
          if (request !== traversal.current) return;
          for (const [key, top] of Object.entries(pendingScroll.current)) {
            const container = scrollContainers.current.get(key);
            if (container) {
              container.element.scrollTop = top;
              delete pendingScroll.current[key];
            }
          }
        }));
      };
      const allowed = canRestore?.(value) ?? true;
      if (typeof allowed === "boolean") complete(allowed);
      else void allowed.then(complete, () => complete(false));
    };
    const onHashChange = () => {
      const state = window.history.state;
      if (state?.[INDEX_KEY] !== undefined) return;
      // An in-page anchor creates a history entry without application state.
      currentIndex.current += 1;
      window.history.replaceState({ ...state, [HISTORY_KEY]: withScroll(), [INDEX_KEY]: currentIndex.current }, "");
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [canRestore, restore, withScroll]);

  const registerScrollRestoration = useCallback((key: string, element: HTMLElement | null) => {
    if (!element) {
      scrollContainers.current.get(key)?.cleanup();
      return () => undefined;
    }
    scrollContainers.current.get(key)?.cleanup();
    const onScroll = () => {
      if (key in pendingScroll.current) return;
      const historyState = window.history.state;
      if (historyState?.[INDEX_KEY] !== currentIndex.current) return;
      const state = historyState[HISTORY_KEY] as NavigationSnapshot | undefined;
      if (!state) return;
      window.history.replaceState({ ...historyState, [HISTORY_KEY]: {
        ...state,
        scrollTop: { ...(state.scrollTop ?? {}), [key]: element.scrollTop },
      } }, "");
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    const cleanup = () => {
      element.removeEventListener("scroll", onScroll);
      if (scrollContainers.current.get(key)?.element === element) scrollContainers.current.delete(key);
    };
    scrollContainers.current.set(key, { element, cleanup });
    const savedTop = pendingScroll.current[key];
    if (typeof savedTop === "number") {
      window.requestAnimationFrame(() => {
        element.scrollTop = savedTop;
        delete pendingScroll.current[key];
      });
    }
    return cleanup;
  }, []);

  const scrollRef = useCallback((key: string) => (element: HTMLElement | null) => {
    registerScrollRestoration(key, element);
  }, [registerScrollRestoration]);

  return { registerScrollRestoration, scrollRef };
}
