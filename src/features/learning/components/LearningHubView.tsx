import "../learningHub.css";
import { Button } from "../../../shared/ui/Button";
import { IconButton } from "../../../shared/ui/IconButton";
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AiProviderStatus, LearningBlock, LearningImportance, LearningReviewStatus, LearningSubjectDomain, WrongAnswerEntry } from "../../../types";
import MathText from "../../../components/MathText";
import SubjectLearningDetails from "./SubjectLearningDetails";
import { DEFAULT_LEARNING_HUB_FILTERS, filterLearningBlocks, isLowQualityLearningTitle, learningHubThinkers, learningHubUnits, projectLearningBlocks, type LearningHubFilters, type LearningHubItem } from "../utils/learningHub";
import type { QuestionBankItem } from "../../question-bank/model/questionBankTypes";
import SimilarQuestionLinksPanel from "../../question-bank/components/SimilarQuestionLinksPanel";
import Dialog from "../../../shared/ui/Dialog";
import FilterDialogActions from "../../../shared/ui/FilterDialogActions";
import Menu from "../../../shared/ui/Menu";
import { MoreHorizontal, SlidersHorizontal, X } from "lucide-react";
import { LEARNING_PAGE_SIZE, useLearningCatalog, useLearningCard, useLearningCandidateCatalog, type LearningCatalogOptions } from "../utils/useLearningCatalog";
import { useAppDialog } from "../../../shared/ui/AppDialogProvider";
import SearchField from "../../../shared/ui/SearchField";

const DOMAIN_LABELS: Record<LearningSubjectDomain | "all", string> = {
  all: "모든 과목",
  math: "수학",
  language_media: "언어와 매체",
  social_culture: "사회·문화",
  life_ethics: "생활과 윤리",
  general: "일반",
};

const TYPE_LABELS: Record<LearningBlock["type"] | "all", string> = {
  all: "모든 자료",
  concept: "핵심 개념",
  formula: "공식 또는 원칙",
  routine: "풀이법",
  warning: "자주 하는 실수",
  review: "복습 체크",
  checklist: "꼭 알아야 할 내용",
  diagram: "대표 예시",
};

const IMPORTANCE_LABELS: Record<LearningImportance | "all", string> = { all: "모든 중요도", essential: "필수", recommended: "권장", reference: "참고" };
const REVIEW_LABELS: Record<LearningReviewStatus | "all", string> = { all: "모든 검토 상태", draft: "초안", needs_review: "검토 필요", reviewed: "검토 완료" };

interface LearningHubViewProps {
  entries: WrongAnswerEntry[];
  catalog?: LearningCatalogOptions;
  onOpenSource: (entryId: string, questionNumber?: string) => void;
  onUpdateBlock: (entryId: string, blockId: string, patch: Partial<LearningBlock>) => Promise<void>;
  onDuplicateBlock: (entryId: string, blockId: string) => Promise<void>;
  onDeleteBlock: (entryId: string, blockId: string) => Promise<void>;
  onOpenCandidateReview: (entryId: string) => void;
  questionBankItems?: QuestionBankItem[];
  highlightedBlock?: { entryId: string; blockId: string } | null;
  aiProviderStatus?: AiProviderStatus | null;
  onOpenAiSettings?: () => void;
  onOpenImport?: () => void;
  onRegisterScrollContainer?: (key: string, element: HTMLElement | null) => void;
  headerAccessory?: ReactNode;
}

