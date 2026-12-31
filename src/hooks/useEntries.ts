import { useCallback, useEffect, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import {
  commitImportAssetSessionEntries,
  commitImportAssetSessionEntry,
  commitExamSubmission as commitExamSubmissionTransaction,
  deleteImage,
  errorMessage,
  loadEntries,
  saveEntries,
  updateLoadedEntriesRevision,
} from "../api";
import type { EntryFormData, ExamSession, ExamSubmissionTransactionResult, WrongAnswerEntry } from "../types";
import type { PendingDeletion } from "../types";
import { getStorageBackend } from "../services/storageBackend";
import { getAllImageFilenames } from "../utils/entry";
import { reconcileSolutionHotspots } from "../features/solutions/solutionModel";
import { useSerialTaskQueue } from "./useSerialTaskQueue";
import { classifyImportRetry, validatePlannedIds } from "../features/import-workspace/services/importCommitProof";
import { clearImportWorkspaceDraft, loadImportWorkspaceDraft } from "../features/import-workspace/hooks/useImportWorkspaceAutosave";

type Mutation<T> = (current: WrongAnswerEntry[]) => { next: WrongAnswerEntry[]; value: T; unchanged?: boolean } | Promise<{ next: WrongAnswerEntry[]; value: T; unchanged?: boolean }>;
export type EntryPatch = Partial<WrongAnswerEntry> | ((entry: WrongAnswerEntry) => Partial<WrongAnswerEntry>);
export type InitialLoadStatus = "loading" | "ready" | "error";

function getUnreferencedImages(candidates: string[], entries: WrongAnswerEntry[]): string[] {
  const referenced = new Set(entries.flatMap(getAllImageFilenames));
  return [...new Set(candidates)].filter((image) => !referenced.has(image));
}

export function useEntries(autoLoad = true) {
  const [entries, setEntries] = useState<WrongAnswerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [initialLoadStatus, setInitialLoadStatus] = useState<InitialLoadStatus>("loading");
  const entriesRef = useRef<WrongAnswerEntry[]>([]);
  const lastOperationRef = useRef<Promise<unknown>>(Promise.resolve());
  const mutationRevisionRef = useRef(0);
  const loadedRef = useRef(false);
  const initialLoadCompletedRef = useRef(false);
  const reloadingRef = useRef(false);
  const maintenanceBlockedRef = useRef(false);
  const { enqueue, drain } = useSerialTaskQueue();

  const clearError = useCallback(() => setError(null), []);

  const enqueueMutation = useCallback(<T,>(mutation: Mutation<T>, verify?: (next: WrongAnswerEntry[]) => Promise<void>): Promise<T> => {
    if (maintenanceBlockedRef.current) {
      return Promise.reject(new Error("백업 또는 복원이 진행 중입니다. 완료된 뒤 다시 시도해 주세요."));
    }
    if (reloadingRef.current) {
      return Promise.reject(new Error("노트를 새로 불러오는 중입니다. 완료된 뒤 다시 시도해 주세요."));
    }
    if (!loadedRef.current) {
      return Promise.reject(new Error("노트를 불러오는 중입니다. 잠시 후 다시 시도해 주세요."));
    }
    mutationRevisionRef.current += 1;
    const task = enqueue(async () => {
      const { next, value, unchanged } = await mutation(entriesRef.current);
      if (!unchanged) await saveEntries(next);
      await verify?.(next);
      entriesRef.current = next;
      setEntries(next);
      return value;
    });
    lastOperationRef.current = task;
    return task;
  }, [enqueue]);

  const loadEntriesSnapshot = useCallback(async () => {
    await drain();
    const revision = mutationRevisionRef.current;
    const data = await loadEntries();
    return { data, revision };
  }, [drain]);

  const applyEntriesSnapshot = useCallback(({ data, revision }: Awaited<ReturnType<typeof loadEntriesSnapshot>>) => {
    if (!initialLoadCompletedRef.current) {
      initialLoadCompletedRef.current = true;
      setInitialLoadStatus("ready");
    }
    if (revision !== mutationRevisionRef.current) {
      loadedRef.current = true;
      return false;
    }
    entriesRef.current = data;
    setEntries(data);
    loadedRef.current = true;
    return true;
  }, []);

  const failEntriesLoad = useCallback((err: unknown) => {
    loadedRef.current = false;
    if (!initialLoadCompletedRef.current) setInitialLoadStatus("error");
    setError(errorMessage(err, "노트를 불러오지 못했습니다."));
  }, []);

  const refresh = useCallback(async (): Promise<boolean> => {
    if (reloadingRef.current) return false;
    reloadingRef.current = true;
    loadedRef.current = false;
    setLoading(true);
    setError(null);
    try {
      return applyEntriesSnapshot(await loadEntriesSnapshot());
    } catch (err) {
      failEntriesLoad(err);
      return false;
    } finally {
      reloadingRef.current = false;
      setLoading(false);
    }
  }, [applyEntriesSnapshot, failEntriesLoad, loadEntriesSnapshot]);

  useEffect(() => {
    if (!autoLoad || loadedRef.current) return;
    if (reloadingRef.current) return;
    reloadingRef.current = true;
    void loadEntriesSnapshot()
      .then(applyEntriesSnapshot)
      .catch(failEntriesLoad)
      .finally(() => {
        reloadingRef.current = false;
        setLoading(false);
      });
  }, [autoLoad, applyEntriesSnapshot, failEntriesLoad, loadEntriesSnapshot]);

  const flushEntries = useCallback(async () => {
    await lastOperationRef.current;
  }, []);

  const setEntriesMaintenanceBlocked = useCallback((blocked: boolean) => {
    maintenanceBlockedRef.current = blocked;
  }, []);

  // A failed receipt is not permission to overwrite or delete a saved entry.
  const cancelUncommittedImport = useCallback(async () => {
    if (maintenanceBlockedRef.current || reloadingRef.current || !loadedRef.current) throw new Error("저장·백업·복원이 끝난 뒤 다시 시도해 주세요.");
    const previousOperation = lastOperationRef.current;
    const task = enqueue(async () => {
      if (maintenanceBlockedRef.current || reloadingRef.current || !loadedRef.current) throw new Error("저장소를 사용할 수 없습니다. 다시 불러온 뒤 시도해 주세요.");
      const draft = await loadImportWorkspaceDraft();
      if (!draft?.commitAttempt) return;
      const stored = await loadEntries();
      const ids = new Set(draft.commitAttempt.entryIds);
      if (draft.commitAttempt.state === "completed" || stored.some(entry => ids.has(entry.id))) throw new Error("이미 저장된 항목이 있어 취소할 수 없습니다. 작업실에서 저장 결과를 확인해 주세요. 항목과 이미지는 보존했습니다.");
      await clearImportWorkspaceDraft();
      // Ambiguous promoted/staged assets remain protected from this action.
      // Only a later reference-aware image cleanup may remove unused assets.
      setError(null);
    });
    // A rejected inspection did not alter entries and must not become a new
    // perpetual close error. Preserve any earlier actual write failure.
    lastOperationRef.current = task.then(() => undefined, () => previousOperation);
    await task;
  }, [enqueue]);

  const persist = useCallback(
    async (nextEntries: WrongAnswerEntry[]) => {
      await enqueueMutation(() => ({ next: nextEntries, value: undefined }));
    },
    [enqueueMutation],
  );

  const replaceEntries = useCallback(
    async (nextEntries: WrongAnswerEntry[]) => {
      try {
        setError(null);
        await persist(nextEntries);
      } catch (err) {
        const message = errorMessage(err, "노트를 복원하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [persist],
  );

  const deleteImagesBestEffort = useCallback(async (images: string[]) => {
    const unique = [...new Set(images)];
    const failed: string[] = [];

    for (const img of unique) {
      try {
        await deleteImage(img);
      } catch {
        failed.push(img);
      }
    }

    if (failed.length > 0) {
      setError(
        `항목은 저장됐지만 일부 이미지 정리에 실패했습니다. (${failed.length}개)`,
      );
    }
  }, []);

  const addEntry = useCallback(
    async (form: EntryFormData) => {
      try {
        setError(null);
        const now = new Date().toISOString();
        const entry: WrongAnswerEntry = {
          id: uuidv4(),
          ...form,
          createdAt: now,
          updatedAt: now,
        };
        await enqueueMutation((current) => ({ next: [entry, ...current], value: entry.id }));
        return entry.id;
      } catch (err) {
        const message = errorMessage(err, "항목을 추가하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [enqueueMutation],
  );

  const addEntries = useCallback(
    async (forms: EntryFormData[], plannedIds?: string[], allowCreate = true, fixedCreatedAt?: string) => {
      validatePlannedIds(forms, plannedIds);
      if (!forms.length) return [];
      try {
        setError(null);
        const now = fixedCreatedAt ?? new Date().toISOString();
        const added = forms.map((form, index) => ({
          ...form,
          id: plannedIds?.[index] ?? uuidv4(),
          createdAt: now,
          updatedAt: now,
        } satisfies WrongAnswerEntry));
        return await enqueueMutation(async (current) => {
          const stored = plannedIds ? await loadEntries() : current;
          const state = classifyImportRetry(stored, added);
          if (state === "new" && !allowCreate) throw new Error("완료된 가져오기 항목이 없어 자동 재생성을 중단했습니다.");
          return { next: state === "existing" ? stored : [...added, ...stored], value: added.map(entry => entry.id), unchanged: state === "existing" };
        }, plannedIds ? async () => {
          if (classifyImportRetry(await loadEntries(), added) !== "existing") throw new Error("항목의 영속 저장을 확인하지 못했습니다.");
        } : undefined);
      } catch (err) {
        const message = errorMessage(err, "여러 항목을 추가하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [enqueueMutation],
  );

  const commitExamSubmission = useCallback(
    async (submittedSession: ExamSession, forms: EntryFormData[]): Promise<ExamSubmissionTransactionResult> => {
      if (maintenanceBlockedRef.current) {
        throw new Error("백업 또는 복원이 진행 중입니다. 완료된 뒤 다시 시도해 주세요.");
      }
      if (reloadingRef.current || !loadedRef.current) {
        throw new Error("노트를 불러오는 중입니다. 잠시 후 다시 시도해 주세요.");
      }
      const now = new Date().toISOString();
      const derivedEntries = forms.map((form) => ({
        id: uuidv4(),
        ...form,
        createdAt: now,
        updatedAt: now,
      } satisfies WrongAnswerEntry));
      try {
        setError(null);
        const task = enqueue(async () => {
          const result = await commitExamSubmissionTransaction({ submittedSession, derivedEntries });
          updateLoadedEntriesRevision(result.revision);
          entriesRef.current = result.entries;
          setEntries(result.entries);
          return result;
        });
        lastOperationRef.current = task;
        return await task;
      } catch (err) {
        const message = errorMessage(err, "시험 제출과 오답 항목 저장을 완료하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [enqueue],
  );

  const addEntriesWithImportAssetSession = useCallback(
    async (sessionId: string, forms: EntryFormData[], plannedIds?: string[], allowCreate = true, fixedCreatedAt?: string) => {
      validatePlannedIds(forms, plannedIds);
      if (!forms.length) return [];
      if (maintenanceBlockedRef.current) {
        throw new Error("백업 또는 복원이 진행 중입니다. 완료된 뒤 다시 시도해 주세요.");
      }
      if (reloadingRef.current || !loadedRef.current) {
        throw new Error("노트를 불러오는 중입니다. 잠시 후 다시 시도해 주세요.");
      }
      try {
        setError(null);
        const now = fixedCreatedAt ?? new Date().toISOString();
        const added = forms.map((form, index) => ({
          ...form,
          id: plannedIds?.[index] ?? uuidv4(),
          createdAt: now,
          updatedAt: now,
        } satisfies WrongAnswerEntry));
        const task = enqueue(async () => {
          if (maintenanceBlockedRef.current) throw new Error("백업 또는 복원이 진행 중입니다. 완료된 뒤 다시 시도해 주세요.");
          if (!loadedRef.current) throw new Error("노트를 불러오는 중입니다. 잠시 후 다시 시도해 주세요.");
          const stored = plannedIds ? await loadEntries() : entriesRef.current;
          if (classifyImportRetry(stored, added) === "existing") { entriesRef.current = stored; setEntries(stored); return added.map(entry => entry.id); }
          if (!allowCreate) throw new Error("완료된 가져오기 항목이 없어 자동 재생성을 중단했습니다.");
          const committed = await commitImportAssetSessionEntries(sessionId, added);
          if (plannedIds && classifyImportRetry(await loadEntries(), added) !== "existing") throw new Error("항목의 영속 저장을 확인하지 못했습니다.");
          updateLoadedEntriesRevision(committed.revision);
          const next = committed.entries ?? [...added, ...entriesRef.current];
          entriesRef.current = next;
          setEntries(next);
          return added.map((entry) => entry.id);
        });
        lastOperationRef.current = task;
        return await task;
      } catch (err) {
        const message = errorMessage(err, "가져온 항목을 저장하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [enqueue],
  );

  const updateEntry = useCallback(
    async (id: string, form: EntryFormData, removedImages: string[]) => {
      try {
        setError(null);
        const now = new Date().toISOString();
        const unreferenced = await enqueueMutation((current) => {
          if (!current.some((entry) => entry.id === id)) throw new Error("수정할 항목을 찾을 수 없습니다.");
          const next = current.map((entry) =>
            entry.id === id ? reconcileSolutionHotspots(entry, { ...entry, ...form, updatedAt: now }) : entry,
          );
          return {
            next,
            value: getUnreferencedImages(removedImages, next),
          };
        });
        await deleteImagesBestEffort(unreferenced);
      } catch (err) {
        const message = errorMessage(err, "항목을 수정하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [deleteImagesBestEffort, enqueueMutation],
  );

  const patchEntries = useCallback(
    async (ids: string[], partial: EntryPatch) => {
      const targets = new Set(ids);
      if (!targets.size) return;
      try {
        setError(null);
        const now = new Date().toISOString();
        await enqueueMutation((current) => {
          if (current.filter(entry => targets.has(entry.id)).length !== targets.size) {
            throw new Error("수정할 자료 일부가 이동했거나 삭제되었습니다.");
          }
          return {
          next: current.map((entry) => {
            if (!targets.has(entry.id)) return entry;
            const patch = typeof partial === "function" ? partial(entry) : partial;
            const updated = { ...entry, ...patch, id: entry.id, updatedAt: now };
            return Object.hasOwn(patch, "questionSolutionHotspots") ? updated : reconcileSolutionHotspots(entry, updated);
          }),
          value: undefined,
          };
        });
      } catch (err) {
        const message = errorMessage(err, "항목을 저장하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [enqueueMutation],
  );
  const patchEntry = useCallback((id: string, partial: EntryPatch) => patchEntries([id], partial), [patchEntries]);

  const patchEntryWithImportAssetSession = useCallback(
    async (
      id: string,
      expectedUpdatedAt: string,
      sessionId: string,
      partial: EntryPatch,
    ) => {
      try {
        setError(null);
        const now = new Date().toISOString();
        const task = enqueue(async () => {
          if (maintenanceBlockedRef.current) throw new Error("백업 또는 복원이 진행 중입니다. 완료된 뒤 다시 시도해 주세요.");
          if (!loadedRef.current) throw new Error("노트를 불러오는 중입니다. 잠시 후 다시 시도해 주세요.");
          const current = entriesRef.current;
          const existing = current.find((entry) => entry.id === id);
          if (!existing) throw new Error("대상 문제지를 찾을 수 없습니다.");
          if (existing.updatedAt !== expectedUpdatedAt) {
            throw new Error("대상 문제지가 저장 중 변경되었습니다. 병합 내용을 다시 확인해 주세요.");
          }
          const patch = typeof partial === "function" ? partial(existing) : partial;
          const updated = Object.hasOwn(patch, "questionSolutionHotspots") ? { ...existing, ...patch, updatedAt: now } : reconcileSolutionHotspots(existing, { ...existing, ...patch, updatedAt: now });
          const committed = await commitImportAssetSessionEntry(sessionId, id, expectedUpdatedAt, updated);
          updateLoadedEntriesRevision(committed.revision);
          const next = committed.entries ?? current.map((entry) => (entry.id === id ? updated : entry));
          entriesRef.current = next;
          setEntries(next);
        });
        lastOperationRef.current = task;
        await task;
      } catch (err) {
        const message = errorMessage(err, "가져온 자료를 저장하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [enqueue],
  );

  const deleteEntry = useCallback(
    async (id: string) => {
      setError(null);
      try {
        const images = await enqueueMutation((current) => {
          const entry = current.find((item) => item.id === id);
          if (!entry) throw new Error("삭제할 항목을 찾을 수 없습니다.");
          const next = current.filter((item) => item.id !== id);
          return {
            next,
            value: entry ? getUnreferencedImages(getAllImageFilenames(entry), next) : [],
          };
        });
        await deleteImagesBestEffort(images);
      } catch (err) {
        const message = errorMessage(err, "항목을 삭제하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [deleteImagesBestEffort, enqueueMutation],
  );

  const deleteEntryWithUndo = useCallback(async (id: string, wasSelected = false, onPersistedPending?: (pending: PendingDeletion) => void): Promise<PendingDeletion> => {
    const pendingStore = getStorageBackend();
    const loadPending = pendingStore.loadPendingDeletions;
    const savePending = pendingStore.savePendingDeletions;
    if (!loadPending || !savePending) throw new Error("현재 저장소는 삭제 복구를 지원하지 않습니다.");
    const currentEntry = entriesRef.current.find((entry) => entry.id === id);
    if (!currentEntry) throw new Error("삭제할 항목을 찾을 수 없습니다.");
    const now = Date.now();
    const pending: PendingDeletion = {
      id: uuidv4(),
      entry: currentEntry,
      originalIndex: entriesRef.current.indexOf(currentEntry),
      imageReferences: getAllImageFilenames(currentEntry),
      requestedAt: new Date(now).toISOString(),
      finalizeAfter: new Date(now + 10_000).toISOString(),
      wasSelected,
    };
    await savePending([...(await loadPending()), pending]);
    onPersistedPending?.(pending);
    try {
      await enqueueMutation((current) => ({ next: current.filter((entry) => entry.id !== id), value: undefined }));
      return pending;
    } catch (error) {
      await savePending((await loadPending()).filter((item) => item.id !== pending.id)).catch(() => undefined);
      throw error;
    }
  }, [enqueueMutation]);

  const restorePendingDeletion = useCallback(async (pending: PendingDeletion) => {
    await enqueueMutation((current) => {
      if (current.some((entry) => entry.id === pending.entry.id)) return { next: current, value: undefined };
      const next = [...current];
      next.splice(Math.max(0, Math.min(pending.originalIndex, next.length)), 0, pending.entry);
      return { next, value: undefined };
    });
    const backend = getStorageBackend();
    const loadPending = backend.loadPendingDeletions;
    const savePending = backend.savePendingDeletions;
    if (loadPending && savePending) await savePending((await loadPending()).filter((item) => item.id !== pending.id));
  }, [enqueueMutation]);

  const toggleMastered = useCallback(
    async (id: string) => {
      try {
        setError(null);
        const now = new Date().toISOString();
        await enqueueMutation((current) => ({
          ...(current.some((entry) => entry.id === id) ? {} : (() => { throw new Error("복습 상태를 변경할 항목을 찾을 수 없습니다."); })()),
          next: current.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  mastered: !entry.mastered,
                  review: entry.mastered
                    ? { ...(entry.review ?? { dueAt: now, intervalDays: 0, streak: 0, history: [] }), phase: "learning", dueAt: now }
                    : { ...(entry.review ?? { dueAt: null, intervalDays: 0, streak: 0, history: [] }), phase: "archived", dueAt: null },
                  updatedAt: now,
                }
              : entry,
          ),
          value: undefined,
        }));
      } catch (err) {
        const message = errorMessage(err, "복습 상태를 저장하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [enqueueMutation],
  );

  const toggleDifficult = useCallback(
    async (id: string) => {
      try {
        setError(null);
        const now = new Date().toISOString();
        await enqueueMutation((current) => ({
          ...(current.some((entry) => entry.id === id) ? {} : (() => { throw new Error("난이도 상태를 변경할 항목을 찾을 수 없습니다."); })()),
          next: current.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  difficult: !entry.difficult,
                  difficulty: entry.difficult ? "none" as const : "high" as const,
                  updatedAt: now,
                }
              : entry,
          ),
          value: undefined,
        }));
      } catch (err) {
        const message = errorMessage(err, "난이도 상태를 저장하지 못했습니다.");
        setError(message);
        throw new Error(message, { cause: err });
      }
    },
    [enqueueMutation],
  );

  return {
    entries,
    loading,
    initialLoadStatus,
    error,
    clearError,
    addEntry,
    addEntries,
    cancelUncommittedImport,
    commitExamSubmission,
    addEntriesWithImportAssetSession,
    updateEntry,
    replaceEntries,
    patchEntry,
    patchEntries,
    patchEntryWithImportAssetSession,
    deleteEntry,
    deleteEntryWithUndo,
    restorePendingDeletion,
    toggleMastered,
    toggleDifficult,
    refresh,
    flushEntries,
    setEntriesMaintenanceBlocked,
  };
}
