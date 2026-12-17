import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KnowledgeEntityUpdate } from "../../../hooks/useKnowledgeGraph";
import { Link2, Plus, Unlink } from "lucide-react";
import type { KnowledgeEntity, KnowledgeEntityType, KnowledgeGraphStore, KnowledgeRelationType } from "../../../types";
import { readLinkedLearningQuestions, searchLearningQuestions, type LearningQuestion } from "../utils/learningGraphCatalog";
import { normalizeKnowledgeLabel } from "../../../models/knowledgeGraph";
import { normalizeQuestionNumber } from "../../../utils/questionNumber";
import { useAppDialog } from "../../../shared/ui/AppDialogProvider";

interface KnowledgeGraphViewProps {
  graph: KnowledgeGraphStore;
  onEnsureEntity(entity: KnowledgeEntity): Promise<KnowledgeEntity>;
  questionBankItems: LearningQuestion[];
  scopedQuestions?: boolean;
  catalogRevision?: number;
  onCreateEntity(input: Omit<KnowledgeEntity, "createdAt" | "updatedAt">): Promise<KnowledgeEntity>;
  onSaveRelation(input: { id: string; fromEntityId: string; toEntityId: string; type: KnowledgeRelationType; provenance: "manual" }): Promise<void>;
  onSaveQuestionLink(input: { id: string; entityId: string; entryId: string; questionNumber: string; relation: "tests"; provenance: "manual" }): Promise<void>;
  onRemoveRelation(id: string): Promise<void>;
  onRemoveQuestionLink(id: string): Promise<void>;
  onUpdateEntity(id: string, patch: KnowledgeEntityUpdate): Promise<void>;
  onRemoveEntity(id: string): Promise<void>;
  onOpenQuestion(item: LearningQuestion): void;
  onStartReview(items: LearningQuestion[]): void;
  subjectFilter?: string | null;
  headerAccessory?: ReactNode;
  persistenceError?: string | null;
  writeBlocked?: boolean;
  onRetryPersistence?(): Promise<void>;
}

const relationLabels: Array<[KnowledgeRelationType, string]> = [
  ["related", "관련"],
  ["requires", "선행"],
  ["contrasts_with", "대조"],
  ["extends", "확장"],
];

const entityTypeLabels: Record<KnowledgeEntityType, string> = {
  concept: "개념",
  person: "인물",
  theory: "이론",
  strategy: "전략",
  topic: "주제",
  work: "저작",
};

export function SubjectDraftInput({
  entity,
  onCommit,
}: {
  entity: KnowledgeEntity;
  onCommit(entityId: string, subject: string | undefined): Promise<void>;
}) {
  const [draft, setDraft] = useState(entity.subject ?? "");
  const commit = () => {
    const subject = draft.trim() || undefined;
    if (subject === entity.subject) return;
    void onCommit(entity.id, subject);
  };
  return (
    <label>
      과목
      <input
        value={draft}
        placeholder="전체 과목"
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
      />
    </label>
  );
}