function BlockEditor({ item, onSave, onCancel, onChangePending }: {
  item: LearningHubItem;
  onSave: (patch: Partial<LearningBlock>) => Promise<void>;
  onCancel: () => void;
  onChangePending: (dirty: boolean, saving: boolean) => void;
}) {
  const [title, setTitle] = useState(item.block.title);
  const [content, setContent] = useState(item.block.content);
  const [unit, setUnit] = useState(item.block.unit ?? "");
  const [keywords, setKeywords] = useState((item.block.keywords ?? []).join(", "));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveInFlightRef = useRef(false);
  const dirty = title !== item.block.title || content !== item.block.content
    || unit !== (item.block.unit ?? "") || keywords !== (item.block.keywords ?? []).join(", ");
  useEffect(() => {
    onChangePending(dirty, saving);
    return () => onChangePending(false, false);
  }, [dirty, saving, onChangePending]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({ title: title.trim(), content: content.trim(), unit: unit.trim() || undefined, keywords: keywords.split(",").map((value) => value.trim()).filter(Boolean) });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "학습 카드를 저장하지 못했습니다.");
    } finally {
      saveInFlightRef.current = false;
      setSaving(false);
    }
  };
  return <form className="learning-hub-editor ui-filter-fields" onSubmit={(event) => void submit(event)} aria-busy={saving || undefined}>
    <label>제목<input value={title} onChange={(event) => { setTitle(event.target.value); setSaveError(null); }} required /></label>
    <label>단원<input value={unit} onChange={(event) => { setUnit(event.target.value); setSaveError(null); }} /></label>
    <label>키워드<input value={keywords} onChange={(event) => { setKeywords(event.target.value); setSaveError(null); }} placeholder="쉼표로 구분" /></label>
    <label>핵심 내용<textarea value={content} onChange={(event) => { setContent(event.target.value); setSaveError(null); }} rows={5} /></label>
    {saveError && <div className="form-error" role="alert">{saveError}</div>}
    <div className="learning-hub-actions">
      <Button onClick={onCancel} disabled={saving}>취소</Button>
      <Button type="submit" variant="primary" disabled={saving}>저장</Button>
    </div>
  </form>;
}

