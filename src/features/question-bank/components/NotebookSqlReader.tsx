import QuestionBankPresets from "./QuestionBankPresets";
import { saveRecentStudyPosition } from "../../../utils/recentStudyPosition";
import { Button } from "../../../shared/ui/Button";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { QuestionBankPreferences, QuestionBankSort, WrongAnswerEntry } from "../../../types";
import { normalizeEntry } from "../../../utils/entry";
import { getEntryQuestions } from "../../../utils/entryQuestions";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";
import { parseSearchQuery } from "../../../utils/search";
import StructuredQuestionRenderer from "../../entries/components/StructuredQuestionRenderer";
import MathText from "../../../components/MathText";
import ZoomableImageViewer from "../../../components/ZoomableImageViewer";
import FilterDialogActions from "../../../shared/ui/FilterDialogActions";
import QuestionBankToolbar from "./QuestionBankToolbar";
import { QuestionSummary, questionBankSummary } from "./QuestionBankCard";
import { questionBankFilterChips } from "../model/questionBankFilterChips";
import Dialog from "../../../shared/ui/Dialog";
import QuestionBankFilterBar from "./QuestionBankFilterBar";
import { DEFAULT_QUESTION_BANK_FILTERS, QUESTION_BANK_SORT_LABELS, type QuestionBankFilters } from "../model/questionBankTypes";
import { filtersForPreferences, filtersFromPreferences } from "../utils/questionBankSelection";
import "./notebookSqlReader.css";

interface QuestionRow {
  entryId: string;
  title: string;
  subject: string;
  number: string;
  excerpt: string;
}

interface Page {
  items: QuestionRow[];
  total: number;
  counts: Record<string, number>;
  facets: Partial<Record<"units" | "subunits" | "concepts" | "years" | "tags", string[]>>;
  revision: string;
  protected: boolean;
}

const PAGE_SIZE = 30;
const SHEET_PAGE_SIZE = 10;

