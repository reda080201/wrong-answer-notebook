import { useState } from "react";
import { Settings, SlidersHorizontal } from "lucide-react";
import type { ListFilter, SortKey, EntryKind } from "../types";
import Menu from "../shared/ui/Menu";
import Dialog from "../shared/ui/Dialog";
import FilterDialogActions from "../shared/ui/FilterDialogActions";
import {
  type DifficultyFilter,
  type DifficultyScoreFilter,
  getListFilterOptionsForSection,
  getSortOptionsForSection,
  isDifficultyScoreFilterVisibleForSection,
  isDifficultyScoreFilter,
} from "../utils/appUi";
import SearchField from "../shared/ui/SearchField";

const difficultyOptions: { value: DifficultyScoreFilter; label: string; range?: string }[] = [
  { value: "all", label: "모든 점수" },
  { value: "easy", label: "쉬움", range: "1~30" },
  { value: "normal", label: "보통", range: "31~60" },
  { value: "hard", label: "어려움", range: "61~85" },
  { value: "very-hard", label: "매우 어려움", range: "86~100" },
];

interface AppToolbarProps {
  activeSection: EntryKind;
  search: string;
  setSearch: (value: string) => void;
  sortKey: SortKey;
  setSortKey: (value: SortKey) => void;
  /** Compatibility-only: legacy categorical difficulty no longer affects filtering. */
  difficultyFilter?: DifficultyFilter;
  setDifficultyFilter?: (value: DifficultyFilter) => void;
  difficultyScoreFilter: DifficultyScoreFilter;
  setDifficultyScoreFilter: (value: DifficultyScoreFilter) => void;
  listFilter: ListFilter;
  setListFilter: (value: ListFilter) => void;
  todayReviewCount: number | null;
  onOpenReviewMenu?: () => void;
  startReview: (mode: "today" | "random" | "difficult" | "important") => void;
  onOpenSettings?: () => void;
  examHistoryCount?: number;
  onOpenExamHistory?: () => void;
}

