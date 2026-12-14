import { useCallback, useEffect, useRef, useState } from "react";
import type { ReviewSession } from "../types";
import { getStorageBackend } from "../services/storageBackend";
import { mergeReviewSession, normalizeReviewSession } from "../features/review/storage/reviewSessionStorage";

export type ReviewSessionLoadStatus = "loading" | "ready" | "error";

export function useReviewSessions(autoLoad = true) {
  const [sessions, setSessions] = useState<ReviewSession[]>([]);
  const [ready, setReady] = useState(false);
  const [loadStatus, setLoadStatus] = useState<ReviewSessionLoadStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const sessionsRef = useRef<ReviewSession[]>([]);
  const queueRef = useRef(Promise.resolve());
  const loadedRef = useRef(false);
  const maintenanceBlockedRef = useRef(false);
  const restoreReloadBlockedRef = useRef(false);
  const writeErrorRef = useRef<string | null>(null);
  const loadGeneration = useRef(0);

  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);

  const loadReviewSnapshot = useCallback(async (request: number) => {
    try {
      await queueRef.current;
      if (request !== loadGeneration.current) return { request, stale: true as const };
      const loader = getStorageBackend().loadReviewSessions;
      if (!loader) {
        throw new Error("현재 저장소는 복습 세션을 지원하지 않습니다.");
      }
      const next = (await loader()).map(normalizeReviewSession);
      return { request, stale: false as const, ok: true as const, sessions: next };
    } catch (cause) {
      return { request, stale: false as const, ok: false as const, error: cause };
    }
  }, []);

  const applyReviewSnapshot = useCallback((result: Awaited<ReturnType<typeof loadReviewSnapshot>>) => {
    if (result.stale || result.request !== loadGeneration.current) return false;
    if (!result.ok) {
      setError(result.error instanceof Error ? result.error.message : "복습 세션을 불러오지 못했습니다.");
      loadedRef.current = false;
      setLoadStatus("error");
      setReady(false);
      return false;
    }
    sessionsRef.current = result.sessions;
    setSessions(result.sessions);
    if (!writeErrorRef.current) setError(null);
    loadedRef.current = true;
    setLoadStatus("ready");
    setReady(true);
    return true;
  }, []);

  const refresh = useCallback(() => {
    const request = ++loadGeneration.current;
    loadedRef.current = false;
    setLoadStatus("loading");
    setReady(false);
    return loadReviewSnapshot(request).then(applyReviewSnapshot);
  }, [applyReviewSnapshot, loadReviewSnapshot]);

  useEffect(() => {
    if (!autoLoad || loadedRef.current) return;
    const generationRef = loadGeneration;
    const request = ++generationRef.current;
    loadedRef.current = false;
    void loadReviewSnapshot(request).then(applyReviewSnapshot);
    return () => { ++generationRef.current; loadedRef.current = false; };
  }, [autoLoad, applyReviewSnapshot, loadReviewSnapshot]);

  const save = useCallback(async (session: ReviewSession) => {
    if (restoreReloadBlockedRef.current) throw new Error("복원한 데이터를 다시 불러온 뒤 복습을 저장할 수 있습니다.");
    if (maintenanceBlockedRef.current) throw new Error("백업 또는 복원이 진행 중입니다. 완료된 뒤 다시 시도해 주세요.");
    if (!loadedRef.current) throw new Error(error ?? "복습 세션을 불러오는 중입니다. 잠시 후 다시 시도해 주세요.");
    const writer = getStorageBackend().saveReviewSessions;
    if (!writer) throw new Error("현재 저장소는 복습 세션을 지원하지 않습니다.");
    const operation = async () => {
      const next = mergeReviewSession(sessionsRef.current, session);
      try {
        await writer(next);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "복습 세션을 저장하지 못했습니다.";
        writeErrorRef.current = message;
        setError(message);
        throw new Error(message, { cause });
      }
      sessionsRef.current = next;
      setSessions(next);
      writeErrorRef.current = null;
      setError(null);
    };
    const task = queueRef.current.then(operation, operation);
    queueRef.current = task.then(() => undefined, () => undefined);
    return task;
  }, [error]);

  const remove = useCallback(async (id: string) => {
    if (restoreReloadBlockedRef.current) throw new Error("복원한 데이터를 다시 불러온 뒤 복습 세션을 삭제할 수 있습니다.");
    if (maintenanceBlockedRef.current) throw new Error("백업 또는 복원이 진행 중입니다. 완료된 뒤 다시 시도해 주세요.");
    if (!loadedRef.current) throw new Error(error ?? "복습 세션을 불러오는 중입니다. 잠시 후 다시 시도해 주세요.");
    const writer = getStorageBackend().saveReviewSessions;
    if (!writer) throw new Error("현재 저장소는 복습 세션을 지원하지 않습니다.");
    const operation = async () => {
      const next = sessionsRef.current.filter((session) => session.id !== id);
      try {
        await writer(next);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "복습 세션을 저장하지 못했습니다.";
        writeErrorRef.current = message;
        setError(message);
        throw new Error(message, { cause });
      }
      sessionsRef.current = next;
      setSessions(next);
      writeErrorRef.current = null;
      setError(null);
    };
    const task = queueRef.current.then(operation, operation);
    queueRef.current = task.then(() => undefined, () => undefined);
    return task;
  }, [error]);

  const flush = useCallback(async () => {
    await queueRef.current;
    if (writeErrorRef.current) throw new Error(writeErrorRef.current);
  }, []);
  const setMaintenanceBlocked = useCallback((blocked: boolean) => {
    maintenanceBlockedRef.current = blocked;
  }, []);
  const setRestoreReloadBlocked = useCallback((blocked: boolean) => {
    restoreReloadBlockedRef.current = blocked;
    if (blocked) { ++loadGeneration.current; loadedRef.current = false; setReady(false); }
  }, []);
  return { sessions, ready, loadStatus, error, refresh, save, remove, flush, setMaintenanceBlocked, setRestoreReloadBlocked };
}
