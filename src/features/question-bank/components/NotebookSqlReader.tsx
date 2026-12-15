import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import type { QuestionBankPreferences, QuestionBankSort, WrongAnswerEntry } from "../../../types";
import { normalizeEntry } from "../../../utils/entry";
import { getEntryQuestions } from "../../../utils/entryQuestions";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";
import { parseSearchQuery } from "../../../utils/search";
import StructuredQuestionRenderer from "../../entries/components/StructuredQuestionRenderer";
import MathText from "../../../components/MathText";
import ZoomableImageViewer from "../../../components/ZoomableImageViewer";
import SearchField from "../../../shared/ui/SearchField";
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
      setEntry(undefined);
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
  const visible = questionNumber === undefined ? questions.slice(page * SHEET_PAGE_SIZE, (page + 1) * SHEET_PAGE_SIZE) : target ? [target] : [];
  const originals = entry?.sourcePageImages?.length ? entry.sourcePageImages : entry?.questionImages ?? [];
  const activeImage = originals[Math.min(imagePage, originals.length - 1)];
  return <section className="detail-panel notebook-sql-reader" aria-label="자료 상세">
    <header className="notebook-sql-heading">
      <div><p>{entry?.subject}</p><h2>{entry?.title || "자료 상세"}</h2></div>
      <button type="button" className="btn-secondary" disabled={!entry} onClick={() => onOpenWorkspace(entry)}>풀이·편집 도구 열기</button>
    </header>
    {error ? <p role="alert">{error}</p> : !entry ? <p role="status">자료를 불러오는 중…</p> : <>
      {questionNumber !== undefined && !target && entry.entryKind === "problem_sheet" ? <p role="status">문항 번호를 확인하려면 풀이·편집 도구를 여세요.</p> : null}
      {visible.map((question, index) => <article className="notebook-sql-question" key={index}>
        <StructuredQuestionRenderer question={question} entry={entry} showQuestionLabel />
        {!hideAnswers && showAnswers && entry.answerKey?.filter(answer =>
          normalizeQuestionNumber(answer.questionNumber) === normalizeQuestionNumber(question.questionNumber),
        ).map(answer => <div key={answer.id}>
          <p><strong>정답</strong> <MathText text={answer.answer} /></p>
          {answer.explanation && <p><MathText text={answer.explanation} /></p>}
        </div>)}
      </article>)}
      {questions.length === 0 && (questionNumber === undefined || entry.entryKind !== "problem_sheet") && <p className="notebook-sql-plain"><MathText text={entry.question} /></p>}
      <div className="notebook-sql-actions">
        {questionNumber === undefined && questions.length > SHEET_PAGE_SIZE && <>
          <button type="button" className="btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>이전 문항</button>
          <span>{page + 1} / {Math.ceil(questions.length / SHEET_PAGE_SIZE)}</span>
          <button type="button" className="btn-secondary" disabled={(page + 1) * SHEET_PAGE_SIZE >= questions.length} onClick={() => setPage(page + 1)}>다음 문항</button>
        </>}
        {!hideAnswers && Boolean(entry.answerKey?.length) && <button type="button" className="btn-secondary" aria-expanded={showAnswers} onClick={() => setShowAnswers(!showAnswers)}>정답·해설</button>}
        {originals.length > 0 && <button type="button" className="btn-secondary" aria-expanded={showOriginal} onClick={() => setShowOriginal(!showOriginal)}>원본 이미지</button>}
      </div>
      {showOriginal && activeImage && <>
        <ZoomableImageViewer filenames={[activeImage]} />
        {originals.length > 1 && <nav className="notebook-sql-actions" aria-label="원본 이미지 페이지">
          <button type="button" className="btn-secondary" disabled={imagePage === 0} onClick={() => setImagePage(imagePage - 1)}>이전 이미지</button>
          <span>{Math.min(imagePage + 1, originals.length)} / {originals.length}</span>
          <button type="button" className="btn-secondary" disabled={imagePage + 1 >= originals.length} onClick={() => setImagePage(imagePage + 1)}>다음 이미지</button>
        </nav>}
      </>}
    </>}
  </section>;
}

