import { Button } from "../../../shared/ui/Button";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QuestionBankPresets from "./QuestionBankPresets";
import type { QuestionBankPreferences, QuestionBankSort, WrongAnswerEntry } from "../../../types";
import { buildQuestionBankItems } from "../utils/buildQuestionBankItems";
import { filterQuestionBankItems } from "../utils/filterQuestionBankItems";
import { useIndexedQuestionSearch } from "../utils/useIndexedQuestionSearch";
import { filtersForPreferences, filtersFromPreferences, selectQuestionBankItems, sortQuestionBankItems } from "../utils/questionBankSelection";
import { DEFAULT_QUESTION_BANK_FILTERS, QUESTION_BANK_SORT_LABELS, type QuestionBankFilters, type QuestionBankItem } from "../model/questionBankTypes";
import QuestionBankCard from "./QuestionBankCard";
import QuestionBankFilterBar from "./QuestionBankFilterBar";
import QuestionBankDetail from "./QuestionBankDetail";
import type { QuestionMetaPatch } from "../utils/patchQuestionClassification";
import type { TransientWriteRegistration } from "../../../hooks/useAppWriteRegistrations";
import Dialog from "../../../shared/ui/Dialog";
import FilterDialogActions from "../../../shared/ui/FilterDialogActions";
import { questionBankFilterChips } from "../model/questionBankFilterChips";
import { groupQuestionBankItems, type QuestionBankViewMode } from "../utils/questionBankGrouping";
import QuestionBankToolbar from "./QuestionBankToolbar";

interface QuestionBankViewProps {
  entries: WrongAnswerEntry[];
  projectedItems?: QuestionBankItem[];
  availabilityNotice?: string;
  onOpenImport?: () => void;
  onOpenQuestion: (item: QuestionBankItem) => void;
  preferences?: QuestionBankPreferences;
  onPreferencesChange?: (patch: Partial<QuestionBankPreferences>) => Promise<void> | void;
  onPreferenceExitError?: () => void;
  onRegisterPreferenceFlush?: (registration: TransientWriteRegistration) => void;
  onPatchQuestionClassification?: (entryId: string, questionNumber: string, patch: QuestionMetaPatch) => Promise<void> | void;
  onRegisterScrollContainer?: (key: string, element: HTMLElement | null) => void;
  onStartReview?: (items: QuestionBankItem[]) => void;
  subjectFilter?: string | null;
}