function LearningBlockCard({ item, onOpenSource, onUpdateBlock, onDuplicateBlock, onDeleteBlock, questionBankItems = [], highlighted, scopedCatalog, aiProviderStatus, onOpenAiSettings, onChangePending }: { item: LearningHubItem; highlighted?: boolean; scopedCatalog?: boolean; onChangePending: (dirty: boolean, saving: boolean) => void } & Pick<LearningHubViewProps, "onOpenSource" | "onUpdateBlock" | "onDuplicateBlock" | "onDeleteBlock" | "questionBankItems" | "aiProviderStatus" | "onOpenAiSettings">) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(Boolean(highlighted));
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const actionMutexRef = useRef(false);
  const failedTaskRef = useRef<(() => Promise<void>) | null>(null);
  const { block } = item;
  const sourceQuestion = block.sourceQuestionNumber ?? block.sourceReferences?.find((reference) => reference.questionNumber)?.questionNumber;
  const mutate = async (task: () => Promise<void>) => {
    if (actionMutexRef.current) return { ok: false as const, error: new Error("다른 학습 카드 작업이 진행 중입니다.") };
    actionMutexRef.current = true;
    setBusy(true);
    setActionError(null);
    try {
      await task();
      failedTaskRef.current = null;
      return { ok: true as const };
    } catch (error) {
      failedTaskRef.current = task;
      const saveError = error instanceof Error ? error : new Error("학습 카드를 저장하지 못했습니다.");
      setActionError(saveError.message);
      return { ok: false as const, error: saveError };
    } finally {
      actionMutexRef.current = false;
      setBusy(false);
    }
  };
  const retry = () => {
    const failedTask = failedTaskRef.current;
    if (failedTask) void mutate(failedTask);
  };
  return <article id={`learning-block-${item.sourceEntryId}-${block.id}`} className={`learning-hub-card${highlighted ? " learning-hub-card--highlighted" : ""}`} aria-busy={busy || undefined}>
    <header>
      <div><span className="learning-hub-chip">{DOMAIN_LABELS[item.domain]}</span><span className="learning-hub-chip">{TYPE_LABELS[block.type]}</span><span className="learning-hub-chip">{IMPORTANCE_LABELS[block.importance ?? "reference"]}</span></div>
      <Menu label={<MoreHorizontal size={18} />} triggerAriaLabel={`${block.title || "학습 카드"} 작업`} className="learning-hub-menu">
        <button type="button" onClick={() => setEditing(true)} disabled={busy || editing}>수정</button>
        <button type="button" onClick={() => void mutate(() => onUpdateBlock(item.sourceEntryId, block.id, { reviewStatus: "reviewed" }))} disabled={busy || block.reviewStatus === "reviewed"}>검토 완료</button>
        <button type="button" onClick={() => void mutate(() => onDuplicateBlock(item.sourceEntryId, block.id))} disabled={busy}>복제</button>
        <button type="button" onClick={() => void mutate(() => onDeleteBlock(item.sourceEntryId, block.id))} disabled={busy}>삭제</button>
      </Menu>
    </header>
    <h3>{block.title || "제목 없는 학습 카드"}{isLowQualityLearningTitle(block.title) && <span className="learning-hub-quality-flag">검토 필요</span>}</h3>
    <p className="learning-hub-meta">{item.sourceSubject} · {block.unit ?? "단원 미분류"} · <span className={`learning-hub-status learning-hub-status--${block.reviewStatus ?? "draft"}`}>{REVIEW_LABELS[block.reviewStatus ?? "draft"]}</span> · {new Date(item.sourceEntry.updatedAt).toLocaleDateString("ko-KR")}</p>
    {actionError && !editing && <div className="form-error" role="alert">{actionError}<Button type="button" onClick={retry} disabled={busy}>다시 저장</Button></div>}
    {editing ? <BlockEditor item={item} onChangePending={onChangePending} onSave={async (patch) => {
      const saved = await mutate(() => onUpdateBlock(item.sourceEntryId, block.id, patch));
      if (saved.ok) {
        setEditing(false);
        return;
      }
      throw saved.error;
    }} onCancel={() => setEditing(false)} /> : <>
      {block.content && <div className="learning-hub-content learning-hub-content--preview"><MathText text={block.content} /></div>}
      <Button type="button" size="compact" className="learning-hub-disclosure" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? "간단히" : "자세히"}</Button>
      {expanded && <div className="learning-hub-card-details">
        <SubjectLearningDetails block={block} />
        {block.commonTraps?.length ? <section className="learning-hub-warning"><h4>함정 또는 오개념</h4><ul>{block.commonTraps.map((trap) => <li key={trap}>{trap}</li>)}</ul></section> : null}
        {block.relatedConcepts?.length ? <p className="learning-hub-related">관련 개념: {block.relatedConcepts.join(" · ")}</p> : null}
        {block.passageExamples?.map((example) => <section className="learning-hub-example" key={example.id}><h4>{example.isSynthetic ? "합성 지문 예시" : "지문 예시"}</h4><p>{example.text}</p>{example.explanation && <small>{example.explanation}</small>}</section>)}
        {block.choiceExamples?.map((example) => <section className="learning-hub-example" key={example.id}><h4>{example.isSynthetic ? "합성 선지 예시" : "선지 예시"}{example.verdict ? ` · ${example.verdict === "correct" ? "옳음" : example.verdict === "incorrect" ? "틀림" : "조건부"}` : ""}</h4><p>{example.text}</p>{example.reason && <small>{example.reason}</small>}</section>)}
      </div>}
      <footer><Button type="button" size="compact" onClick={() => onOpenSource(item.sourceEntryId, sourceQuestion)}>연결 문제 열기</Button><span>{item.sourceEntryTitle}</span></footer>
      <SimilarQuestionLinksPanel scopedCatalog={scopedCatalog} sourceEntry={item.sourceEntry} block={block} links={block.similarQuestionLinks ?? []} items={questionBankItems} onOpen={onOpenSource} onChange={(links) => onUpdateBlock(item.sourceEntryId, block.id, { similarQuestionLinks: links })} label="이 학습 카드의 관련 문제" aiProviderStatus={aiProviderStatus} onOpenAiSettings={onOpenAiSettings} />
    </>}
  </article>;
}