export default function NotebookSqlQuestionBank({ subject, hideAnswers, onReview, onOpenWorkspace, onCounts, writeRevision, preferences, onPreferencesChange }: {
  subject: string | null;
  hideAnswers: boolean;
  onReview: (items: QuestionRow[]) => Promise<void>;
  onOpenWorkspace: (entry: WrongAnswerEntry, number: string) => void;
  onCounts: (counts: Record<string, number>) => void;
  writeRevision: number;
  preferences?: QuestionBankPreferences;
  onPreferencesChange: (preferences: Partial<QuestionBankPreferences>) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(() => filtersFromPreferences(preferences?.recentFilters));
  const [sort, setSort] = useState<QuestionBankSort>(preferences?.lastSort ?? "updated");
  const [draft, setDraft] = useState<{ filters: QuestionBankFilters; sort: QuestionBankSort }>();
  const [reviewSelection, setReviewSelection] = useState<QuestionRow[]>([]);
  const [actionError, setActionError] = useState("");
  const [actionPending, setActionPending] = useState(false);
  const [offset, setOffset] = useState(0);
  const [expectedRevision, setExpectedRevision] = useState<string>();
  const [requestVersion, setRequestVersion] = useState(0);
  const [selected, setSelected] = useState<QuestionRow>();
  const [result, setResult] = useState<{ key: string; page?: Page; error?: string }>();
  const filterDialogOpen = Boolean(draft);
  const sqlFilters = useMemo(() => ({ ...filtersForPreferences(filters), sort, includeFacets: filterDialogOpen }), [filters, sort, filterDialogOpen]);
  const key = JSON.stringify([query, subject, offset, requestVersion, writeRevision, sqlFilters]);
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
    const refresh = () => { setRequestVersion(value => value + 1); setSelected(undefined); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  const applyDraft = () => {
    if (!draft) return;
    setFilters(draft.filters);
    setSort(draft.sort);
    setQuery(draft.filters.search);
    setOffset(0);
    setSelected(undefined);
    setReviewSelection([]);
    setDraft(undefined);
    void onPreferencesChange({ recentFilters: filtersForPreferences(draft.filters), lastSort: draft.sort })
      .catch(cause => setActionError(String(cause)));
  };
  const runAction = (action: () => Promise<void>) => {
    setActionPending(true);
    setActionError("");
    void action().catch(cause => setActionError(String(cause))).finally(() => setActionPending(false));
  };
  const rowEquals = (a: QuestionRow, b: QuestionRow) => a.entryId === b.entryId && a.number === b.number;
  return <section className="question-bank-view" aria-label="문제 은행">
    <header className="question-bank-view__header"><h2>문제 은행</h2><button type="button" className="btn-secondary" onClick={() => setDraft({ filters: { ...filters, search: query }, sort })}>고급 필터·복습</button></header>
    {draft && <Dialog open title="문제 은행 필터" size="lg" onClose={() => setDraft(undefined)}
      footer={<div className="dialog-actions">
        <button type="button" className="btn-secondary" onClick={() => setDraft({ filters: DEFAULT_QUESTION_BANK_FILTERS, sort: "updated" })}>초기화</button>
        <button type="button" className="btn-primary" onClick={applyDraft}>적용</button>
      </div>}>
      <label className="question-bank-filter">정렬<select value={draft.sort} onChange={event => setDraft({ ...draft, sort: event.target.value as QuestionBankSort })}>
        {Object.entries(QUESTION_BANK_SORT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {Boolean(preferences?.savedPresets?.length) && <label className="question-bank-filter">저장한 필터<select defaultValue="" onChange={event => {
        const preset = preferences?.savedPresets?.find(item => item.id === event.target.value);
        if (preset) setDraft({ filters: filtersFromPreferences(preset.filters), sort: preset.sort });
      }}><option value="">선택</option>{preferences?.savedPresets?.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select></label>}
      <QuestionBankFilterBar items={[]} facets={{ ...page?.facets, subjects: Object.keys(page?.counts ?? {}) }} filters={draft.filters}
        onChange={change => setDraft({ ...draft, filters: { ...draft.filters, ...change } })} />
    </Dialog>}
    <SearchField value={query} onChange={value => { setQuery(value); setOffset(0); setSelected(undefined); setReviewSelection([]); }} ariaLabel="문제 은행 빠른 검색" placeholder="문제 본문·자료명 검색" />
    {actionError && <p role="alert">{actionError}</p>}
    {current?.error && <p role="alert">{current.error} <button type="button" className="btn-secondary" onClick={() => setRequestVersion(value => value + 1)}>다시 불러오기</button></p>}
    {!current && <p role="status">문항을 불러오는 중…</p>}
    {page?.protected && <p role="status">진행 중인 실전 시험을 제출한 후 검색과 복습을 이용할 수 있습니다.</p>}
    {selected && page && !page.protected ? <>
      <button type="button" className="btn-secondary" onClick={() => setSelected(undefined)}>검색 결과로 돌아가기</button>
      <NotebookEntryReader key={JSON.stringify([selected.entryId, selected.number])} entryId={selected.entryId} questionNumber={selected.number} hideAnswers={hideAnswers}
        onOpenWorkspace={entry => { if (entry) onOpenWorkspace(entry, selected.number); }} />
    </> : page && !page.protected && <>
      <p aria-live="polite">문항 {page.total.toLocaleString()}개</p>
      <div className="notebook-sql-actions">
        <button type="button" className="btn-secondary" disabled={!page.total || actionPending} onClick={() => runAction(async () => {
          const groups = parseSearchQuery(query).groups.map(group => group.map(({ value, field }) => ({ value, field })));
          const sample = await invoke<Page>("browse_notebook_questions", { groups, subject, offset: 0, limit: 10, filters: { ...sqlFilters, includeFacets: false, sample: true } });
          if (sample.protected) throw new Error("실전 시험 진행 중에는 복습 문항을 추출할 수 없습니다.");
          setReviewSelection(sample.items);
        })}>10개 추출</button>
        <button type="button" className="btn-primary" disabled={!reviewSelection.length || actionPending} onClick={() => runAction(() => onReview(reviewSelection))}>선택한 {reviewSelection.length}개 복습</button>
        {reviewSelection.length > 0 && <button type="button" className="btn-secondary" onClick={() => setReviewSelection([])}>선택 지우기</button>}
      </div>
      <div className="question-bank-list">
        {page.items.map((item, index) => <article key={index} className="question-bank-card">
          <button type="button" className="question-bank-card__main" onClick={() => setSelected(item)}>
            <header><strong>{item.number}번 · {item.title}</strong><span>{item.subject}</span></header>
            <p>{item.excerpt}</p>
          </button>
          <label className="notebook-sql-actions"><input type="checkbox" checked={reviewSelection.some(row => rowEquals(row, item))}
            disabled={reviewSelection.length >= 10 && !reviewSelection.some(row => rowEquals(row, item))}
            onChange={event => { const checked = event.target.checked; setReviewSelection(rows => checked ? [...rows, item].slice(0, 10) : rows.filter(row => !rowEquals(row, item))); }} />복습 선택</label>
        </article>)}
      </div>
      <nav className="notebook-sql-actions" aria-label="검색 결과 페이지">
        <button type="button" className="btn-secondary" disabled={offset === 0} onClick={() => { setExpectedRevision(page.revision); setOffset(Math.max(0, offset - PAGE_SIZE)); }}>이전 페이지</button>
        <span>{page.total ? Math.floor(offset / PAGE_SIZE) + 1 : 0} / {Math.ceil(page.total / PAGE_SIZE)}</span>
        <button type="button" className="btn-secondary" disabled={offset + PAGE_SIZE >= page.total} onClick={() => { setExpectedRevision(page.revision); setOffset(offset + PAGE_SIZE); }}>다음 페이지</button>
      </nav>
    </>}
  </section>;
}
