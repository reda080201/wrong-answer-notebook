import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { initials, parseSearchQuery } from "../../../utils/search";
import type { QuestionBankItem } from "../model/questionBankTypes";
import { questionBankSearchCandidate } from "./filterQuestionBankItems";

interface IndexedItems {
  items: QuestionBankItem[];
  generation: string;
}

const noMatches: ReadonlySet<string> = new Set();

export function useIndexedQuestionSearch(items: QuestionBankItem[], search: string) {
  const [index, setIndex] = useState<IndexedItems>();
  const [result, setResult] = useState<{ index: IndexedItems; search: string; ids: Set<string> | null }>();
  useEffect(() => {
    if (!isTauri() || items.length === 0) return;
    let cancelled = false;
    const generation = uuidv4();
    const timer = window.setTimeout(() => {
      const fields = items.flatMap(item => {
        const candidate = questionBankSearchCandidate(item);
        return Object.entries(candidate.fields).flatMap(([field, values]) =>
          (typeof values === "string" ? [values] : values ?? []).filter(Boolean).map(value => ({
            id: item.id, field, text: value.toLocaleLowerCase("ko-KR"), initials: initials(value).toLocaleLowerCase("ko-KR"),
          })),
        );
      });
      void invoke("build_question_search_index", { generation, fields }).then(
        () => { if (!cancelled) setIndex({ items, generation }); },
        () => { /* The browser search remains available. */ },
      );
    }, 100);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [items]);

  useEffect(() => {
    if (!index || index.items !== items || !search.trim()) return;
    const groups = parseSearchQuery(search).groups.map(group => group.map(({ value, field }) => ({
      field, value: value.toLocaleLowerCase("ko-KR"),
    })));
    if (!groups.length) return;
    let cancelled = false;
    void invoke<string[] | null>("query_question_search_index", { generation: index.generation, groups }).then(
      ids => { if (!cancelled) setResult({ index, search, ids: ids ? new Set(ids) : null }); },
      () => { if (!cancelled) setResult({ index, search, ids: null }); },
    );
    return () => { cancelled = true; };
  }, [index, items, search]);
  const canUseIndex = index?.items === items && parseSearchQuery(search).groups.length > 0;
  const current = result?.index === index && result?.search === search;
  if (!canUseIndex) return { ids: undefined, pending: false };
  if (current) return { ids: result?.ids ?? undefined, pending: false };
  return { ids: noMatches, pending: true };
}