export default function QuestionBankView({ entries, projectedItems, availabilityNotice, onOpenImport, onOpenQuestion, preferences, onPreferencesChange, onPreferenceExitError, onRegisterPreferenceFlush, onPatchQuestionClassification, onRegisterScrollContainer, onStartReview, subjectFilter }: QuestionBankViewProps) {
  const [filters, setFilters] = useState<QuestionBankFilters>(() => filtersFromPreferences(preferences?.recentFilters));
  const [sort, setSort] = useState<QuestionBankSort>(preferences?.lastSort ?? "updated");
  const [viewMode, setViewMode] = useState<QuestionBankViewMode>(preferences?.lastViewMode ?? "unit");
  const [savedPresets, setSavedPresets] = useState(preferences?.savedPresets ?? []);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [narrowDetailId, setNarrowDetailId] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(30);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const preferenceViewActive = useRef(true);
  const [preferencesError, setPreferencesError] = useState<string | null>(null);
  const [maintenanceBlocked, setMaintenanceBlocked] = useState(false);
  const [filterDraft, setFilterDraft] = useState<{ filters: QuestionBankFilters; sort: QuestionBankSort; viewMode?: QuestionBankViewMode } | null>(null);
  const closeFilter = () => setFilterDraft(null);
  const [narrowViewport, setNarrowViewport] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 1100px)").matches === true);
  const preferenceTimerRef = useRef<number | null>(null);
  const pendingPreferencePatchRef = useRef<Partial<QuestionBankPreferences> | null>(null);
  const failedPreferencePatchRef = useRef<Partial<QuestionBankPreferences> | null>(null);
  const preferenceWriteTail = useRef<Promise<void>>(Promise.resolve());
  const filtersRef = useRef(filters);
  const sortRef = useRef(sort);
  const savedPresetsRef = useRef(preferences?.savedPresets ?? []);
  const maintenanceBlockedRef = useRef(false);
  const preferenceSnapshot = JSON.stringify([preferences?.recentFilters, preferences?.lastSort, preferences?.lastViewMode, preferences?.savedPresets]);
  const [previousPreferenceSnapshot, setPreviousPreferenceSnapshot] = useState(preferenceSnapshot);
  if (preferenceSnapshot !== previousPreferenceSnapshot) {
    setPreviousPreferenceSnapshot(preferenceSnapshot);
    const nextFilters = filtersFromPreferences(preferences?.recentFilters);
    const nextSort = preferences?.lastSort ?? "updated";
    const nextPresets = preferences?.savedPresets ?? [];
    setSavedPresets(nextPresets);
    setFilters((current) => JSON.stringify(filtersForPreferences(current)) === JSON.stringify(filtersForPreferences(nextFilters))
      ? current
      : { ...nextFilters, search: current.search });
    setSort((current) => current === nextSort ? current : nextSort);
    setViewMode((current) => preferences?.lastViewMode ?? current);
  }
  const selectionCriteria = JSON.stringify([filters, viewMode, subjectFilter]);
  const [previousSelectionCriteria, setPreviousSelectionCriteria] = useState(selectionCriteria);
  if (selectionCriteria !== previousSelectionCriteria) {
    setPreviousSelectionCriteria(selectionCriteria);
    setPickedIds([]);
    setNarrowDetailId(null);
  }
  const criteriaSnapshot = JSON.stringify([filters, sort, viewMode, subjectFilter]);
  const [previousCriteriaSnapshot, setPreviousCriteriaSnapshot] = useState(criteriaSnapshot);
  if (criteriaSnapshot !== previousCriteriaSnapshot) {
    setPreviousCriteriaSnapshot(criteriaSnapshot);
    setVisibleLimit(30);
  }
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const query = window.matchMedia("(max-width: 1100px)");
    const update = () => { setNarrowViewport(query.matches); setNarrowDetailId(null); };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const updateMaintenanceBlocked = useCallback((blocked: boolean) => {
    maintenanceBlockedRef.current = blocked;
    setMaintenanceBlocked(blocked);
  }, []);
  const items = useMemo(() => projectedItems ?? buildQuestionBankItems(entries), [entries, projectedItems]);
  const { search: appliedSearch, ids: indexedIds, pending: indexedSearchPending } = useIndexedQuestionSearch(items, filters.search);
  const appliedFilterSnapshot = JSON.stringify({ ...filters, search: appliedSearch });
  const filtered = useMemo(() => {
    const appliedFilters = JSON.parse(appliedFilterSnapshot) as QuestionBankFilters;
    const matches = filterQuestionBankItems(items, appliedFilters, indexedIds).filter(item =>
      (!subjectFilter || item.subject === subjectFilter)
      && (viewMode !== "important" || item.isImportant)
      && (viewMode !== "review" || item.needsReview));
    return sortQuestionBankItems(matches, sort);
  }, [items, appliedFilterSnapshot, indexedIds, sort, subjectFilter, viewMode]);
  const visibleItems = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);
  const picked = useMemo(() => pickedIds.map((id) => filtered.find((item) => item.id === id)).filter((item): item is QuestionBankItem => Boolean(item)), [filtered, pickedIds]);
  const [previousResults, setPreviousResults] = useState<QuestionBankItem[]>();
  if (!indexedSearchPending && filtered !== previousResults) {
    setPreviousResults(filtered);
    if (!narrowViewport) {
      setSelectedItemId((current) => current && filtered.some((item) => item.id === current) ? current : (filtered[0]?.id ?? null));
    }
  }
  const inspectQuestion = useCallback((item: QuestionBankItem) => {
    setSelectedItemId(item.id);
    if (narrowViewport) setNarrowDetailId(item.id);
  }, [narrowViewport]);
  const narrowDetailItem = narrowViewport ? filtered.find(item => item.id === narrowDetailId) ?? null : null;
  const detailItem = useMemo(() => filtered.find((item) => item.id === selectedItemId) ?? null, [filtered, selectedItemId]);
  const groups = useMemo(() => groupQuestionBankItems(filtered, viewMode), [filtered, viewMode]);
  const groupedItems = useMemo(() => {
    const visibleIds = new Set(visibleItems.map(item => item.id));
    return groups.map(group => ({ ...group, items: group.items.filter(item => visibleIds.has(item.id)) })).filter(group => group.items.length > 0);
  }, [groups, visibleItems]);
  useEffect(() => {
    filtersRef.current = filters;
    sortRef.current = sort;
  }, [filters, sort]);
  useEffect(() => {
    savedPresetsRef.current = savedPresets;
  }, [savedPresets]);
  const flushPendingPreferences = useCallback(async () => {
    if (preferenceTimerRef.current !== null) {
      window.clearTimeout(preferenceTimerRef.current);
      preferenceTimerRef.current = null;
    }
    const pending = pendingPreferencePatchRef.current;
    pendingPreferencePatchRef.current = null;
    if (!onPreferencesChange) return;
    const write = preferenceWriteTail.current.then(async () => {
      const failed = failedPreferencePatchRef.current;
      if (!pending && !failed) return;
      const next = { ...failed, ...pending };
      try {
        await onPreferencesChange(next);
        failedPreferencePatchRef.current = null;
        if (preferenceViewActive.current) setPreferencesError(null);
      } catch (cause) {
        failedPreferencePatchRef.current = next;
        if (preferenceViewActive.current) setPreferencesError("문제 은행 설정을 저장하지 못했습니다.");
        else onPreferenceExitError?.();
        throw new Error("문제 은행 설정을 저장하지 못했습니다.", { cause });
      }
    });
    preferenceWriteTail.current = write.then(() => undefined, () => undefined);
    await write;
  }, [onPreferenceExitError, onPreferencesChange]);
  useEffect(() => {
    preferenceViewActive.current = true;
    onRegisterPreferenceFlush?.({ flush: flushPendingPreferences, setMaintenanceBlocked: updateMaintenanceBlocked });
    return () => {
      preferenceViewActive.current = false;
      void flushPendingPreferences().catch(() => undefined);
      onRegisterPreferenceFlush?.(null);
    };
  }, [flushPendingPreferences, onRegisterPreferenceFlush, updateMaintenanceBlocked]);
  const savePreferences = (patch: Partial<QuestionBankPreferences>) => {
    if (maintenanceBlockedRef.current) {
      setPreferencesError("백업 또는 복원 중에는 문제 은행 설정을 변경할 수 없습니다.");
      return;
    }
    pendingPreferencePatchRef.current = { ...pendingPreferencePatchRef.current, ...patch };
    if (preferenceTimerRef.current !== null) window.clearTimeout(preferenceTimerRef.current);
    preferenceTimerRef.current = window.setTimeout(() => {
      void flushPendingPreferences().catch(() => undefined);
    }, 300);
  };
  const applySelection = (nextFilters: QuestionBankFilters, nextSort: QuestionBankSort) => {
    if (maintenanceBlockedRef.current) {
      setPreferencesError("백업 또는 복원 중에는 문제 은행 설정을 변경할 수 없습니다.");
      return;
    }
    filtersRef.current = nextFilters;
    sortRef.current = nextSort;
    setFilters(nextFilters);
    setSort(nextSort);
    savePreferences({ recentFilters: filtersForPreferences(nextFilters), lastSort: nextSort });
  };
  const patchFilters = (patch: Partial<QuestionBankFilters>) => {
    const persists = Object.keys(patch).some((key) => key !== "search");
    if (persists && maintenanceBlockedRef.current) {
      setPreferencesError("백업 또는 복원 중에는 문제 은행 설정을 변경할 수 없습니다.");
      return;
    }
    const next = { ...filtersRef.current, ...patch };
    filtersRef.current = next;
    setFilters(next);
    if (persists) savePreferences({ recentFilters: filtersForPreferences(next), lastSort: sortRef.current });
  };
  const savePresets = (next: typeof savedPresets) => {
    if (maintenanceBlockedRef.current) return;
    savedPresetsRef.current = next;
    setSavedPresets(next);
    savePreferences({ savedPresets: next });
  };
  const activeFilterChips = questionBankFilterChips({ ...filters, search: "" });
  return <section className="question-bank-view" aria-label="문제 은행">
    <QuestionBankToolbar
      count={indexedSearchPending ? <span role="status">검색 중…</span> : `문항 ${filtered.length.toLocaleString()}개`}
      actions={filtered.length > 0 && <>
        <Button disabled={maintenanceBlocked || indexedSearchPending}
          onClick={() => setPickedIds(selectQuestionBankItems(filtered, 10, `${Date.now()}`).map(item => item.id))}>{Math.min(10, filtered.length)}개 추출</Button>
        <Button variant="primary" disabled={indexedSearchPending} onClick={() => {
          const [selected] = selectQuestionBankItems(filtered, 1, `${Date.now()}`);
          if (selected) onOpenQuestion(selected);
        }}>한 문제 풀기</Button>
      </>}
      query={filters.search} onSearch={search => patchFilters({ search })}
      quickFilters={[
        { label: "오답만", active: filters.wrongOnly, disabled: maintenanceBlocked, toggle: () => patchFilters({ wrongOnly: !filters.wrongOnly }) },
        { label: "복습 예정", active: filters.reviewDueOnly, disabled: maintenanceBlocked, toggle: () => patchFilters({ reviewDueOnly: !filters.reviewDueOnly }) },
        { label: "중요 문제", active: viewMode === "important", disabled: maintenanceBlocked, toggle: () => {
          const next = viewMode === "important" ? "unit" : "important";
          setViewMode(next);
          savePreferences({ lastViewMode: next });
        } },
      ]}
      options={<>
        <select aria-label="정렬" value={sort} disabled={maintenanceBlocked} onChange={event => applySelection(filters, event.target.value as QuestionBankSort)}>
          {Object.entries(QUESTION_BANK_SORT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="보기 기준" value={viewMode} disabled={maintenanceBlocked} onChange={event => {
          const next = event.target.value as QuestionBankViewMode;
          setViewMode(next);
          savePreferences({ lastViewMode: next });
        }}>
          <option value="unit">단원별</option><option value="source">자료별</option>
          <option value="recent">최근 학습</option><option value="important">중요 문제</option><option value="review">검토 필요</option>
        </select>
      </>}
      filterOpen={filterDraft !== null} onFilter={() => setFilterDraft({ filters, sort, viewMode })}
      chips={activeFilterChips} onRemove={patchFilters}
      onReset={() => applySelection({ ...DEFAULT_QUESTION_BANK_FILTERS, search: filters.search }, sort)}
    />
    {availabilityNotice && <p className="question-bank-availability" role="status">{availabilityNotice}</p>}
    {maintenanceBlocked && <p className="form-hint" role="status">백업 또는 복원 중에는 저장되는 문제 은행 설정을 변경할 수 없습니다.</p>}
    {preferencesError && <p className="form-hint" role="alert">{preferencesError}{!maintenanceBlocked && <Button type="button" onClick={() => {
      void flushPendingPreferences().catch(() => undefined);
    }}>다시 저장</Button>}</p>}
    {filterDraft && <Dialog open size="lg" title="문제 은행 필터" onClose={closeFilter} footer={
      <FilterDialogActions
        disabled={maintenanceBlocked}
        onReset={() => setFilterDraft({ ...filterDraft, filters: DEFAULT_QUESTION_BANK_FILTERS })}
        onCancel={closeFilter}
        onApply={() => { applySelection(filterDraft.filters, filterDraft.sort);
          if (filterDraft.viewMode) {
            setViewMode(filterDraft.viewMode);
            savePreferences({ lastViewMode: filterDraft.viewMode });
          }
          closeFilter(); }}
      />
    }>
      <QuestionBankFilterBar items={items} filters={filterDraft.filters} disabled={maintenanceBlocked}
        onChange={(patch) => setFilterDraft({ ...filterDraft, filters: { ...filterDraft.filters, ...patch } })} />
      <QuestionBankPresets presets={savedPresets} current={{ filters: filtersForPreferences(filterDraft.filters), sort: filterDraft.sort, search: filterDraft.filters.search, viewMode: filterDraft.viewMode }}
        disabled={maintenanceBlocked} onChange={savePresets} onLoad={preset => {
          setFilterDraft({ filters: { ...filtersFromPreferences(preset.filters), search: preset.search ?? "" }, sort: preset.sort, viewMode: preset.viewMode });
        }} />

    </Dialog>}
    {picked.length > 0 && <div className="question-bank-picked"><p role="status">추출된 문항 {picked.map((item) => `${item.entryTitle} ${item.questionNumber}번`).join(" · ")}</p><div role="group" aria-label="추출 문항 작업"><Button type="button" variant="primary" size="compact" disabled={indexedSearchPending} onClick={() => onStartReview?.(picked)}>이 {picked.length}개 복습 시작</Button><Button type="button" size="compact" disabled={indexedSearchPending} onClick={() => setPickedIds(selectQuestionBankItems(filtered, Math.min(10, filtered.length), `${Date.now()}-${Math.random()}`).map((item) => item.id))}>다시 추출</Button><Button type="button" size="compact" onClick={() => setPickedIds([])}>선택 지우기</Button></div></div>}
    {filtered.length ? (
      <div aria-busy={indexedSearchPending} inert={indexedSearchPending} className={`question-bank-workspace${detailItem || narrowViewport ? "" : " question-bank-workspace--list-only"}`}>
        <div className="question-bank-list" ref={element => onRegisterScrollContainer?.("question-bank-list", element)}>
          {groupedItems.map(group => <section key={group.key} className="question-bank-group" aria-label={group.label}>
            <h3>{group.label}<span>{group.items.length}</span></h3>
            {group.items.map(item => <QuestionBankCard key={item.id} item={item} selected={item.id === selectedItemId} onOpen={onOpenQuestion} onInspect={inspectQuestion} />)}
          </section>)}
        </div>
        {!narrowViewport && detailItem && <QuestionBankDetail inline item={detailItem} onClose={() => setSelectedItemId(null)} onOpenQuestion={onOpenQuestion} onPatchClassification={onPatchQuestionClassification} />}
      </div>
    ) : <div className="ui-workspace-empty">
      <p>{items.length ? (viewMode === "important" ? "조건에 맞는 중요 문제가 없습니다." : viewMode === "review" ? "조건에 맞는 검토 필요 문항이 없습니다." : "조건에 맞는 문항이 없습니다.") : availabilityNotice ? "지금 볼 수 있는 문항이 없습니다." : "아직 등록된 문항이 없습니다."}</p>
      {items.length > 0 && (viewMode === "important" || viewMode === "review") && <Button onClick={() => {
        setViewMode("unit");
        savePreferences({ lastViewMode: "unit" });
      }} disabled={maintenanceBlocked}>전체 문항 보기</Button>}
      {!items.length && !availabilityNotice && onOpenImport && <Button variant="primary" onClick={onOpenImport}>시험지 가져오기</Button>}
      {items.length > 0 && (filters.search || activeFilterChips.length > 0) &&
        <Button onClick={() => activeFilterChips.length ? applySelection(DEFAULT_QUESTION_BANK_FILTERS, sort) : patchFilters({ search: "" })}>검색·필터 초기화</Button>}
    </div>}
    {filtered.length > 0 && visibleLimit < filtered.length && <Button type="button" disabled={indexedSearchPending} className="question-bank-load-more" onClick={() => setVisibleLimit(limit => limit + 30)}>더 보기 ({visibleItems.length} / {filtered.length})</Button>}
    {narrowViewport && <QuestionBankDetail item={narrowDetailItem} onClose={() => setNarrowDetailId(null)} onOpenQuestion={onOpenQuestion} onPatchClassification={onPatchQuestionClassification} />}
  </section>;
}
