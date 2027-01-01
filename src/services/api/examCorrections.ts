import { invoke } from "@tauri-apps/api/core";
import type { ExamCorrection } from "../../features/exam/services/examCorrections";
import { getStorageBackend, proxyRequest } from "../storageBackend";
import { readStorageJson, writeStorageJson } from "../storageJson";

export const EXAM_CORRECTIONS_STORAGE_KEY = "wrong-answer-exam-corrections";

export function isExamCorrections(value: unknown): value is ExamCorrection[] {
  return Array.isArray(value) && value.every(item => item && typeof item === "object" &&
    ["sessionId", "submittedVersion", "questionId", "previousAnswer", "answer", "correctedAt"]
      .every(key => typeof item[key] === "string" && item[key].trim().length > 0));
}

export async function loadExamCorrections(): Promise<ExamCorrection[]> {
  const kind = getStorageBackend().kind;
  if (kind === "isolated-browser") return (readStorageJson(localStorage, EXAM_CORRECTIONS_STORAGE_KEY, isExamCorrections) as ExamCorrection[] | null) ?? [];
  const result = kind === "tauri" ? await invoke("load_exam_corrections") : await proxyRequest("/v1/exam-corrections");
  if (!isExamCorrections(result)) throw new Error("재채점 기록 형식을 확인할 수 없습니다.");
  return result;
}

export async function appendExamCorrections(expected: ExamCorrection[], additions: ExamCorrection[]) {
  const kind = getStorageBackend().kind;
  if (kind === "tauri") {
    await invoke("append_exam_corrections", { expected, additions });
    return;
  }
  if (kind !== "isolated-browser") {
    await proxyRequest("/v1/exam-corrections", { method: "POST", body: JSON.stringify({ expected, additions }) });
    return;
  }
  if (!navigator.locks) throw new Error("이 브라우저에서는 안전한 재채점 저장을 지원하지 않습니다.");
  await navigator.locks.request(EXAM_CORRECTIONS_STORAGE_KEY, async () => {
    const current = await loadExamCorrections();
    if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error("재채점 기록이 변경되었습니다. 다시 미리 보세요.");
    writeStorageJson(localStorage, EXAM_CORRECTIONS_STORAGE_KEY, [...current, ...additions]);
  });
}
