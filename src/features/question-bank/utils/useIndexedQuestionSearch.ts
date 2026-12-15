import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { initials, parseSearchQuery } from "../../../utils/search";
import type { QuestionBankItem } from "../model/questionBankTypes";
import { questionBankSearchCandidate } from "./filterQuestionBankItems";

// The native backend keeps one index. The weak reference lets an obsolete dataset be collected.
let currentIndex: { items: WeakRef<QuestionBankItem[]>; generation: Promise<string> } | undefined;

function ensureIndex(items: QuestionBankItem[]) {
  if (currentIndex?.items.deref() === items) return currentIndex.generation;
  const generation = uuidv4();
  const fields = items.flatMap(item =>
    Object.entries(questionBankSearchCandidate(item).fields).flatMap(([field, values]) =>
      (typeof values === "string" ? [values] : values ?? []).filter(Boolean).map(value => ({
        id: item.id, field, text: value.toLocaleLowerCase("ko-KR"), initials: initials(value).toLocaleLowerCase("ko-KR"),
      })),
    ),
  );
  const build = invoke("build_question_search_index", { generation, fields }).then(() => generation);
  currentIndex = { items: new WeakRef(items), generation: build };
  void build.catch(() => {
    if (currentIndex?.generation === build) currentIndex = undefined;
  });
  return build;
}

interface SearchResult {
  items: WeakRef<QuestionBankItem[]>;
  search: string;
  ids?: Set<string>;
}

export function useIndexedQuestionSearch(items: QuestionBankItem[], search: string) {
  const [result, setResult] = useState<SearchResult>();
  const query = search.trim();
  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      let ids: string[] | null = null;
      if (items.length && isTauri()) {
        const groups = parseSearchQuery(query).groups.map(group => group.map(({ value, field }) => ({
          field, value: value.toLocaleLowerCase("ko-KR"),
        })));
        if (groups.length) {
          try {
            const generation = await ensureIndex(items);
            if (cancelled) return;
            ids = await invoke<string[] | null>("query_question_search_index", { generation, groups });
          } catch {
            // If the index is unavailable, apply the same query locally.
          }
        }
      }
      if (!cancelled) setResult({ items: new WeakRef(items), search: query, ids: ids ? new Set(ids) : undefined });
    }, 200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [items, query]);

  const last = query && result?.items.deref() === items ? result : undefined;
  return { search: last?.search ?? "", ids: last?.ids, pending: Boolean(query && last?.search !== query) };
}
