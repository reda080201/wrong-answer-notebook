import { useCallback, useEffect, useRef, useState } from "react";
import type {
  KnowledgeEntity,
  KnowledgeGraphStore,
  KnowledgeQuestionLink,
  KnowledgeRelation,
  KnowledgeRelationType,
} from "../types";
import { getStorageBackend } from "../services/storageBackend";
import { findCanonicalKnowledgeEntities, knowledgeRelationKey, normalizeKnowledgeGraph } from "../models/knowledgeGraph";
import { normalizeQuestionNumber } from "../utils/questionNumber";
import type { QuestionBankItem } from "../features/question-bank/model/questionBankTypes";
import { reconcileKnowledgeGraphQuestionLinks } from "../features/learning/utils/reconcileKnowledgeGraph";

export type KnowledgeGraphLoadStatus = "loading" | "ready" | "error";

function withTimestamp<T>(value: T, now: string): T & { createdAt: string; updatedAt: string } {
  const candidate = value as T & { createdAt?: string };
  return { ...value, createdAt: candidate.createdAt ?? now, updatedAt: now };
}

export type KnowledgeEntityUpdate = Partial<Pick<KnowledgeEntity, "name" | "type" | "subject" | "description" | "aliases">>
  | ((current: KnowledgeEntity) => Partial<Pick<KnowledgeEntity, "name" | "type" | "subject" | "description" | "aliases">>);

