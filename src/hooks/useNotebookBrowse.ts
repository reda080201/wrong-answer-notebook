import { useEffect, useRef, useState } from "react";
import { getStorageBackend, type NotebookBrowsePage, type NotebookEntryPreview } from "../services/storageBackend";
import type { EntryKind } from "../types";

const PAGE_SIZE = 30;

export function useNotebookBrowse(enabled: boolean, section: EntryKind, subject: string | null, selectedId: string | null) {
  const key = JSON.stringify([section, subject]);
  const [page, setPage] = useState<{ key: string; data: NotebookBrowsePage }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const [version, setVersion] = useState(0);
  const [pagingView, setPagingView] = useState<{ key: string; version: number }>();
  const [preview, setPreview] = useState<{ id: string; data: NotebookEntryPreview | null }>();
  const previewKey = enabled ? selectedId : null;
  const activeQuery = useRef<AbortController | null>(null);
  const paging = useRef<AbortSignal | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const load = getStorageBackend().browseNotebookEntries;
    if (!load) return;
    const controller = new AbortController();
    activeQuery.current = controller;
    void load(section, subject, 0, PAGE_SIZE).then(
      data => {
        if (!controller.signal.aborted) {
          setPage({ key, data });
          setPagingView(undefined);
        }
      },
      cause => { if (!controller.signal.aborted) setFailure({ key, message: String(cause) }); },
    );
    return () => controller.abort();
  }, [enabled, key, section, subject, version]);

  useEffect(() => {
    if (!previewKey) return;
    const load = getStorageBackend().previewNotebookEntry;
    if (!load) return;
    let obsolete = false;
    const refresh = () => {
      void load(previewKey).then(
        data => { if (!obsolete) setPreview({ id: previewKey, data }); },
        () => { if (!obsolete) setPreview({ id: previewKey, data: null }); },
      );
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { obsolete = true; window.removeEventListener("focus", refresh); };
  }, [previewKey]);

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
      const next = await load(section, subject, current.items.length, PAGE_SIZE);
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
    preview: previewKey && preview?.id === previewKey ? preview.data : undefined,
  };
}
