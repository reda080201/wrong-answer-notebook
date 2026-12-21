import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { ExamSession } from "../types";
import { normalizeExamSession } from "../features/exam/storage/examSessionStorage";

interface Page {
  total: number;
  items: { id: string; updatedAt?: string; percentCorrect?: number; correctCount?: number; totalQuestions?: number }[];
}

export function useScopedExamHistory(entryId: string | null, version: number) {
  const [offsetState, setOffset] = useState({ id: "", offset: 0 });
  const offset = entryId === offsetState.id ? offsetState.offset : 0;
  const [retryVersion, setRetryVersion] = useState(0);
  const key = JSON.stringify([entryId, version, offset, retryVersion]);
  const [result, setResult] = useState<{ key: string; page?: Page; error?: string }>();
  useEffect(() => {
    if (!entryId) return;
    let current = true;
    void invoke<Page>("read_exam_history", { entryId, offset })
      .then(page => { if (current) setResult({ key, page }); })
      .catch(cause => { if (current) setResult({ key, error: String(cause) }); });
    return () => { current = false; };
  }, [key, entryId, offset]);
  const current = result?.key === key ? result : undefined;
  return {
    page: current?.page,
    error: current?.error,
    offset,
    retry: () => setRetryVersion(current => current + 1),
    move: (next: number) => { if (entryId) setOffset({ id: entryId, offset: Math.max(0, next) }); },
  };
}

export const readScopedExamResult = (entryId: string, sessionId: string) =>
  invoke<ExamSession>("read_exam_result", { entryId, sessionId }).then(normalizeExamSession);