export default function KnowledgeGraphView({
  graph,
  onEnsureEntity,
  questionBankItems,
  scopedQuestions,
  catalogRevision,
  onCreateEntity,
  onSaveRelation,
  onSaveQuestionLink,
  onRemoveRelation,
  onRemoveQuestionLink, onUpdateEntity, onRemoveEntity,
  onOpenQuestion,
  onStartReview,
  subjectFilter,
  headerAccessory,
  persistenceError,
  writeBlocked = false,
  onRetryPersistence,
}: KnowledgeGraphViewProps) {
  const { prompt, confirm } = useAppDialog();
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(graph.entities[0]?.id ?? null);
  const [relationType, setRelationType] = useState<KnowledgeRelationType>("related");
  const [entityType, setEntityType] = useState<KnowledgeEntityType>("concept");
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerOffset, setPickerOffset] = useState(0);
  const [picker, setPicker] = useState<{ key: string; items?: LearningQuestion[]; total?: number; error?: string }>();
  const [linked, setLinked] = useState<{ key: string; items?: LearningQuestion[]; error?: string }>();
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [retryMutation, setRetryMutation] = useState<(() => Promise<void>) | null>(null);
  const [undoAlias, setUndoAlias] = useState<{ entityId: string; alias: string } | null>(null);
  const [aliasBusy, setAliasBusy] = useState(false);
  const aliasBusyRef = useRef(false);
  const aliasEpoch = useRef(0);
  if (writeBlocked && undoAlias !== null) setUndoAlias(null);
  useEffect(() => {
    if (writeBlocked) { aliasEpoch.current += 1; }
    return () => { aliasEpoch.current += 1; };
  }, [writeBlocked]);
  const runMutation = useCallback(async (operation: () => Promise<void>) => {
    try {
      await operation();
      setMutationError(null);
      setRetryMutation(null);
    } catch (cause) {
      setMutationError(cause instanceof Error ? cause.message : "지식 그래프를 저장하지 못했습니다.");
      setRetryMutation(() => operation);
    }
  }, []);
  const changeAlias = async (entityId: string, alias: string, restore: boolean) => {
    if (writeBlocked || aliasBusyRef.current) return;
    aliasBusyRef.current = true;
    setAliasBusy(true);
    const epoch = aliasEpoch.current;
    try {
      await runMutation(async () => {
        if (aliasEpoch.current !== epoch) throw new Error("지식 그래프가 바뀌었습니다. 별칭을 다시 확인해 주세요.");
        await onUpdateEntity(entityId, current => ({ aliases: restore
          ? current.aliases.some(value => normalizeKnowledgeLabel(value) === normalizeKnowledgeLabel(alias)) ? current.aliases : [...current.aliases, alias]
          : current.aliases.filter(value => value !== alias) }));
        if (aliasEpoch.current === epoch) setUndoAlias(restore ? null : { entityId, alias });
      });
    } finally { aliasBusyRef.current = false; setAliasBusy(false); }
  };
  const visibleGraphEntities = useMemo(() => graph.entities.filter((entity) => !subjectFilter || entity.subject === subjectFilter), [graph.entities, subjectFilter]);
  const selected = visibleGraphEntities.find((entity) => entity.id === selectedId) ?? visibleGraphEntities[0];
  const entities = useMemo(() => {
    const key = normalizeKnowledgeLabel(query);
    if (!key) return visibleGraphEntities;
    return visibleGraphEntities.filter((entity) => normalizeKnowledgeLabel([entity.name, ...entity.aliases].join(" ")).includes(key));
  }, [visibleGraphEntities, query]);
  const relatedEntities = selected
    ? graph.relations.flatMap((relation) => {
        const otherId = relation.fromEntityId === selected.id ? relation.toEntityId : relation.toEntityId === selected.id ? relation.fromEntityId : null;
        return otherId ? [{ relation, entity: graph.entities.find((item) => item.id === otherId) }] : [];
      }).filter((item): item is { relation: typeof graph.relations[number]; entity: typeof graph.entities[number] } => Boolean(item.entity))
    : [];
  const selectedLinks = selected ? graph.questionLinks.filter(link => link.entityId === selected.id) : [];
  const linksJson = JSON.stringify(selectedLinks.map(({ entryId, questionNumber }) => ({ entryId, questionNumber })));
  const linkKey = JSON.stringify([linksJson, subjectFilter, catalogRevision]);
  const pickerKey = JSON.stringify([pickerQuery, pickerOffset, subjectFilter, catalogRevision]);
  const hasSelection = Boolean(selected);
  useEffect(() => {
    if (!scopedQuestions || !hasSelection) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void searchLearningQuestions(pickerQuery, subjectFilter ?? null, pickerOffset)
        .then(page => { if (active) setPicker({ key: pickerKey, ...page }); })
        .catch(error => { if (active) setPicker({ key: pickerKey, error: String(error) }); });
    }, 150);
    return () => { active = false; window.clearTimeout(timer); };
  }, [scopedQuestions, hasSelection, pickerQuery, subjectFilter, pickerOffset, pickerKey]);
  useEffect(() => {
    if (!scopedQuestions || !hasSelection) return;
    const request = new AbortController();
    void readLinkedLearningQuestions(JSON.parse(linksJson), subjectFilter ?? null, request.signal)
      .then(items => { if (!request.signal.aborted) setLinked({ key: linkKey, items }); })
      .catch(error => { if (!request.signal.aborted) setLinked({ key: linkKey, error: String(error) }); });
    return () => request.abort();
  }, [scopedQuestions, hasSelection, linksJson, subjectFilter, linkKey]);
  const linkedResult = linked?.key === linkKey ? linked : undefined;
  const pickerResult = picker?.key === pickerKey ? picker : undefined;
  const linkItems = scopedQuestions ? linkedResult?.items ?? [] : questionBankItems;
  const linkedItems = selectedLinks.map(link =>
    linkItems.find(item => item.entryId === link.entryId && normalizeQuestionNumber(item.questionNumber) === normalizeQuestionNumber(link.questionNumber)),
  ).filter((item): item is LearningQuestion => Boolean(item));
  const pickerItems = scopedQuestions ? pickerResult?.items ?? [] : questionBankItems.filter(item =>
    !pickerQuery || `${item.questionText} ${item.entryTitle} ${item.questionNumber} ${item.subject} ${item.source?.sourceLabel ?? ""} ${item.source?.publisher ?? ""} ${item.source?.examName ?? ""} ${item.source?.examYear ?? ""} ${item.classification?.unit ?? ""}`.toLowerCase().includes(pickerQuery.toLowerCase()));

  const createEntity = async () => {
    const name = await prompt({ title: "개념 추가", message: "새 개념 이름을 입력하세요." });
    if (!name?.trim()) return;
    const id = `knowledge:${crypto.randomUUID()}`;
    await runMutation(async () => {
      const created = await onCreateEntity({ id, type: entityType, name: name.trim(), aliases: [], subject: subjectFilter ?? undefined, provenance: "manual" });
      setSelectedId(created.id);
    });
  };

  const saveRelationWithEntities = async (target: KnowledgeEntity) => {
    if (!selected) return;
    await runMutation(async () => {
      const source = await onEnsureEntity(selected);
      const resolvedTarget = await onEnsureEntity(target);
      await onSaveRelation({ id: `knowledge-relation:${crypto.randomUUID()}`, fromEntityId: source.id, toEntityId: resolvedTarget.id, type: relationType, provenance: "manual" });
    });
  };

  const saveQuestionLinkWithEntity = async (item: LearningQuestion) => {
    if (!selected) return;
    await runMutation(async () => {
      const source = await onEnsureEntity(selected);
      await onSaveQuestionLink({ id: `knowledge-link:${crypto.randomUUID()}`, entityId: source.id, entryId: item.entryId, questionNumber: item.questionNumber, relation: "tests", provenance: "manual" });
    });
  };

  const removeSelectedEntity = async () => {
    if (!selected) return;
    const relationCount = graph.relations.filter((relation) => relation.fromEntityId === selected.id || relation.toEntityId === selected.id).length;
    const questionLinkCount = graph.questionLinks.filter((link) => link.entityId === selected.id).length;
    if (!(await confirm({ title: "개념 삭제", message: `“${selected.name}” 및 연결 관계 ${relationCount}개, 문항 연결 ${questionLinkCount}개를 삭제합니다.`, confirmLabel: "삭제", cancelLabel: "취소", variant: "destructive" }))) return;
    await runMutation(() => onRemoveEntity(selected.id));
  };

  return (
    <section className="knowledge-graph-workspace" aria-label="지식 그래프">
      <header className="knowledge-graph-toolbar">
        <div>
          <strong>개념 관계</strong>
          <span>개념과 실제 문항을 연결해 봅니다.</span>
        </div>{headerAccessory}
        <label>종류 <select value={entityType} onChange={(event) => setEntityType(event.target.value as KnowledgeEntityType)}>{(Object.keys(entityTypeLabels) as KnowledgeEntityType[]).map((type) => <option key={type} value={type}>{entityTypeLabels[type]}</option>)}</select></label><button type="button" className="ui-button ui-button--secondary" disabled={writeBlocked} onClick={() => void createEntity()}><Plus size={16} />개념 추가</button>
      </header>
      {writeBlocked && <p role="status">지식 그래프를 다시 불러온 뒤 편집할 수 있습니다.</p>}
      {undoAlias && !writeBlocked && graph.entities.some(entity => entity.id === undoAlias.entityId) && <div className="knowledge-graph-alias-undo" role="status">‘{undoAlias.alias}’ 별칭을 삭제했습니다. <button type="button" className="btn-secondary" disabled={aliasBusy} onClick={() => void changeAlias(undoAlias.entityId, undoAlias.alias, true)}>별칭 삭제 실행 취소</button></div>}
      {persistenceError && <p className="form-error knowledge-graph-persistence-error" role="alert">{persistenceError} {onRetryPersistence && <button type="button" className="btn-secondary btn-sm" onClick={() => void runMutation(onRetryPersistence)}>다시 시도</button>}</p>}
      <div className="knowledge-graph-layout">
        <aside className="knowledge-graph-outline">
          <label htmlFor="knowledge-graph-search">개념 검색</label>
          <input id="knowledge-graph-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="개념, 인물, 이론" />
          <div role="listbox" aria-label="개념 목록">
            {entities.map((entity) => (
              <button key={entity.id} type="button" role="option" aria-selected={selected?.id === entity.id} className={selected?.id === entity.id ? "is-selected" : ""} onClick={() => setSelectedId(entity.id)}>
                <span>{entity.name}</span><small>{entityTypeLabels[entity.type]}</small>
              </button>
            ))}
            {!entities.length && <p className="knowledge-graph-empty">일치하는 개념이 없습니다.</p>}
          </div>
        </aside>
        <main className="knowledge-graph-detail" inert={writeBlocked}>
          {selected ? <>
            <div className="knowledge-graph-detail__heading"><div><span className="eyebrow">{entityTypeLabels[selected.type]}</span><h2>{selected.name}</h2><p>{selected.description || "아직 설명이 없습니다."}</p></div><span className="knowledge-graph-provenance">{selected.provenance === "import" ? "기존 자료에서 찾음" : "수동 연결"}</span><button type="button" className="ui-button ui-button--secondary" onClick={() => void removeSelectedEntity()}>삭제</button></div>
            {mutationError && <p className="form-error" role="alert">{mutationError} {retryMutation && <button type="button" className="btn-secondary btn-sm" onClick={() => void runMutation(retryMutation)}>다시 시도</button>}</p>}
            <SubjectDraftInput
              key={`${selected.id}:${selected.subject ?? ""}`}
              entity={selected}
              onCommit={(entityId, subject) => runMutation(() => onUpdateEntity(entityId, { subject }))}
            />
            <section><h3>별칭</h3><div className="knowledge-graph-question-picker">{selected.aliases.map((alias) => <span className="knowledge-graph-alias" key={alias}><span>{alias}</span><button type="button" aria-label={`${alias} 별칭 삭제`} disabled={aliasBusy} onClick={() => void changeAlias(selected.id, alias, false)}><Unlink size={14} aria-hidden="true" />삭제</button></span>)}<button type="button" disabled={aliasBusy} onClick={() => void (async () => { const alias = await prompt({ title: "별칭 추가", message: "별칭을 입력하세요." }); const next = alias?.trim(); if (!next) return; await runMutation(() => onUpdateEntity(selected.id, current => ({ aliases: current.aliases.some(item => normalizeKnowledgeLabel(item) === normalizeKnowledgeLabel(next)) ? current.aliases : [...current.aliases, next] }))); })()}>별칭 추가</button></div></section>
            <section><h3>관련 개념</h3><div className="knowledge-graph-relations">{relatedEntities.length ? relatedEntities.map(({ relation, entity }) => <div className="knowledge-graph-relation" key={relation.id}><button type="button" onClick={() => setSelectedId(entity.id)}>{entity.name}</button><span>{relationLabels.find(([type]) => type === relation.type)?.[1] ?? relation.type}</span><button type="button" className="ui-icon-button" aria-label={`${entity.name} 연결 해제`} onClick={() => void runMutation(() => onRemoveRelation(relation.id))}><Unlink size={15} /></button></div>) : <p className="knowledge-graph-muted">연결된 개념이 없습니다.</p>}</div>
              <div className="knowledge-graph-link-controls"><select value={relationType} onChange={(event) => setRelationType(event.target.value as KnowledgeRelationType)} aria-label="관계 유형">{relationLabels.map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select><select aria-label="연결할 개념" defaultValue="" onChange={(event) => { const targetId = event.currentTarget.value; event.currentTarget.value = ""; const target = graph.entities.find((entity) => entity.id === targetId); if (target) void saveRelationWithEntities(target); }}><option value="">개념 연결</option>{graph.entities.filter((entity) => entity.id !== selected.id && (!subjectFilter || entity.subject === subjectFilter)).map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}</select></div>
            </section>
            <section><div className="knowledge-graph-section-heading"><h3>연결 문항 <span>{linkedItems.length}</span></h3>{linkedItems.length > 0 && <button type="button" className="ui-button ui-button--secondary" onClick={() => onStartReview(linkedItems)}>이 문항 복습</button>}</div><div className="knowledge-graph-questions">{selected && graph.questionLinks.filter((link) => link.entityId === selected.id).map((link) => { const item = linkItems.find((candidate) => candidate.entryId === link.entryId && normalizeQuestionNumber(candidate.questionNumber) === normalizeQuestionNumber(link.questionNumber)); return item ? <div key={link.id}><button type="button" onClick={() => onOpenQuestion(item)}><strong>{item.questionNumber}번</strong><span>{item.questionText.slice(0, 90)}</span></button><button type="button" aria-label={`${item.questionNumber}번 연결 해제`} onClick={() => void runMutation(() => onRemoveQuestionLink(link.id))}><Unlink size={14}/></button></div> : null; })}{scopedQuestions && linkedResult?.error ? <p role="alert">{linkedResult.error}</p> : scopedQuestions && !linkedResult ? <p role="status">연결 문항을 불러오는 중…</p> : !linkedItems.length && <p className="knowledge-graph-muted">아직 연결된 문항이 없습니다.</p>}</div></section>
            {(scopedQuestions || questionBankItems.length > 0) && <section>
              <h3>문항 연결</h3>
              <input value={pickerQuery} onChange={event => { setPickerQuery(event.target.value); setPickerOffset(0); }} placeholder="문항, 과목, 출처 검색" aria-label="연결할 문항 검색" />
              {scopedQuestions && (pickerResult?.error ? <p role="alert">{pickerResult.error}</p> : !pickerResult ? <p role="status">문항을 불러오는 중…</p> : null)}
              <div className="knowledge-graph-question-picker">{pickerItems.map(item => <button type="button" key={item.id} onClick={() => void saveQuestionLinkWithEntity(item)}><Link2 size={14} />{item.questionNumber}번 · {item.entryTitle}</button>)}</div>
              {scopedQuestions && (pickerOffset > 0 || (pickerResult?.total ?? 0) > 20) && <nav aria-label="연결할 문항 페이지">
                <button type="button" disabled={!pickerOffset} onClick={() => setPickerOffset(pickerOffset - 20)}>이전</button>
                <button type="button" disabled={pickerOffset + 20 >= (pickerResult?.total ?? 0)} onClick={() => setPickerOffset(pickerOffset + 20)}>다음</button>
              </nav>}
            </section>}
          </> : <div className="knowledge-graph-empty-detail"><strong>개념을 선택하세요</strong><p>왼쪽 목록에서 개념을 선택하거나 새로 추가하세요.</p></div>}
        </main>
      </div>
    </section>
  );
}
