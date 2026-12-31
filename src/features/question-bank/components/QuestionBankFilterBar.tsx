import { useId, type ChangeEvent, type ReactNode } from "react";
import { PROBLEM_SOURCE_LABELS } from "../../../utils/problemSource";
import type { QuestionBankFilters, QuestionBankItem } from "../model/questionBankTypes";
import SearchField from "../../../shared/ui/SearchField";

interface QuestionBankFilterBarProps {
  items: QuestionBankItem[];
  facets?: Partial<Record<"subjects" | "units" | "subunits" | "concepts" | "years" | "tags", string[]>>;
  filters: QuestionBankFilters;
  onChange: (patch: Partial<QuestionBankFilters>) => void;
  disabled?: boolean;
  children?: ReactNode;
}

function values(items: QuestionBankItem[], select: (item: QuestionBankItem) => string | undefined): string[] {
  return [...new Set(items.map(select).filter((item): item is string => Boolean(item)))].sort((a, b) => a.localeCompare(b, "ko"));
}

function Select({ value, onChange, children, label, disabled = false }: { value: string; onChange: (value: string) => void; children: ReactNode; label: string; disabled?: boolean }) {
  return <label className="question-bank-filter"><span>{label}</span><select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>{children}</select></label>;
}

function NumberFilter({ label, value, onChange, disabled = false }: { label: string; value: number | null; onChange: (value: number | null) => void; disabled?: boolean }) {
  return <label className="question-bank-filter question-bank-filter--number"><span>{label}</span><input type="number" min="1" max="100" disabled={disabled} value={value ?? ""} onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value ? Math.max(1, Math.min(100, Number(event.target.value))) : null)} placeholder="제한 없음" /></label>;
}

export default function QuestionBankFilterBar({ items, facets, filters, onChange, disabled = false, children }: QuestionBankFilterBarProps) {
  const searchId = useId();
  const withSelected = (options: string[], selected: string) => [...new Set([...options, ...(selected === "all" ? [] : [selected])])];
  const subjects = withSelected(facets?.subjects ?? values(items, (item) => item.subject), filters.subject);
  const units = withSelected(facets?.units ?? values(items, (item) => item.classification.unit), filters.unit);
  const subunits = withSelected(facets?.subunits ?? values(items, (item) => item.classification.subunit), filters.subunit);
  const concepts = withSelected(facets?.concepts ?? [...new Set(items.flatMap((item) => item.classification.concepts ?? []))].sort((a, b) => a.localeCompare(b, "ko")), filters.concept);
  const years = withSelected(facets?.years ?? values(items, (item) => item.source.examYear ? String(item.source.examYear) : undefined), filters.year);
  const tags = withSelected(facets?.tags ?? [...new Set(items.flatMap((item) => item.classification.tags ?? []))].sort((a, b) => a.localeCompare(b, "ko")), filters.tag);

  return <section className="question-bank-filters ui-filter-fields" aria-label="문제 은행 필터">
    <div className="question-bank-filter-top">
      <div className="question-bank-filter question-bank-filter-search">
        <label htmlFor={searchId}>검색어</label>
        <SearchField id={searchId} value={filters.search} onChange={(search) => onChange({ search })}
          placeholder="문제, 단원, 개념, 출처 검색" ariaLabel="문제 은행 검색" />
      </div>
      {children}
    </div>
    <div className="question-bank-filter-grid question-bank-filter-grid--basic">
      <Select label="과목" value={filters.subject} disabled={disabled} onChange={(subject) => onChange({ subject })}><option value="all">전체 과목</option>{subjects.map((subject) => <option key={subject} value={subject}>{subject}</option>)}</Select>
      <Select label="출처" value={filters.sourceType} disabled={disabled} onChange={(sourceType) => onChange({ sourceType: sourceType as QuestionBankFilters["sourceType"] })}><option value="all">전체 출처</option>{Object.entries(PROBLEM_SOURCE_LABELS).map(([type, label]) => <option key={type} value={type}>{label}</option>)}</Select>
      <Select label="단원" value={filters.unit} disabled={disabled} onChange={(unit) => onChange({ unit })}><option value="all">전체 단원</option>{units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</Select>
      <NumberFilter label="최소 난이도" value={filters.minDifficulty} disabled={disabled} onChange={(minDifficulty) => onChange({ minDifficulty })} />
    </div>
    <div className="question-bank-filter-checks">
      <label className="question-bank-filter question-bank-filter--check"><input type="checkbox" disabled={disabled} checked={filters.wrongOnly} onChange={(event) => onChange({ wrongOnly: event.target.checked })} /> 오답만</label>
      <label className="question-bank-filter question-bank-filter--check"><input type="checkbox" disabled={disabled} checked={filters.reviewDueOnly} onChange={(event) => onChange({ reviewDueOnly: event.target.checked })} /> 복습 예정</label>
    </div>
    <details className="question-bank-advanced-filters">
      <summary>고급 필터</summary>
      <div className="question-bank-filter-grid">
        <Select label="소단원" value={filters.subunit} disabled={disabled} onChange={(subunit) => onChange({ subunit })}><option value="all">전체 소단원</option>{subunits.map((subunit) => <option key={subunit} value={subunit}>{subunit}</option>)}</Select>
        <Select label="개념" value={filters.concept} disabled={disabled} onChange={(concept) => onChange({ concept })}><option value="all">전체 개념</option>{concepts.map((concept) => <option key={concept} value={concept}>{concept}</option>)}</Select>
        <Select label="답 유형" value={filters.answerType} disabled={disabled} onChange={(answerType) => onChange({ answerType: answerType as QuestionBankFilters["answerType"] })}><option value="all">전체 유형</option><option value="multiple_choice">객관식</option><option value="short_answer">단답형</option><option value="essay">서술형</option><option value="unknown">미분류</option></Select>
        <NumberFilter label="최소 중요도" value={filters.minImportance} disabled={disabled} onChange={(minImportance) => onChange({ minImportance })} />
        <NumberFilter label="최소 품질" value={filters.minQuality} disabled={disabled} onChange={(minQuality) => onChange({ minQuality })} />
        <Select label="정답" value={filters.answerState} disabled={disabled} onChange={(answerState) => onChange({ answerState: answerState as QuestionBankFilters["answerState"] })}><option value="all">제한 없음</option><option value="has">있음</option><option value="missing">없음</option></Select>
        <Select label="해설" value={filters.explanationState} disabled={disabled} onChange={(explanationState) => onChange({ explanationState: explanationState as QuestionBankFilters["explanationState"] })}><option value="all">제한 없음</option><option value="has">있음</option><option value="missing">없음</option></Select>
        <Select label="이미지" value={filters.hasImages} disabled={disabled} onChange={(hasImages) => onChange({ hasImages: hasImages as QuestionBankFilters["hasImages"] })}><option value="all">제한 없음</option><option value="has">있음</option><option value="missing">없음</option></Select>
        <Select label="출제 연도" value={filters.year} disabled={disabled} onChange={(year) => onChange({ year })}><option value="all">전체 연도</option>{years.map((year) => <option key={year} value={year}>{year}년</option>)}</Select>
        <Select label="태그" value={filters.tag} disabled={disabled} onChange={(tag) => onChange({ tag })}><option value="all">전체 태그</option>{tags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}</Select>
      </div>
    </details>
  </section>;
}
