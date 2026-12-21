import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { normalizeLearningResourceClassification, type LibraryResourceEntry } from "../../../utils/libraryClassification";
import { normalizeProblemSource } from "../../../utils/problemSource";

interface Page { items: LibraryResourceEntry[]; revision: string }
interface Result { entries: LibraryResourceEntry[]; error?: string }
const EMPTY: LibraryResourceEntry[] = [];

export function useLibraryMetadata(enabled: boolean, revision: number) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    const load = async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const entries: LibraryResourceEntry[] = [];
        let expected: string | undefined;
        for (let offset = 0; !abort.signal.aborted; offset += 100) {
          const page = await invoke<Page>("list_library_metadata", { offset });
          if (abort.signal.aborted) return;
          expected ??= page.revision;
          if (expected !== page.revision) break;
          entries.push(...page.items.map(item => ({
            ...item,
            tags: Array.isArray(item.tags) ? item.tags.filter(tag => typeof tag === "string") : [],
            libraryFavorite: Boolean(item.libraryFavorite),
            resourceClassification: normalizeLearningResourceClassification(item.resourceClassification),
            problemSource: normalizeProblemSource(item.problemSource),
          })));
          if (page.items.length < 100) {
            setResult({ entries });
            return;
          }
        }
        if (abort.signal.aborted) return;
      }
      throw new Error("보관함이 변경되었습니다. 목록을 다시 불러와 주세요.");
    };
    void load().catch(error => {
      if (!abort.signal.aborted) setResult(previous => ({ entries: previous?.entries ?? [], error: String(error) }));
    });
    return () => { abort.abort(); };
  }, [enabled, retry, revision]);

  useEffect(() => {
    if (enabled) return;
    const timer = window.setTimeout(() => setResult(undefined), 0);
    return () => window.clearTimeout(timer);
  }, [enabled]);

  return { entries: enabled ? result?.entries ?? EMPTY : EMPTY, loading: enabled && !result, error: enabled ? result?.error : undefined,
    retry: () => { setResult(undefined); setRetry(value => value + 1); } };
}