export function useKnowledgeGraph(autoLoad = true) {
  const [graph, setGraph] = useState<KnowledgeGraphStore>({ entities: [], relations: [], questionLinks: [] });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadStatus, setLoadStatus] = useState<KnowledgeGraphLoadStatus>("loading");
  const restoreReloadBlockedRef = useRef(false);
  const [restoreReloadBlocked, setRestoreReloadBlockedState] = useState(false);
  const [maintenanceBlocked, setMaintenanceBlockedState] = useState(false);
  const graphRef = useRef(graph);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const maintenanceBlockedRef = useRef(false);
  const loadSucceededRef = useRef(false);
  const mountedRef = useRef(true);
  const refreshGenerationRef = useRef(0);

  const enqueue = useCallback(<T,>(operation: () => Promise<T>): Promise<T> => {
    const result = queueRef.current.then(operation, operation);
    queueRef.current = result.then(() => undefined, () => undefined);
    return result;
  }, []);

  const reload = useCallback(async (): Promise<boolean> => {
    const loader = getStorageBackend().loadKnowledgeGraph;
    const generation = ++refreshGenerationRef.current;
    try {
      await enqueue(async () => {
        if (mountedRef.current && generation === refreshGenerationRef.current) setLoadStatus("loading");
        const next = loader ? normalizeKnowledgeGraph(await loader()) : { entities: [], relations: [], questionLinks: [] };
        if (!mountedRef.current || generation !== refreshGenerationRef.current) return;
        graphRef.current = next;
        setGraph(next);
        loadSucceededRef.current = true;
        if (generation === refreshGenerationRef.current) {
          setError(null);
          setReady(true);
          setLoadStatus("ready");
        }
      });
      return mountedRef.current && generation === refreshGenerationRef.current && loadSucceededRef.current;
    } catch (cause) {
      if (mountedRef.current && generation === refreshGenerationRef.current) {
        setError(cause instanceof Error ? cause.message : "지식 그래프를 불러오지 못했습니다.");
        setLoadStatus("error");
        // An ordinary refresh may keep the last committed graph visible. Writes
        // still require a fresh successful read; restoration also hides readiness.
        setReady(!restoreReloadBlockedRef.current && loadSucceededRef.current);
        loadSucceededRef.current = false;
      }
      return false;
    }
  }, [enqueue]);

  const refresh = useCallback(async (): Promise<void> => { await reload(); }, [reload]);

  const setRestoreReloadBlocked = useCallback((blocked: boolean) => {
    restoreReloadBlockedRef.current = blocked;
    setRestoreReloadBlockedState(blocked);
    if (blocked) {
      ++refreshGenerationRef.current;
      loadSucceededRef.current = false;
      setReady(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (autoLoad && !loadSucceededRef.current) void reload();
    return () => { mountedRef.current = false; };
  }, [autoLoad, reload]);

  const persist = useCallback(async (recipe: (current: KnowledgeGraphStore) => KnowledgeGraphStore) => {
    if (maintenanceBlockedRef.current) throw new Error("백업 또는 복원이 진행 중입니다. 완료된 뒤 다시 시도해 주세요.");
    if (restoreReloadBlockedRef.current || !loadSucceededRef.current) throw new Error("지식 그래프를 불러오지 못했습니다. 다시 시도해 주세요.");
    const writer = getStorageBackend().saveKnowledgeGraph;
    if (!writer) throw new Error("현재 저장소는 지식 그래프를 지원하지 않습니다.");
    const operation = async () => {
      if (restoreReloadBlockedRef.current || !loadSucceededRef.current) throw new Error("복원한 지식 그래프를 다시 불러온 뒤 저장할 수 있습니다.");
      const next = normalizeKnowledgeGraph(recipe(graphRef.current));
      await writer(next);
      graphRef.current = next;
      setGraph(next);
      setError(null);
    };
    return enqueue(operation).catch((cause: unknown) => {
      const message = cause instanceof Error ? cause.message : "지식 그래프를 저장하지 못했습니다.";
      setError(message);
      throw cause;
    });
  }, [enqueue]);
  const flush = useCallback(async () => {
    let observed: Promise<void>;
    do {
      observed = queueRef.current;
      await observed;
    } while (observed !== queueRef.current);
  }, []);
  const setMaintenanceBlocked = useCallback((blocked: boolean) => {
    maintenanceBlockedRef.current = blocked;
    setMaintenanceBlockedState(blocked);
  }, []);

  const createEntity = useCallback(async (input: Omit<KnowledgeEntity, "createdAt" | "updatedAt">): Promise<KnowledgeEntity> => {
    const now = new Date().toISOString();
    let resolved!: KnowledgeEntity;
    await persist((current) => {
      const matches = findCanonicalKnowledgeEntities(current.entities, input);
      if (matches.length === 1) { resolved = matches[0]; return current; }
      if (matches.length > 1) throw new Error("같은 이름 또는 별칭의 개체가 여러 개 있습니다. 기존 개체를 선택하세요.");
      resolved = withTimestamp(input, now);
      return { ...current, entities: [...current.entities, resolved] };
    });
    return resolved;
  }, [persist]);

  const ensureEntity = useCallback(async (entity: KnowledgeEntity): Promise<KnowledgeEntity> => {
    let resolved!: KnowledgeEntity;
    await persist((current) => {
      const matches = findCanonicalKnowledgeEntities(current.entities, entity);
      if (matches.length === 1) { resolved = matches[0]; return current; }
      if (matches.length > 1) throw new Error("같은 이름 또는 별칭의 개체가 여러 개 있습니다. 기존 개체를 선택하세요.");
      resolved = current.entities.find((item) => item.id === entity.id) ?? entity;
      return current.entities.some((item) => item.id === resolved.id) ? current : { ...current, entities: [...current.entities, resolved] };
    });
    return resolved;
  }, [persist]);

  const saveRelation = useCallback(async (input: Omit<KnowledgeRelation, "createdAt" | "updatedAt">) => {
    const now = new Date().toISOString();
    await persist((current) => {
      if (!current.entities.some((entity) => entity.id === input.fromEntityId) || !current.entities.some((entity) => entity.id === input.toEntityId)) return current;
      const key = knowledgeRelationKey(input.fromEntityId, input.toEntityId, input.type as KnowledgeRelationType);
      if (current.relations.some((relation) => knowledgeRelationKey(relation.fromEntityId, relation.toEntityId, relation.type) === key)) return current;
      return { ...current, relations: [...current.relations, withTimestamp(input, now)] };
    });
  }, [persist]);

  const saveQuestionLink = useCallback(async (input: Omit<KnowledgeQuestionLink, "createdAt">) => {
    const questionNumber = normalizeQuestionNumber(input.questionNumber);
    if (!questionNumber) throw new Error("문항 번호를 확인할 수 없어 연결하지 못했습니다.");
    await persist((current) => current.questionLinks.some((link) => link.entityId === input.entityId && link.entryId === input.entryId && normalizeQuestionNumber(link.questionNumber) === questionNumber && link.relation === input.relation)
      ? current
      : { ...current, questionLinks: [...current.questionLinks, { ...input, questionNumber, createdAt: new Date().toISOString() }] });
  }, [persist]);

  const removeEntryLinks = useCallback((entryId: string) => persist((current) => ({
    ...current,
    questionLinks: current.questionLinks.filter((link) => link.entryId !== entryId),
  })), [persist]);

  const removeRelation = useCallback((relationId: string) => persist((current) => ({
    ...current,
    relations: current.relations.filter((relation) => relation.id !== relationId),
  })), [persist]);
  const reconcileQuestionLinks = useCallback((items: QuestionBankItem[], protectedEntryIds: ReadonlySet<string>) => {
    const staleIds = reconcileKnowledgeGraphQuestionLinks(graphRef.current, items)
      .filter((link) => !protectedEntryIds.has(link.entryId))
      .map((link) => link.id);
    if (!staleIds.length) return Promise.resolve();
    const stale = new Set(staleIds);
    return persist((current) => ({ ...current, questionLinks: current.questionLinks.filter((link) => !stale.has(link.id)) }));
  }, [persist]);

  const removeQuestionLink = useCallback((linkId: string) => persist((current) => ({ ...current, questionLinks: current.questionLinks.filter((link) => link.id !== linkId) })), [persist]);
  const updateEntity = useCallback((id: string, patch: KnowledgeEntityUpdate) => persist((current) => {
    const currentEntity = current.entities.find((entity) => entity.id === id);
    if (!currentEntity) {
      if (typeof patch === "function") throw new Error("개념이 삭제되었거나 바뀌었습니다. 다시 불러온 뒤 시도하세요.");
      return current;
    }
    const nextEntity = { ...currentEntity, ...(typeof patch === "function" ? patch(currentEntity) : patch) };
    const matches = findCanonicalKnowledgeEntities(current.entities.filter((entity) => entity.id !== id), nextEntity);
    if (matches.length) throw new Error(matches.length === 1 ? "같은 이름 또는 별칭의 개체가 이미 있습니다." : "같은 이름 또는 별칭의 개체가 여러 개 있습니다. 기존 개체를 선택하세요.");
    return { ...current, entities: current.entities.map((entity) => entity.id === id ? { ...nextEntity, updatedAt: new Date().toISOString() } : entity) };
  }), [persist]);
  const removeEntity = useCallback((id: string) => persist((current) => ({ ...current, entities: current.entities.filter((entity) => entity.id !== id), relations: current.relations.filter((relation) => relation.fromEntityId !== id && relation.toEntityId !== id), questionLinks: current.questionLinks.filter((link) => link.entityId !== id) })), [persist]);

  return { graph, ready, loadStatus, error, maintenanceBlocked: maintenanceBlocked || restoreReloadBlocked, setRestoreReloadBlocked, reload, refresh, flush, setMaintenanceBlocked, createEntity, ensureEntity, saveRelation, saveQuestionLink, removeEntryLinks, reconcileQuestionLinks, removeRelation, removeQuestionLink, updateEntity, removeEntity };
}