export default function AppToolbar({
  activeSection,
  search,
  setSearch,
  sortKey,
  setSortKey,
  difficultyScoreFilter,
  setDifficultyScoreFilter,
  listFilter,
  setListFilter,
  todayReviewCount,
  onOpenReviewMenu,
  startReview,
  onOpenSettings,
  examHistoryCount = 0,
  onOpenExamHistory,
}: AppToolbarProps) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftSort, setDraftSort] = useState(sortKey);
  const [draftDifficulty, setDraftDifficulty] = useState(difficultyScoreFilter);
  const [draftList, setDraftList] = useState(listFilter);
  const sortOptions = getSortOptionsForSection(activeSection);
  const listFilterOptions = getListFilterOptionsForSection(activeSection);
  const statusLabel = activeSection === "concept" ? "학습 상태" : "복습 상태";
  const showDifficultyScoreFilter = isDifficultyScoreFilterVisibleForSection(activeSection);
  const showReviewLauncher = activeSection === "wrong_answer" || activeSection === "problem_sheet";
  const openFilters = () => {
    setDraftSort(sortKey);
    setDraftDifficulty(difficultyScoreFilter);
    setDraftList(listFilter);
    setFilterOpen(true);
  };
  const resetFilters = () => {
    setDraftSort(sortOptions[0]?.value ?? sortKey);
    setDraftDifficulty("all");
    setDraftList("all");
  };
  const applyFilters = () => {
    setSortKey(draftSort);
    setDifficultyScoreFilter(draftDifficulty);
    setListFilter(draftList);
    setFilterOpen(false);
  };
  const placeholder =
    activeSection === "concept"
      ? "개념명, 설명, 태그로 검색…"
      : activeSection === "lecture"
        ? "특강 제목, 개념, 내용 검색…"
        : "문제, 답, 태그로 검색…";
  const activeChips = [
    sortKey !== sortOptions[0]?.value ? { key: "sort", label: `정렬: ${sortOptions.find((item) => item.value === sortKey)?.label ?? sortKey}`, clear: () => setSortKey(sortOptions[0]?.value ?? sortKey) } : null,
    showDifficultyScoreFilter && difficultyScoreFilter !== "all" ? { key: "difficulty", label: `난이도: ${difficultyOptions.find((item) => item.value === difficultyScoreFilter)?.label ?? difficultyScoreFilter}`, clear: () => setDifficultyScoreFilter("all") } : null,
    listFilter !== "all" ? { key: "status", label: listFilterOptions.find((item) => item.value === listFilter)?.label ?? listFilter, clear: () => setListFilter("all") } : null,
  ].filter((chip): chip is { key: string; label: string; clear: () => void } => chip !== null);

  return (
    <div className="toolbar ui-filter-fields">
      <SearchField className="search-input" value={search} onChange={setSearch} placeholder={placeholder} ariaLabel="자료 검색" />
      <button type="button" className="toolbar-filter-button" aria-haspopup="dialog" aria-expanded={filterOpen} onClick={openFilters}>
        <SlidersHorizontal size={16} aria-hidden="true" />
        필터{activeChips.length ? ` ${activeChips.length}` : ""}
      </button>
      {showReviewLauncher && <Menu label={<>복습 {todayReviewCount !== null && <span className="review-today-count">오늘 {todayReviewCount}개</span>}<span aria-hidden="true">▾</span></>} triggerAriaLabel="복습 메뉴" onOpen={onOpenReviewMenu} className="review-launcher">
        <button type="button" onClick={() => startReview("today")}>오늘 복습{todayReviewCount !== null && ` (${todayReviewCount}개)`}</button>
        <button type="button" onClick={() => startReview(activeSection === "problem_sheet" ? "important" : "random")}>
          {activeSection === "problem_sheet" ? "중요 문제 복습" : "랜덤 복습"}
        </button>
        <button type="button" onClick={() => startReview("difficult")}>
          {activeSection === "problem_sheet" ? "어려운 문항 복습" : "어려움 집중"}
        </button>
      </Menu>}
      {onOpenExamHistory && examHistoryCount > 0 && <button type="button" className="exam-history-trigger btn-secondary" onClick={onOpenExamHistory}>이력 <span>{examHistoryCount}</span></button>}
      {onOpenSettings && <button type="button" className="toolbar-settings-button btn-icon" aria-label="설정" title="설정" onClick={onOpenSettings}>
        <Settings size={18} aria-hidden="true" />
      </button>}
      {activeChips.length > 0 && <div className="toolbar-active-chips" aria-label="적용된 필터">{activeChips.map((chip) => <button key={chip.key} type="button" onClick={chip.clear} aria-label={`${chip.label} 제거`}>{chip.label} ×</button>)}</div>}
      {filterOpen && <Dialog open size="sm" ariaLabel="자료 필터" title="자료 필터" onClose={() => setFilterOpen(false)} footer={<FilterDialogActions onReset={resetFilters} onCancel={() => setFilterOpen(false)} onApply={applyFilters} />}>
        <div className="toolbar-filter-panel ui-filter-fields">
          <label>정렬<select value={draftSort} onChange={(event) => setDraftSort(event.target.value as SortKey)} aria-label="정렬">{sortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          {showDifficultyScoreFilter && <label>
            난이도
            <select value={draftDifficulty} onChange={(event) => {
              if (isDifficultyScoreFilter(event.target.value)) setDraftDifficulty(event.target.value);
            }} aria-label="난이도 점수 필터">
              {difficultyOptions.map(({ value, label, range }) => <option key={value} value={value}>{range ? `${label} ${range}` : label}</option>)}
            </select>
          </label>}
          {listFilterOptions.length > 1 && <label>
            {statusLabel}
            <select value={draftList} onChange={(event) => {
              const option = listFilterOptions.find(({ value }) => value === event.target.value);
              if (option) setDraftList(option.value);
            }}>
              {listFilterOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>}
        </div>
      </Dialog>}
    </div>
  );
}