export default function LearningHubView({ entries, catalog, onOpenSource, onUpdateBlock, onDuplicateBlock, onDeleteBlock, onOpenCandidateReview, questionBankItems = [], highlightedBlock = null, aiProviderStatus, onOpenAiSettings, onOpenImport, onRegisterScrollContainer, headerAccessory }: LearningHubViewProps) {
  const { confirm } = useAppDialog();
  const [editPending, setEditPending] = useState(false);
  const savingEdit = useRef(false);
  const updateEditState = useCallback((dirty: boolean, saving: boolean) => {
    savingEdit.current = saving;
    setEditPending(dirty || saving);
  }, []);
  const changingCard = useRef(false);
  const leaveEditor = async (navigate: () => void) => {
    if (changingCard.current || savingEdit.current) return;
    changingCard.current = true;
    try {
      if (!editPending || await confirm({
        title: "학습 카드 변경",
        message: "저장하지 않은 수정 내용이 있습니다. 버리고 이동할까요?",
        confirmLabel: "버리고 이동",
        cancelLabel: "계속 편집",
      })) {
        if (!savingEdit.current) navigate();
      }
    } finally {
      changingCard.current = false;
    }
  };
  const [filters, setFilters] = useState<LearningHubFilters>(DEFAULT_LEARNING_HUB_FILTERS);
  const [offset, setOffset] = useState(0);
  const [jumpTarget, setJumpTarget] = useState(highlightedBlock);
  const items = useMemo(() => catalog ? [] : projectLearningBlocks(entries), [entries, catalog]);
  const result = useLearningCatalog(catalog, filters, offset, jumpTarget);
  const legacyFiltered = useMemo(() => filterLearningBlocks(items, filters), [items, filters]);
  const filtered = catalog
    ? (result.page?.items ?? []).map(({ entryId, ...block }) => ({ sourceEntryId: entryId, block }))
    : legacyFiltered;
  const total = catalog ? result.page?.total ?? 0 : filtered.length;
  const hasCards = catalog ? Object.values(result.page?.counts ?? {}).some(Boolean) : items.length > 0;
  const [requestedBlockKey, setRequestedBlockKey] = useState<string | null>(() => highlightedBlock ? `${highlightedBlock.entryId}:${highlightedBlock.blockId}` : null);
  const [previousHighlightedBlock, setPreviousHighlightedBlock] = useState(highlightedBlock);
  const highlightedChanged = highlightedBlock !== previousHighlightedBlock;
  const highlightedKey = highlightedBlock ? `${highlightedBlock.entryId}:${highlightedBlock.blockId}` : null;
  if (highlightedChanged) {
    setPreviousHighlightedBlock(highlightedBlock);
    setJumpTarget(highlightedBlock);
    if (highlightedKey) setRequestedBlockKey(highlightedKey);
  }
  const requestedKeyForRender = highlightedChanged && highlightedKey ? highlightedKey : requestedBlockKey;
  const selectedBlockKey = filtered.some((item) => `${item.sourceEntryId}:${item.block.id}` === requestedKeyForRender)
    ? requestedKeyForRender
    : filtered[0] ? `${filtered[0].sourceEntryId}:${filtered[0].block.id}` : null;
  if (requestedBlockKey !== selectedBlockKey && (!catalog || result.page)) setRequestedBlockKey(selectedBlockKey);
  const selectedOutline = filtered.find(candidate => `${candidate.sourceEntryId}:${candidate.block.id}` === selectedBlockKey);
  const detail = useLearningCard(catalog && selectedOutline ? { entryId: selectedOutline.sourceEntryId, blockId: selectedOutline.block.id } : undefined, catalog?.revision);
  const selectedItem = catalog ? detail?.item : legacyFiltered.find(candidate => `${candidate.sourceEntryId}:${candidate.block.id}` === selectedBlockKey);
  const localUnits = useMemo(() => learningHubUnits(items), [items]);
  const localThinkers = useMemo(() => learningHubThinkers(items), [items]);
  const units = catalog ? result.page?.units ?? [] : localUnits;
  const thinkers = catalog ? result.page?.thinkers ?? [] : localThinkers;
  useEffect(() => {
    if (!selectedBlockKey) return;
    const [entryId, blockId] = selectedBlockKey.split(":");
    document.getElementById(`learning-block-${entryId}-${blockId}`)?.scrollIntoView?.({ block: "center" });
  }, [selectedBlockKey]);
  const applyFilters = (next: LearningHubFilters) => { setFilters(next); setOffset(0); setJumpTarget(null); };
  const set = <K extends keyof LearningHubFilters>(key: K, value: LearningHubFilters[K]) => applyFilters({ ...filters, [key]: value });
  const activeFilterChips = [
    filters.search ? { key: "search", label: `검색: ${filters.search}`, clear: () => set("search", "") } : null,
    filters.domain !== "all" ? { key: "domain", label: DOMAIN_LABELS[filters.domain], clear: () => set("domain", "all") } : null,
    filters.unit !== "all" ? { key: "unit", label: filters.unit, clear: () => set("unit", "all") } : null,
    filters.type !== "all" ? { key: "type", label: TYPE_LABELS[filters.type], clear: () => set("type", "all") } : null,
    filters.importance !== "all" ? { key: "importance", label: IMPORTANCE_LABELS[filters.importance], clear: () => set("importance", "all") } : null,
    filters.reviewStatus !== "all" ? { key: "reviewStatus", label: REVIEW_LABELS[filters.reviewStatus], clear: () => set("reviewStatus", "all") } : null,
    filters.linkedOnly ? { key: "linkedOnly", label: "연결 문항", clear: () => set("linkedOnly", false) } : null,
    ...filters.thinkers.map((thinker) => ({ key: `thinker:${thinker}`, label: thinker, clear: () => set("thinkers", filters.thinkers.filter((value) => value !== thinker)) })),
    ...filters.lifeEthicsKinds.map((kind) => ({ key: `lifeEthics:${kind}`, label: kind === "passage_clue" ? "지문 단서" : "틀린 선지", clear: () => set("lifeEthicsKinds", filters.lifeEthicsKinds.filter((value) => value !== kind)) })),
  ].filter((chip): chip is { key: string; label: string; clear: () => void } => chip !== null);
  const candidateEntries = useMemo(
    () => entries.filter((entry) => (entry.answerKey?.length ?? 0) > 0),
    [entries],
  );
  const [candidatePickerOpen, setCandidatePickerOpen] = useState(false);
  const [draftFilters, setDraftFilters] = useState<LearningHubFilters | null>(null);
  const closeFilters = () => setDraftFilters(null);
  const [bulkReviewBusy, setBulkReviewBusy] = useState(false);
  const [bulkReviewError, setBulkReviewError] = useState<string | null>(null);
  type ReviewRow = Pick<LearningHubItem, "sourceEntryId"> & { block: Pick<LearningBlock, "id" | "reviewStatus"> };
  const [failedItems, setFailedItems] = useState<ReviewRow[]>([]);
  const [candidateSearch, setCandidateSearch] = useState("");
  const candidateSearchRef = useRef<HTMLInputElement>(null);
  const [candidateOffset, setCandidateOffset] = useState(0);
  const remoteCandidates = useLearningCandidateCatalog(Boolean(catalog) && candidatePickerOpen, catalog?.subject ?? null, candidateSearch, candidateOffset);
  const candidateQuery = candidateSearch.trim().toLocaleLowerCase("ko");
  const visibleCandidates = catalog ? (remoteCandidates?.rows ?? []).slice(0, LEARNING_PAGE_SIZE) : candidateEntries.filter((entry) => {
    if (!candidateQuery) return true;
    const searchable = [
      entry.title,
      entry.subject,
      entry.sheetGroup?.groupTitle,
      entry.sheetGroup?.partTitle,
      ...(entry.tags ?? []),
      ...(entry.questionMeta ?? []).map((meta) => meta.questionNumber),
    ].filter(Boolean).join(" ").toLocaleLowerCase("ko");
    return searchable.includes(candidateQuery);
  });
  const reviewVisibleItems = async (itemsToProcess?: ReviewRow[]) => {
    if (bulkReviewBusy) return;
    setBulkReviewBusy(true);
    setBulkReviewError(null);
    const targetItems = itemsToProcess ?? filtered.filter((item) => item.block.reviewStatus === "needs_review");
    if (!targetItems.length) {
      setBulkReviewBusy(false);
      return;
    }
    const grouped = new Map<string, ReviewRow[]>();
    for (const item of targetItems) {
      const list = grouped.get(item.sourceEntryId) ?? [];
      list.push(item);
      grouped.set(item.sourceEntryId, list);
    }
    const failed: ReviewRow[] = [];
    await Promise.all(
      Array.from(grouped.entries()).map(async ([entryId, items]) => {
        for (const item of items) {
          try {
            await onUpdateBlock(entryId, item.block.id, { reviewStatus: "reviewed" });
          } catch {
            failed.push(item);
          }
        }
      }),
    );
    setFailedItems(failed);
    if (failed.length > 0) {
      setBulkReviewError(`${failed.length}개 항목 검토 처리에 실패했습니다.`);
    } else {
      setBulkReviewError(null);
    }
    setBulkReviewBusy(false);
  };
  const firstSheet = entries.find(entry => entry.entryKind === "problem_sheet");
  const openImport = () => { setCandidatePickerOpen(false); onOpenImport?.(); };
  return <section className="learning-hub" aria-label="학습 허브">
    <header className="learning-hub-heading">
      <div className="learning-hub-heading__title">
        <h2>학습 허브</h2>
        <strong>학습 카드 {total}개</strong>
      </div>
      <div className="learning-hub-heading__actions">
        {(hasCards || catalog) && <Button aria-haspopup="dialog" onClick={() => setCandidatePickerOpen(true)}>학습 후보 만들기</Button>}
        {headerAccessory}
      </div>
    </header>
    {candidatePickerOpen && <Dialog open size="md" ariaLabel="학습 후보 소스 선택"
      onClose={() => setCandidatePickerOpen(false)} initialFocusRef={candidateSearchRef}
      header={<>
        <h2>시험지 선택</h2>
        <IconButton label="시험지 선택 닫기" onClick={() => setCandidatePickerOpen(false)}><X size={18} aria-hidden="true" /></IconButton>
      </>}>
      <div className="candidate-source-picker">
        <SearchField inputRef={candidateSearchRef} value={candidateSearch} ariaLabel="후보 시험지 검색"
          onChange={(search) => { setCandidateSearch(search); setCandidateOffset(0); }}
          placeholder="제목·과목·단원·태그 검색" />
        {visibleCandidates.map((entry) => <button key={entry.id} type="button" onClick={() => { setCandidatePickerOpen(false); onOpenCandidateReview(entry.id); }}>
          <span>{entry.title}</span><small>{entry.subject}</small>
        </button>)}
        {catalog && !remoteCandidates && <p role="status">시험지를 찾는 중…</p>}
        {remoteCandidates?.error && <p role="alert">{remoteCandidates.error}</p>}
        {catalog && (candidateOffset > 0 || (remoteCandidates?.rows?.length ?? 0) > LEARNING_PAGE_SIZE) && <nav className="learning-hub-empty-actions" aria-label="후보 시험지 페이지">
          <Button size="compact" disabled={candidateOffset === 0} onClick={() => setCandidateOffset(candidateOffset - LEARNING_PAGE_SIZE)}>이전</Button>
          <Button size="compact" disabled={(remoteCandidates?.rows?.length ?? 0) <= LEARNING_PAGE_SIZE} onClick={() => setCandidateOffset(candidateOffset + LEARNING_PAGE_SIZE)}>다음</Button>
        </nav>}
        {!visibleCandidates.length && (!catalog || remoteCandidates?.rows) && <div className="ui-workspace-empty">
          <p>{candidateQuery ? "검색 조건에 맞는 시험지를 찾지 못했습니다." : "답안 정보가 있는 시험지를 찾지 못했습니다."}</p>
          <p>{candidateQuery ? "검색어를 지우고 다시 확인해 보세요." : "문항 답안이 연결된 자료만 학습 후보로 만들 수 있습니다."}</p>
          <div className="learning-hub-empty-actions">
            {firstSheet && <Button onClick={() => { setCandidatePickerOpen(false); onOpenSource(firstSheet.id); }}>시험지 열기</Button>}
            {onOpenImport && <Button variant="primary" onClick={openImport}>시험지 가져오기</Button>}
          </div>
        </div>}
      </div>
    </Dialog>}
    <div className="learning-hub-filters ui-filter-fields">
      <SearchField ariaLabel="학습 내용 검색" value={filters.search} disabled={editPending} onChange={(search) => set("search", search)} placeholder="제목, 개념, 공식, 예시 검색" />
      <select aria-label="과목 필터" disabled={editPending} value={filters.domain} onChange={(event) => set("domain", event.target.value as LearningHubFilters["domain"])}>{Object.entries(DOMAIN_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <select aria-label="자료 종류 필터" disabled={editPending} value={filters.type} onChange={(event) => set("type", event.target.value as LearningHubFilters["type"])}>{Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <Button aria-haspopup="dialog" aria-expanded={draftFilters !== null} disabled={editPending} onClick={() => setDraftFilters(filters)}>
        <SlidersHorizontal size={16} aria-hidden="true" />필터
      </Button>
    </div>
    {draftFilters && <Dialog open size="md" title="학습 허브 필터" onClose={closeFilters} footer={
      <FilterDialogActions onReset={() => setDraftFilters(DEFAULT_LEARNING_HUB_FILTERS)} onCancel={closeFilters} onApply={() => { applyFilters(draftFilters); closeFilters(); }} />
    }>
      <div className="learning-hub-advanced-filters ui-filter-fields">
        <label>단원<select value={draftFilters.unit} onChange={(event) => setDraftFilters({ ...draftFilters, unit: event.target.value })}><option value="all">모든 단원</option>{units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select></label>
        <label>중요도<select value={draftFilters.importance} onChange={(event) => setDraftFilters({ ...draftFilters, importance: event.target.value as LearningHubFilters["importance"] })}>{Object.entries(IMPORTANCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>검토 상태<select value={draftFilters.reviewStatus} onChange={(event) => setDraftFilters({ ...draftFilters, reviewStatus: event.target.value as LearningHubFilters["reviewStatus"] })}>{Object.entries(REVIEW_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="learning-hub-linked"><input type="checkbox" checked={draftFilters.linkedOnly} onChange={(event) => setDraftFilters({ ...draftFilters, linkedOnly: event.target.checked })} /> 연결 문항만</label>
        {draftFilters.domain === "life_ethics" && <><div className="learning-hub-thinker-filter" aria-label="사상가 필터">{thinkers.map((thinker) => <button key={thinker} type="button" className={draftFilters.thinkers.includes(thinker) ? "active" : ""} onClick={() => setDraftFilters({ ...draftFilters, thinkers: draftFilters.thinkers.includes(thinker) ? draftFilters.thinkers.filter((value) => value !== thinker) : [...draftFilters.thinkers, thinker] })}>{thinker}</button>)}</div><div className="learning-hub-thinker-filter" aria-label="생활과 윤리 자료 유형 필터">{(["passage_clue", "incorrect_choice"] as const).map((kind) => <button key={kind} type="button" className={draftFilters.lifeEthicsKinds.includes(kind) ? "active" : ""} onClick={() => setDraftFilters({ ...draftFilters, lifeEthicsKinds: draftFilters.lifeEthicsKinds.includes(kind) ? draftFilters.lifeEthicsKinds.filter((value) => value !== kind) : [...draftFilters.lifeEthicsKinds, kind] })}>{kind === "passage_clue" ? "지문 단서" : "틀린 선지"}</button>)}</div></>}
      </div>
    </Dialog>}
    {activeFilterChips.length > 0 && <div className="learning-hub-active-filters">
      {activeFilterChips.map((chip) => <button key={chip.key} type="button" className="learning-hub-chip" disabled={editPending} onClick={chip.clear} aria-label={`${chip.label} 필터 제거`}>
        <span>{chip.label}</span><X size={14} aria-hidden="true" />
      </button>)}
      <Button variant="quiet" size="compact" disabled={editPending} onClick={() => applyFilters(DEFAULT_LEARNING_HUB_FILTERS)}>필터 초기화</Button>
      {filters.reviewStatus === "needs_review" && <Button size="compact" onClick={() => void reviewVisibleItems()} disabled={bulkReviewBusy}>
        {bulkReviewBusy ? "검토 처리 중..." : "현재 표시된 항목 모두 검토 완료"}
      </Button>}
    </div>}
    {bulkReviewError && <div className="form-error" role="alert">{bulkReviewError}<Button size="compact" onClick={() => void reviewVisibleItems(failedItems)} disabled={bulkReviewBusy}>다시 시도</Button></div>}
    {catalog && result.error ? <p role="alert">{result.error} <Button size="compact" onClick={result.retry}>다시 조회</Button></p> : catalog && !result.page ? <p role="status">학습 카드를 불러오는 중…</p> : result.page?.protected ? <p role="status">실전 시험을 마친 뒤 학습 카드를 열 수 있습니다.</p> : filtered.length ? <div className="learning-hub-workspace">
      <aside className="learning-hub-outline" aria-label="학습 카드 목록" ref={(element) => onRegisterScrollContainer?.("learning-hub-outline", element)}>{filtered.map((item) => { const key = `${item.sourceEntryId}:${item.block.id}`; return <button type="button" key={key} className={selectedBlockKey === key ? "active" : ""} aria-current={selectedBlockKey === key ? "true" : undefined} onClick={() => { if (key !== selectedBlockKey) void leaveEditor(() => setRequestedBlockKey(key)); }}><strong>{item.block.title || "제목 없는 학습 카드"}</strong><small>{item.block.unit || TYPE_LABELS[item.block.type]}</small></button>; })}
      {catalog && result.page && result.page.total > LEARNING_PAGE_SIZE && <nav className="learning-hub-pages" aria-label="학습 카드 페이지">
        <Button size="compact" disabled={result.page.offset === 0} onClick={() => void leaveEditor(() => { setJumpTarget(null); setOffset((result.page?.offset ?? 0) - LEARNING_PAGE_SIZE); })}>이전</Button>
        <span>{Math.floor(result.page.offset / LEARNING_PAGE_SIZE) + 1} / {Math.ceil(total / LEARNING_PAGE_SIZE)}</span>
        <Button size="compact" disabled={result.page.offset + LEARNING_PAGE_SIZE >= total} onClick={() => void leaveEditor(() => { setJumpTarget(null); setOffset((result.page?.offset ?? 0) + LEARNING_PAGE_SIZE); })}>다음</Button>
      </nav>}</aside>
      <main className="learning-hub-selected">{selectedItem
        ? <LearningBlockCard scopedCatalog={Boolean(catalog)} key={selectedBlockKey} item={selectedItem} onChangePending={updateEditState} highlighted={highlightedBlock?.entryId === selectedItem.sourceEntryId && highlightedBlock.blockId === selectedItem.block.id} onOpenSource={onOpenSource} onUpdateBlock={onUpdateBlock} onDuplicateBlock={onDuplicateBlock} onDeleteBlock={onDeleteBlock} questionBankItems={questionBankItems} aiProviderStatus={aiProviderStatus} onOpenAiSettings={onOpenAiSettings} />
        : detail?.error ? <p role="alert">{detail.error}</p> : <p role="status">학습 카드 내용을 불러오는 중…</p>}</main>
    </div> : <div className="ui-workspace-empty">
      <p>{!hasCards ? "아직 학습 카드가 없습니다." : "조건에 맞는 학습 카드가 없습니다."}</p>
      {!hasCards && <div className="learning-hub-empty-actions">
        {!catalog && firstSheet && <Button variant={candidateEntries.length ? "primary" : "secondary"} aria-haspopup="dialog" onClick={() => setCandidatePickerOpen(true)}>학습 후보 만들기</Button>}
        {onOpenImport && <Button variant={!catalog && candidateEntries.length ? "secondary" : "primary"} onClick={openImport}>시험지 가져오기</Button>}
      </div>}
    </div>}
  </section>;
}
