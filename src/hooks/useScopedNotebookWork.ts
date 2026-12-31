import { getStorageBackend } from "../services/storageBackend";
import type { PendingDeletion } from "../types";
import { normalizeSheetGroup } from "../utils/sheetGroup";
import { clearImportWorkspaceDraft, loadImportWorkspaceDraft } from "../features/import-workspace/hooks/useImportWorkspaceAutosave";
import { classifyImportRetry, validatePlannedIds } from "../features/import-workspace/services/importCommitProof";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useMemo, useRef, useState } from "react";
import type { EntryFormData, ExamSession, ExamSubmissionTransactionResult, GeneratedExam, WrongAnswerEntry } from "../types";
import { getAllImageFilenames, normalizeEntry } from "../utils/entry";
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

  const patchMany = useCallback((entryIds: string[], change: EntryPatch) => enqueue(async () => {
    const ids = [...new Set(entryIds)];
    if (!ids.length) return;
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    const snapshots: EditSnapshot[] = [];
    for (let offset = 0; offset < ids.length; offset += 24) {
      snapshots.push(...await Promise.all(ids.slice(offset, offset + 24).map(entryId =>
        invoke<EditSnapshot>("read_entry_for_edit", { entryId }))));
    }
    const revision = snapshots[0].revision;
    if (snapshots.some(snapshot => snapshot.revision !== revision)) {
      throw new Error("자료가 변경되었습니다. 보관함을 다시 불러온 뒤 시도해 주세요.");
    }
    const updatedAt = new Date().toISOString();
    const patches = snapshots.map(snapshot => {
      const original = normalizeEntry(snapshot.entry);
      const fields = typeof change === "function" ? change(original) : change;
      const updated = { ...original, ...fields, id: original.id, updatedAt };
      return { ordinal: snapshot.ordinal, entry: Object.hasOwn(fields, "questionSolutionHotspots") ? updated : reconcileSolutionHotspots(original, updated) };
    });
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    if (!await invoke<string | null>("save_scoped_entries", { revision, patches })) {
      throw new Error("자료 저장소를 열지 못했습니다.");
    }
    setEntry(current => patches.find(item => item.entry.id === current?.id)?.entry ?? current);
    setWriteRevision(value => value + 1);
  }), [enqueue]);

  const patchWithAssets = useCallback((entryId: string, expectedUpdatedAt: string, sessionId: string, change: EntryPatch) => enqueue(async () => {
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    const snapshot = await invoke<EditSnapshot>("read_entry_for_edit", { entryId });
    const original = normalizeEntry(snapshot.entry);
    if (original.updatedAt !== expectedUpdatedAt) throw new Error("대상 문제지가 저장 중 변경되었습니다.");
    const fields = typeof change === "function" ? change(original) : change;
    const updated = { ...original, ...fields, id: entryId, updatedAt: new Date().toISOString() };
    const entry = Object.hasOwn(fields, "questionSolutionHotspots") ? updated : reconcileSolutionHotspots(original, updated);
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    await invoke("commit_import_asset_session_entry", { entryId, expectedUpdatedAt, sessionId, entry, scoped: true });
    setEntry(current => current?.id === entryId ? entry : current);
    setWriteRevision(value => value + 1);
  }), [enqueue]);
  const invalidate = useCallback(() => {
    setEntry(null);
    setWriteRevision(value => value + 1);
  }, []);

  const addEntries = useCallback((
    forms: EntryFormData[], plannedIds?: string[], allowCreate = true, fixedCreatedAt?: string, sessionId?: string,
  ) => enqueue(async () => {
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    validatePlannedIds(forms, plannedIds);
    if (!forms.length) return [];
    const now = fixedCreatedAt ?? new Date().toISOString();
    const added = forms.map((form, index) => ({
      ...form, id: plannedIds?.[index] ?? crypto.randomUUID(), createdAt: now, updatedAt: now,
    }));
    const ids = added.map(item => item.id);
    const prove = async () => {
      let state: "new" | "existing" | undefined;
      for (let offset = 0; offset < ids.length; offset += 30) {
        const found = await Promise.all(ids.slice(offset, offset + 30).map(readScopedEntry));
        const next = classifyImportRetry(found.filter(entry => entry !== null), added.slice(offset, offset + 30));
        if (state && state !== next) throw new Error("가져오기 저장 결과가 일부만 확인되어 재저장을 중단했습니다.");
        state = next;
      }
      return state;
    };
    if (plannedIds && await prove() === "existing") return ids;
    if (!allowCreate) throw new Error("완료된 가져오기 항목이 없어 자동 재생성을 중단했습니다.");
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    await invoke("append_scoped_notebook_entries", { entries: added, sessionId });
    if (plannedIds && await prove() !== "existing") throw new Error("항목의 영속 저장을 확인하지 못했습니다.");
    setEntry(normalizeEntry(added[0]));
    setWriteRevision(value => value + 1);
    return ids;
  }), [enqueue]);

  const cancelUncommittedImport = useCallback(() => enqueue(async () => {
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    const draft = await loadImportWorkspaceDraft();
    if (!draft?.commitAttempt) return;
    const savedError = "이미 저장된 항목이 있어 취소할 수 없습니다. 항목과 이미지는 보존했습니다.";
    if (draft.commitAttempt.state === "completed") throw new Error(savedError);
    const ids = draft.commitAttempt.entryIds;
    for (let offset = 0; offset < ids.length; offset += 30) {
      const found = await Promise.all(ids.slice(offset, offset + 30).map(readScopedEntry));
      if (found.some(Boolean)) throw new Error(savedError);
    }
    await clearImportWorkspaceDraft();
  }), [enqueue]);

  const deleteWithUndo = useCallback((entryId: string, wasSelected = false, onPersisted?: (item: PendingDeletion) => void) => enqueue(async () => {
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    const { loadPendingDeletions, savePendingDeletions } = getStorageBackend();
    if (!loadPendingDeletions || !savePendingDeletions) throw new Error("현재 저장소는 삭제 복구를 지원하지 않습니다.");
    const snapshot = await invoke<EditSnapshot>("read_entry_for_edit", { entryId });
    const now = Date.now();
    const entry = normalizeEntry(snapshot.entry);
    const pending: PendingDeletion = {
      id: crypto.randomUUID(), entry, originalIndex: snapshot.ordinal, imageReferences: getAllImageFilenames(entry),
      requestedAt: new Date(now).toISOString(), finalizeAfter: new Date(now + 10_000).toISOString(), wasSelected,
    };
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    await savePendingDeletions([...(await loadPendingDeletions()), pending]);
    try {
      await invoke("remove_scoped_notebook_entry", { entryId, revision: snapshot.revision });
    } catch (error) {
      await savePendingDeletions((await loadPendingDeletions()).filter(item => item.id !== pending.id)).catch(() => undefined);
      throw error;
    }
    setEntry(current => current?.id === entryId ? null : current);
    setWriteRevision(value => value + 1);
    onPersisted?.(pending);
    return pending;
  }), [enqueue]);

  const restoreDeleted = useCallback((pending: PendingDeletion) => enqueue(async () => {
    if (maintenanceBlocked.current) throw new Error("백업 또는 복원이 진행 중입니다.");
    const { loadPendingDeletions, savePendingDeletions } = getStorageBackend();
    if (!loadPendingDeletions || !savePendingDeletions) throw new Error("현재 저장소는 삭제 복구를 지원하지 않습니다.");
    const existing = await readScopedEntry(pending.entry.id);
    if (!existing) await invoke("append_scoped_notebook_entries", { entries: [pending.entry] });
    setEntry(existing ?? pending.entry);
    setWriteRevision(value => value + 1);
    await savePendingDeletions((await loadPendingDeletions()).filter(item => item.id !== pending.id));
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

  return { entry, entries, setEntry, patch, patchMany, patchWithAssets, invalidate, addEntries, cancelUncommittedImport, deleteWithUndo, restoreDeleted, submit, saveGenerated, writeRevision, flush: drain, setMaintenanceBlocked };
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


export async function* readScopedFormCandidates(kind: WrongAnswerEntry["entryKind"]) {
  for (let offset = 0; ; offset += 30) {
    const batch = await invoke<WrongAnswerEntry[]>("list_form_candidates", { entryKind: kind, offset });
    yield batch.map(item => ({
      ...item, title: item.title ?? "", question: item.question ?? "", answerKey: item.answerKey ?? [], tags: item.tags ?? [], sheetGroup: normalizeSheetGroup(item.sheetGroup),
    }));
    if (batch.length < 30) return;
  }
}
