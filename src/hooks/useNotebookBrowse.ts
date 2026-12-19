import { useEffect, useMemo, useRef, useState } from "react";
import { getStorageBackend, type NotebookBrowseOptions, type NotebookBrowsePage, type NotebookEntryPreview } from "../services/storageBackend";
import type { EntryKind } from "../types";

const PAGE_SIZE = 30;

export function useNotebookBrowse(enabled: boolean, section: EntryKind, subject: string | null, selectedId: string | null, revision = 0, options?: NotebookBrowseOptions) {
  const search = options?.search ?? "";
  const status = options?.status ?? "all";
  const sort = options?.sort ?? "date-desc";
  const difficulty = options?.difficulty ?? "all";
  const query = useMemo(() => ({ search, status, sort, difficulty }), [search, status, sort, difficulty]);
  const key = JSON.stringify([section, subject, revision, query]);
  const [page, setPage] = useState<{ key: string; data: NotebookBrowsePage }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const [version, setVersion] = useState(0);
  const [pagingView, setPagingView] = useState<{ key: string; version: number }>();
  const [preview, setPreview] = useState<{ id: string; revision: number; data: NotebookEntryPreview | null }>();
  const previewKey = enabled ? selectedId : null;
  const activeQuery = useRef<AbortController | null>(null);
  const paging = useRef<AbortSignal | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const load = getStorageBackend().browseNotebookEntries;
    if (!load) return;
    const controller = new AbortController();
    activeQuery.current = controller;
    const timer = window.setTimeout(() => {
      void load(section, subject, 0, PAGE_SIZE, query).then(
        data => {
          if (!controller.signal.aborted) {
            setPage({ key, data });
            setFailure(previous => previous?.key === key ? undefined : previous);
            setPagingView(undefined);
          }
        },
        cause => { if (!controller.signal.aborted) setFailure({ key, message: String(cause) }); },
      );
    }, search.trim() ? 180 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [enabled, key, section, subject, version, query, search]);

  useEffect(() => {
    if (!previewKey) return;
    const load = getStorageBackend().previewNotebookEntry;
    if (!load) return;
    let request = 0;
    const refresh = () => {
      const latest = ++request;
      void load(previewKey).then(
        data => { if (latest === request) setPreview({ id: previewKey, revision, data }); },
        () => { if (latest === request) setPreview({ id: previewKey, revision, data: null }); },
      );
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { request += 1; window.removeEventListener("focus", refresh); };
  }, [previewKey, revision]);

  const current = page?.key === key ? page.data : undefined;
  const error = failure?.key === key ? failure.message : undefined;
  const retry = () => {
    setPage(undefined);
    setFailure(undefined);
    setVersion(n => n + 1);
  };
  const loadMore = async () => {
    const load = getStorageBackend().browseNotebookEntries;
    const request = activeQuery.current?.signal;
    if (!enabled || !load || !current || current.items.length >= current.total || !request || request.aborted || paging.current === request) return;
    paging.current = request;
    setPagingView({ key, version });
    try {
      const next = await load(section, subject, current.items.length, PAGE_SIZE, query);
      if (request.aborted) return;
      if (next.revision !== current.revision) {
        retry();
      } else {
        setPage({ key, data: { ...next, items: [...current.items, ...next.items] } });
        setFailure(undefined);
      }
    } catch (cause) {
      if (!request.aborted) setFailure({ key, message: String(cause) });
    } finally {
      if (paging.current === request) {
        paging.current = null;
        setPagingView(undefined);
      }
    }
  };
  return {
    page: current,
    error,
    retry,
    loadMore,
    loadingMore: pagingView?.key === key && pagingView.version === version,
    preview: previewKey && preview?.id === previewKey && preview.revision === revision ? preview.data : undefined,
  };
}