export function NotebookEntryReader({ entryId, questionNumber, hideAnswers, onOpenWorkspace }: {
  entryId: string;
  questionNumber?: string;
  hideAnswers: boolean;
  onOpenWorkspace: (entry?: WrongAnswerEntry) => void;
}) {
  const [entry, setEntry] = useState<WrongAnswerEntry>();
  const [error, setError] = useState("");
  const [page, setPage] = useState(0);
  const [showAnswers, setShowAnswers] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [imagePage, setImagePage] = useState(0);
  useEffect(() => {
    let active = true;
    let request = 0;
    const refresh = () => {
      const version = ++request;
      setError("");
      void invoke<WrongAnswerEntry | null>("read_notebook_entry", { entryId }).then(data => {
        if (!active || request !== version) return;
        if (data) setEntry(normalizeEntry(data));
        else setError("자료를 찾을 수 없습니다.");
      }).catch(cause => {
        if (active && request === version) setError(String(cause));
      });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, [entryId]);
  const questions = useMemo(() => entry ? getEntryQuestions(entry) : [], [entry]);
  const target = questionNumber === undefined ? undefined : questions.find(
    question => normalizeQuestionNumber(question.questionNumber) === normalizeQuestionNumber(questionNumber),
  );
  useEffect(() => {
    if (!entry || entry.id !== entryId || error) return;
    const index = target ? questions.indexOf(target) : page * SHEET_PAGE_SIZE;
    saveRecentStudyPosition({
      entryId: entry.id, updatedAt: entry.updatedAt, index,
      questionNumber: questions[index]?.questionNumber, scrollTop: 0, original: showOriginal,
      originalPage: showOriginal ? imagePage : undefined,
    });
  }, [entry, entryId, error, imagePage, page, questions, showOriginal, target]);
  const visible = questionNumber === undefined ? questions.slice(page * SHEET_PAGE_SIZE, (page + 1) * SHEET_PAGE_SIZE) : target ? [target] : [];
  const singleWrongAnswer = entry?.entryKind === "wrong_answer";
  const showPlainQuestion = !visible.length && (singleWrongAnswer || (questionNumber === undefined && !questions.length));
  const answersFor = (number: string) => entry?.answerKey?.filter(answer =>
    normalizeQuestionNumber(answer.questionNumber) === normalizeQuestionNumber(number),
  ) ?? [];
  const hasSingleSolution = singleWrongAnswer && Boolean(entry?.correctAnswer?.trim() ||
    entry?.explanationParts?.some(part => part.text.trim() || part.images.length));
  const hasVisibleSolution = visible.some(question => answersFor(question.questionNumber).length > 0);
  const originals = entry?.sourcePageImages?.length ? entry.sourcePageImages : entry?.questionImages ?? [];
  const activeImage = originals[Math.min(imagePage, originals.length - 1)];
  return <section className="detail-panel notebook-sql-reader" aria-label="자료 상세">
    <header className="notebook-sql-heading">
      <div><p>{entry?.subject}</p><h2>{entry?.title || "자료 상세"}</h2></div>
      <Button type="button" disabled={!entry} onClick={() => onOpenWorkspace(entry)}>풀이·편집 도구 열기</Button>
    </header>
    {error ? <p role="alert">{error}</p> : !entry ? <p role="status">자료를 불러오는 중…</p> : <>
      {questionNumber !== undefined && !target && entry.entryKind === "problem_sheet" ? <p role="status">문항 번호를 확인하려면 풀이·편집 도구를 여세요.</p> : null}
      {visible.map((question, index) => <article className="notebook-sql-question" key={index}>
        <StructuredQuestionRenderer question={question} entry={entry} showQuestionLabel />
        {!hideAnswers && showAnswers && answersFor(question.questionNumber).map(answer => <div key={answer.id}>
          <p><strong>정답</strong> <MathText text={answer.answer} /></p>
          {answer.explanation && <p><MathText text={answer.explanation} /></p>}
        </div>)}
      </article>)}
      {showPlainQuestion && <p className="notebook-sql-plain"><MathText text={entry.question} /></p>}
      {!hideAnswers && showAnswers && hasSingleSolution && !hasVisibleSolution && <section className="notebook-sql-question" aria-label="정답과 해설">
        {entry.correctAnswer?.trim() && <p><strong>정답</strong> <MathText text={entry.correctAnswer} /></p>}
        {entry.explanationParts.map(part => <div key={part.id}>
          {part.text && <p className="notebook-sql-plain"><MathText text={part.text} /></p>}
          {part.images.length > 0 && <ZoomableImageViewer filenames={part.images} />}
        </div>)}
      </section>}
      <div className="notebook-sql-actions">
        {questionNumber === undefined && questions.length > SHEET_PAGE_SIZE && <>
          <Button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>이전 문항</Button>
          <span>{page + 1} / {Math.ceil(questions.length / SHEET_PAGE_SIZE)}</span>
          <Button type="button" disabled={(page + 1) * SHEET_PAGE_SIZE >= questions.length} onClick={() => setPage(page + 1)}>다음 문항</Button>
        </>}
        {!hideAnswers && (hasVisibleSolution || hasSingleSolution) && <Button type="button" aria-expanded={showAnswers} onClick={() => setShowAnswers(!showAnswers)}>정답·해설</Button>}
        {originals.length > 0 && <Button type="button" aria-expanded={showOriginal} onClick={() => setShowOriginal(!showOriginal)}>원본 이미지</Button>}
      </div>
      {showOriginal && activeImage && <>
        <ZoomableImageViewer filenames={[activeImage]} />
        {originals.length > 1 && <nav className="notebook-sql-actions" aria-label="원본 이미지 페이지">
          <Button type="button" disabled={imagePage === 0} onClick={() => setImagePage(imagePage - 1)}>이전 이미지</Button>
          <span>{Math.min(imagePage + 1, originals.length)} / {originals.length}</span>
          <Button type="button" disabled={imagePage + 1 >= originals.length} onClick={() => setImagePage(imagePage + 1)}>다음 이미지</Button>
        </nav>}
      </>}
    </>}
  </section>;
}

export default function NotebookSqlQuestionBank({ subject, hideAnswers, onReview, onOpenWorkspace, onOpenImport, onCounts, writeRevision, preferences, onPreferencesChange }: {
  onOpenImport: () => void;
  subject: string | null;
  hideAnswers: boolean;
  onReview: (items: QuestionRow[]) => Promise<void>;
  onOpenWorkspace: (entry: WrongAnswerEntry, number: string) => void;
  onCounts: (counts: Record<string, number>) => void;
  writeRevision: number;
  preferences?: QuestionBankPreferences;
  onPreferencesChange: (preferences: Partial<QuestionBankPreferences>) => Promise<void>;
}) {
  const [viewMode, setViewMode] = useState(preferences?.lastViewMode ?? "unit");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(() => filtersFromPreferences(preferences?.recentFilters));
  const [sort, setSort] = useState<QuestionBankSort>(preferences?.lastSort ?? "updated");
  const [draft, setDraft] = useState<{ filters: QuestionBankFilters; sort: QuestionBankSort; viewMode?: QuestionBankPreferences["lastViewMode"] }>();
  const [reviewSelection, setReviewSelection] = useState<QuestionRow[]>([]);
  const [actionError, setActionError] = useState("");
  const [actionPending, setActionPending] = useState(false);
  const [offset, setOffset] = useState(0);
  const [expectedRevision, setExpectedRevision] = useState<string>();
  const [requestVersion, setRequestVersion] = useState(0);
  const [selected, setSelected] = useState<QuestionRow>();
  const viewRef = useRef<HTMLElement>(null);
  const listScroll = useRef<number | null>(null);
  const [result, setResult] = useState<{ key: string; page?: Page; error?: string }>();
  const filterDialogOpen = Boolean(draft);
  const criteria = useMemo(() => ({ ...filtersForPreferences(filters), sort, viewMode }), [filters, sort, viewMode]);
  const sqlFilters = useMemo(() => ({ ...criteria, includeFacets: filterDialogOpen }), [criteria, filterDialogOpen]);
  // Opening the filter dialog fetches extra options for the same result set.
  const key = JSON.stringify([query, subject, offset, requestVersion, writeRevision, criteria]);
  const sampleRequest = useRef(0);
  useLayoutEffect(() => {
    sampleRequest.current++;
  }, [query, subject, writeRevision, filters, viewMode]);
  const current = result?.key === key ? result : undefined;
  const page = current?.page;
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const groups = parseSearchQuery(query).groups.map(group => group.map(({ value, field }) => ({ value, field })));
      void invoke<Page>("browse_notebook_questions", { groups, subject, offset, limit: PAGE_SIZE, filters: sqlFilters }).then(data => {
        if (!active) return;
        onCounts(data.counts);
        if (offset > 0 && (data.revision !== expectedRevision || offset >= data.total)) {
          setOffset(0);
          setSelected(undefined);
          setReviewSelection([]);
          return;
        }
        setResult({ key, page: data });
      }).catch(cause => {
        if (active) setResult({ key, error: String(cause) });
      });
    }, query.trim() ? 200 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [key, query, subject, offset, expectedRevision, onCounts, sqlFilters]);
  useEffect(() => {
    const refresh = () => { if (!selected) setRequestVersion(value => value + 1); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [selected]);
  useLayoutEffect(() => {
    if (!viewRef.current || !page || page.protected) return;
    if (selected) {
      viewRef.current.scrollTop = 0;
    } else if (listScroll.current !== null) {
      viewRef.current.scrollTop = listScroll.current;
      listScroll.current = null;
    }
  }, [selected, page]);
  const updateSearch = (value: string) => {
    listScroll.current = null;
    setQuery(value);
    setOffset(0);
    setSelected(undefined);
    setReviewSelection([]);
  };
  const applyFilters = (next: QuestionBankFilters, nextSort: QuestionBankSort, nextMode = viewMode) => {
    const criteriaChanged = next.search !== query || nextMode !== viewMode
      || JSON.stringify(filtersForPreferences(next)) !== JSON.stringify(filtersForPreferences(filters));
    setViewMode(nextMode);
    setFilters(next);
    setSort(nextSort);
    if (criteriaChanged) updateSearch(next.search);
    else {
      setOffset(0);
      setSelected(undefined);
    }
    setDraft(undefined);
    void onPreferencesChange({ recentFilters: filtersForPreferences(next), lastSort: nextSort, lastViewMode: nextMode })
      .catch(cause => setActionError(String(cause)));
  };
  const closeFilter = () => setDraft(undefined);
  const runAction = (action: () => Promise<void>) => {
    setActionPending(true);
    setActionError("");
    void action().catch(cause => setActionError(String(cause))).finally(() => setActionPending(false));
  };
  const rowEquals = (a: QuestionRow, b: QuestionRow) => a.entryId === b.entryId && a.number === b.number;
  const chips = questionBankFilterChips({ ...filters, search: "" });
  const resetFilters = () => applyFilters({ ...DEFAULT_QUESTION_BANK_FILTERS, search: query }, sort);
  const showResults = page && !page.protected && !selected;
  const sampleQuestions = () => runAction(async () => {
    const request = ++sampleRequest.current;
    const groups = parseSearchQuery(query).groups.map(group => group.map(({ value, field }) => ({ value, field })));
    const sample = await invoke<Page>("browse_notebook_questions", {
      groups, subject, offset: 0, limit: 10, filters: { ...sqlFilters, includeFacets: false, sample: true },
    });
    if (sampleRequest.current !== request) return;
    if (sample.protected) throw new Error("실전 시험 진행 중에는 복습 문항을 추출할 수 없습니다.");
    setReviewSelection(sample.items);
  });

  return <section ref={viewRef} className="question-bank-view" aria-label="문제 은행">
    <QuestionBankToolbar
      count={showResults ? <span role="status">문항 {page.total.toLocaleString()}개</span> : null}
      actions={showResults && page.total > 0 && <>
        <Button disabled={actionPending} onClick={sampleQuestions}>{Math.min(10, page.total)}개 추출</Button>
        {reviewSelection.length > 0 && <>
          <Button disabled={actionPending} onClick={() => setReviewSelection([])}>선택 지우기</Button>
          <Button variant="primary" disabled={actionPending} onClick={() => runAction(() => onReview(reviewSelection))}>
            선택한 {reviewSelection.length}개 복습
          </Button>
        </>}
      </>}
      query={query} onSearch={updateSearch}
      quickFilters={[
        { label: "오답만", active: filters.wrongOnly, toggle: () => applyFilters({ ...filters, search: query, wrongOnly: !filters.wrongOnly }, sort) },
        { label: "복습 예정", active: filters.reviewDueOnly, toggle: () => applyFilters({ ...filters, search: query, reviewDueOnly: !filters.reviewDueOnly }, sort) },
        { label: "중요 문제", active: viewMode === "important", toggle: () => applyFilters({ ...filters, search: query }, sort, viewMode === "important" ? "unit" : "important") },
      ]}
      options={<select aria-label="보기 기준" value={viewMode === "important" || viewMode === "review" ? viewMode : "unit"}
        onChange={event => applyFilters({ ...filters, search: query }, sort, event.currentTarget.value as typeof viewMode)}>
        <option value="unit">전체 문항</option>
        <option value="important">중요 문제</option>
        <option value="review">검토 필요</option>
      </select>}
      filterOpen={filterDialogOpen} onFilter={() => setDraft({ filters: { ...filters, search: query }, sort })}
      chips={chips} onRemove={patch => applyFilters({ ...filters, ...patch, search: query }, sort)}
      onReset={resetFilters}
    />
    {draft && <Dialog open title="문제 은행 필터" size="lg" onClose={closeFilter}
      footer={<FilterDialogActions
        onReset={() => setDraft({ filters: DEFAULT_QUESTION_BANK_FILTERS, sort: "updated" })}
        onCancel={closeFilter} onApply={() => applyFilters(draft.filters, draft.sort, draft.viewMode)}
      />}>
      <QuestionBankFilterBar items={[]} facets={{ ...page?.facets, subjects: Object.keys(page?.counts ?? {}) }} filters={draft.filters}
        onChange={change => setDraft({ ...draft, filters: { ...draft.filters, ...change } })}>
        <label className="question-bank-filter">정렬
          <select value={draft.sort} onChange={event => setDraft({ ...draft, sort: event.target.value as QuestionBankSort })}>
            {Object.entries(QUESTION_BANK_SORT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <QuestionBankPresets presets={preferences?.savedPresets ?? []}
          current={{ filters: filtersForPreferences(draft.filters), sort: draft.sort, search: draft.filters.search, viewMode: draft.viewMode ?? viewMode }}
          disabled={actionPending}
          onChange={savedPresets => runAction(() => onPreferencesChange({ savedPresets }))}
          onLoad={preset => setDraft({ filters: { ...filtersFromPreferences(preset.filters), search: preset.search ?? "" }, sort: preset.sort, viewMode: preset.viewMode })}
        />
      </QuestionBankFilterBar>
    </Dialog>}
    {actionError && <p role="alert">{actionError}</p>}
    {current?.error && <p role="alert">{current.error} <Button onClick={() => setRequestVersion(value => value + 1)}>다시 불러오기</Button></p>}
    {!current && <p className="ui-workspace-empty" role="status">{query.trim() ? "문항을 검색하는 중…" : "문항을 불러오는 중…"}</p>}
    {page?.protected && <p className="ui-workspace-empty" role="status">진행 중인 실전 시험을 제출한 후 검색과 복습을 이용할 수 있습니다.</p>}
    {selected && page && !page.protected && <>
      <Button className="question-bank-back" onClick={() => setSelected(undefined)}>검색 결과로 돌아가기</Button>
      <NotebookEntryReader key={JSON.stringify([selected.entryId, selected.number])} entryId={selected.entryId} questionNumber={selected.number} hideAnswers={hideAnswers}
        onOpenWorkspace={entry => { if (entry) onOpenWorkspace(entry, selected.number); }} />
    </>}
    {showResults && (page.total === 0 ? (
      <div className="ui-workspace-empty">
        {query.trim() || chips.length || viewMode === "important" || viewMode === "review" ? <>
          <p>조건에 맞는 문항이 없습니다.</p>
          <Button onClick={() => applyFilters(DEFAULT_QUESTION_BANK_FILTERS, sort, "unit")}>
            검색·필터 초기화
          </Button>
        </> : <>
          <p>{subject ? `${subject} 과목에 등록된 문항이 없습니다.` : "아직 등록된 문항이 없습니다."}</p>
          <Button variant="primary" onClick={onOpenImport}>시험지 가져오기</Button>
        </>}
      </div>
    ) : <>
      <div className="question-bank-list question-bank-list--sql">
        {page.items.map(item => {
          const checked = reviewSelection.some(row => rowEquals(row, item));
          return <article key={JSON.stringify([item.entryId, item.number])} className={`question-bank-card${checked ? " is-selected" : ""}`}>
            <button type="button" className="question-bank-card__main" onClick={() => { listScroll.current = viewRef.current?.scrollTop ?? null; setSelected(item); }}>
              <header><strong>{item.number}번 · {item.title}</strong><span>{item.subject}</span></header>
              <QuestionSummary text={questionBankSummary(item.excerpt) || item.excerpt} />
            </button>
            <label className="question-bank-review-check">
              <input type="checkbox" aria-label={`${item.title} ${item.number}번 복습 선택`} checked={checked}
                disabled={actionPending || (reviewSelection.length >= 10 && !checked)}
                onChange={event => setReviewSelection(event.target.checked
                  ? [...reviewSelection, item].slice(0, 10)
                  : reviewSelection.filter(row => !rowEquals(row, item)))} />
              복습 선택
            </label>
          </article>;
        })}
      </div>
      {page.total > PAGE_SIZE && <nav className="question-bank-pagination" aria-label="검색 결과 페이지">
        <Button disabled={offset === 0} onClick={() => { setExpectedRevision(page.revision); setOffset(Math.max(0, offset - PAGE_SIZE)); }}>이전 페이지</Button>
        <span>{Math.floor(offset / PAGE_SIZE) + 1} / {Math.ceil(page.total / PAGE_SIZE)}</span>
        <Button disabled={offset + PAGE_SIZE >= page.total} onClick={() => { setExpectedRevision(page.revision); setOffset(offset + PAGE_SIZE); }}>다음 페이지</Button>
      </nav>}
    </>)}
  </section>;
}
