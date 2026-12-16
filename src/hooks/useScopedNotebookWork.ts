import { invoke } from "@tauri-apps/api/core";
import { useCallback, useMemo, useRef, useState } from "react";
import type { EntryFormData, ExamSession, ExamSubmissionTransactionResult, GeneratedExam, WrongAnswerEntry } from "../types";
import { normalizeEntry } from "../utils/entry";
import { reconcileSolutionHotspots } from "../features/solutions/solutionModel";
import { normalizeExamSession } from "../features/exam/storage/examSessionStorage";
import { useSerialTaskQueue } from "./useSerialTaskQueue";
import type { EntryPatch } from "./useEntries";

interface EditSnapshot { entry: WrongAnswerEntry; ordinal: number; revision: string }

export function useScopedNotebookWork() {
  const [entry, setEntry] = useState<WrongAnswerEntry | null>(null);
  const [writeRevision, setWriteRevision] = useState(0);
  const maintenanceBlocked = useRef(false);
  const { enqueue, drain } = useSerialTaskQueue();
  const entries = useMemo(() => entry ? [entry] : [], [entry]);
  const setMaintenanceBlocked = useCallback((blocked: boolean) => { maintenanceBlocked.current = blocked; }, []);
  const patch = useCallback((entryId: string, change: EntryPatch) => enqueue(async () => {
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    const snapshot = await invoke<EditSnapshot>("read_entry_for_edit", { entryId });
    const original = normalizeEntry(snapshot.entry);
    const fields = typeof change === "function" ? change(original) : change;
    const updated = { ...original, ...fields, id: original.id, updatedAt: new Date().toISOString() };
    const next = Object.hasOwn(fields, "questionSolutionHotspots") ? updated : reconcileSolutionHotspots(original, updated);
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    const revision = await invoke<string | null>("save_scoped_entry", { revision: snapshot.revision, patch: { ordinal: snapshot.ordinal, entry: next } });
    if (!revision) throw new Error("시험지 저장소를 열지 못했습니다.");
    setEntry(current => current?.id === entryId ? next : current);
    setWriteRevision(value => value + 1);
  }), [enqueue]);

  const submit = useCallback((submittedSession: ExamSession, forms: EntryFormData[], expected: string | null = null) => enqueue(async () => {
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    const now = new Date().toISOString();
    const derivedEntries = forms.map(form => ({ ...form, id: crypto.randomUUID(), createdAt: now, updatedAt: now }));
    const saved = await invoke<ExamSubmissionTransactionResult>("submit_scoped_exam", { input: { submittedSession, derivedEntries }, expected });
    setWriteRevision(value => value + 1);
    return { ...saved, sessions: saved.sessions.map(normalizeExamSession) };
  }), [enqueue]);

  const saveGenerated = useCallback((exam: GeneratedExam) => enqueue(async () => {
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    await invoke("save_scoped_generated_exam", { exam });
  }), [enqueue]);

  return { entry, entries, setEntry, patch, submit, saveGenerated, writeRevision, flush: drain, setMaintenanceBlocked };
}

export const loadEntryExamSessions = (entryId: string) => invoke<ExamSession[]>("read_entry_exam_sessions", { entryId }).then(items => items.map(normalizeExamSession));
export const readScopedEntry = (entryId: string) => invoke<WrongAnswerEntry | null>("read_notebook_entry", { entryId }).then(entry => entry ? normalizeEntry(entry) : null);

export async function countTodayScopedReview(subject: string | null) {
  const page = await invoke<{ protected: boolean; total: number }>("browse_notebook_questions", {
    groups: [], subject, offset: 0, limit: 1, filters: { reviewMode: "today" },
  });
  return page.protected ? null : page.total;
}

export async function loadScopedReview(mode: "today" | "random" | "difficult" | "important", subject: string | null) {
  const page = await invoke<{ protected: boolean; items: { entryId: string; number: string }[] }>("browse_notebook_questions", {
    groups: [], subject, offset: 0, limit: 10, filters: { reviewMode: mode, sample: mode === "random", sort: mode === "difficult" ? "difficulty" : undefined },
  });
  if (page.protected) throw new Error("실전 시험을 제출한 뒤 복습할 수 있습니다.");
  return page.items;
}
