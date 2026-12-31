import "../questionBank.css";
import { SlidersHorizontal, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../shared/ui/Button";
import StudyAiButton from "../../study-ai/StudyAiButton";
import SearchField from "../../../shared/ui/SearchField";
import { questionBankFilterChips } from "../model/questionBankFilterChips";
import type { QuestionBankFilters } from "../model/questionBankTypes";

interface QuestionBankToolbarProps {
  count: ReactNode;
  actions?: ReactNode;
  query: string;
  onSearch: (query: string) => void;
  options?: ReactNode;
  quickFilters?: Array<{ label: string; active: boolean; disabled?: boolean; toggle(): void }>;
  filterOpen: boolean;
  onFilter: () => void;
  chips: ReturnType<typeof questionBankFilterChips>;
  onRemove: (patch: Partial<QuestionBankFilters>) => void;
  onReset: () => void;
}

export default function QuestionBankToolbar({
  count, actions, query, onSearch, options, quickFilters, filterOpen, onFilter, chips, onRemove, onReset,
}: QuestionBankToolbarProps) {
  return <>
    <header className="question-bank-view__header">
      <div className="question-bank-view__title">
        <h2>문제 은행</h2>
        <strong>{count}</strong>
      </div>
      <div className="question-bank-commands">{actions}<StudyAiButton label="AI 학습 대화 열기" /></div>
    </header>
    <div className="question-bank-actions ui-filter-fields">
      <div className="question-bank-search">
        <SearchField value={query} onChange={onSearch} deferComposition placeholder="문제 본문·자료명 검색" ariaLabel="문제 은행 빠른 검색" />
      </div>
      {options}
      <Button aria-haspopup="dialog" aria-expanded={filterOpen} onClick={onFilter}>
        <SlidersHorizontal size={16} aria-hidden="true" />필터
      </Button>
    </div>
    {quickFilters && <div className="question-bank-active-filters" role="group" aria-label="빠른 필터">
      {quickFilters.map(({ label, active, disabled, toggle }) => (
        <Button key={label} size="compact" variant={active ? "primary" : "quiet"}
          aria-pressed={active} disabled={disabled} onClick={toggle}>{label}</Button>
      ))}
    </div>}
    {chips.length > 0 && <div className="question-bank-active-filters" aria-label="적용된 필터">
      {chips.map(chip => (
        <button type="button" key={Object.keys(chip.patch)[0]} className="filter-chip"
          onClick={() => onRemove(chip.patch)} aria-label={`${chip.label} 해제`}>
          {chip.label}<X size={14} aria-hidden="true" />
        </button>
      ))}
      <Button variant="quiet" size="compact" onClick={onReset}>전체 필터 초기화</Button>
    </div>}
  </>;
}
