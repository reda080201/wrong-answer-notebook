import { Button } from "../shared/ui/Button";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SubjectList from "./SubjectList";
import type {
  EntryKind,
  WrongAnswerEntry,
} from "../types";
import { newEntryLabel } from "../utils/appUi";
import { mistakeCauseLabel } from "../utils/mistakeAnalysis";
import { getImportantQuestionCount, getQuestionCount, getReviewNeedCount } from "../utils/questionMeta";
import { resolveEntryDifficultyScore } from "../utils/difficulty";
import {
  Archive,
  BookOpen,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  FileText,
  GraduationCap,
  Library,
  Lightbulb,
  NotebookPen,
  Plus,
  Settings,
} from "lucide-react";
import Menu from "../shared/ui/Menu";
import type { AppNavigationControllerGroup } from "../hooks/useAppNavigationController";

interface AppSidebarProps {
  navigationController: AppNavigationControllerGroup;
  activeSection: EntryKind;
  catalogTotal?: number;
  entries: WrongAnswerEntry[];
  stats: {
    total: number;
    pending: number;
    difficult: number;
  };
  learningStats: ReturnType<
    typeof import("../utils/conceptAnalytics").buildLearningDashboardStats
  >;
  subjects: { order: string[]; filter: string | null; counts: Record<string, number>; sectionEntryCount: number; move(fromIndex: number, toIndex: number): void; select(subject: string | null): void };
  questionBank?: { active: boolean; total: number; subjectCounts: Record<string, number> };
  learningHub?: { active: boolean; total: number; subjectCounts: Record<string, number> };
  actions: { openNew(): void; openImport(): void; openLearningImport(): void; openExamBuilder?(): void; openSettings?(): void; resumeStudy?(): void; openStatistics?(): void };
  destination: SidebarDestination;
  shell: { collapsed: boolean; overlay?: boolean; onCollapsedChange?(collapsed: boolean): void };
}

export type SidebarDestination =
  | { type: "section"; section: EntryKind }
  | { type: "learning_hub" }
  | { type: "question_bank" }
  | { type: "library" };

const sectionTabs = [
  ["problem_sheet", "시험지함", FileText],
  ["wrong_answer", "오답노트", NotebookPen],
  ["concept", "개념노트", Lightbulb],
  ["lecture", "특강자료", GraduationCap],
] as const;

export default function AppSidebar({
  navigationController,
  activeSection,
  entries,
  stats,
  catalogTotal,
  learningStats,
  subjects,
  questionBank,
  learningHub,
  actions,
  destination,
  shell,
}: AppSidebarProps) {
  const { order: subjectOrder, filter: subjectFilter, counts: subjectCounts, sectionEntryCount } = subjects;
  const isQuestionBank = destination.type === "question_bank";
  const isLearningHub = destination.type === "learning_hub";
  const isLibraryDestination = destination.type === "library";
  const visibleSubjectCounts = isQuestionBank
    ? questionBank?.subjectCounts ?? {}
    : isLearningHub
      ? learningHub?.subjectCounts ?? {}
      : subjectCounts;
  const visibleSubjectTotal = isQuestionBank
    ? questionBank?.total ?? 0
    : isLearningHub
      ? learningHub?.total ?? 0
      : sectionEntryCount;
  const { openNew, openImport, openLearningImport, openExamBuilder: onOpenExamBuilder } = actions;
  const isSectionDestination = destination.type === "section";
  const destinationSection = isSectionDestination ? destination.section : null;
  const { collapsed, overlay, onCollapsedChange } = shell;
  const collapseButton = useRef<HTMLButtonElement>(null);
  const closeOverlay = useCallback(() => {
    onCollapsedChange?.(true);
    collapseButton.current?.focus();
  }, [onCollapsedChange]);
  const [navigationError, setNavigationError] = useState(false);
  const navigateAndClose = (request: () => Promise<boolean>) => {
    setNavigationError(false);
    void request().then(succeeded => {
      if (succeeded && overlay) closeOverlay();
    }).catch(() => setNavigationError(true));
  };
  useEffect(() => {
    if (!overlay) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      closeOverlay();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlay, closeOverlay]);
  const sectionEntries = useMemo(
    () => entries.filter((entry) => entry.entryKind === activeSection),
    [entries, activeSection],
  );
  const sidebarStats = useMemo(() => isQuestionBank
      ? [["전체 문항", questionBank?.total ?? 0]]
      : isLearningHub
        ? [["학습 항목", learningHub?.total ?? 0]]
      : catalogTotal !== undefined
        ? [["전체", catalogTotal]]
      : activeSection === "problem_sheet"
      ? [
          ["시험지", sectionEntries.length],
          ["총 문항", sectionEntries.reduce((sum, entry) => sum + getQuestionCount(entry), 0)],
          ["중요 문항", sectionEntries.reduce((sum, entry) => sum + getImportantQuestionCount(entry), 0)],
          ["복습 필요", sectionEntries.reduce((sum, entry) => sum + getReviewNeedCount(entry), 0)],
          [
            "평균 난이도",
            sectionEntries.length
              ? Math.round(sectionEntries.reduce((sum, entry) => sum + resolveEntryDifficultyScore(entry), 0) / sectionEntries.length)
              : 0,
          ],
        ]
      : activeSection === "concept"
        ? [
            ["개념", sectionEntries.length],
            ["완료", sectionEntries.filter((entry) => entry.mastered).length],
            ["태그", new Set(sectionEntries.flatMap((entry) => entry.tags)).size],
          ]
        : activeSection === "lecture"
          ? [
              ["특강", sectionEntries.length],
              ["블록", sectionEntries.reduce((sum, entry) => sum + (entry.learningBlocks?.length ?? 0), 0)],
              ["연결 문제", new Set(sectionEntries.flatMap((entry) => entry.linkedEntryIds ?? [])).size],
            ]
          : [
              ["전체", stats.total],
              ["복습 필요", stats.pending],
              ["어려움", stats.difficult],
          ], [activeSection, catalogTotal, isQuestionBank, isLearningHub, questionBank, learningHub, sectionEntries, stats]);
  const handleSectionSelect = (section: EntryKind) => {
    navigateAndClose(() => navigationController.requestNavigation({ section, entryId: null }));
  };
  const showCreateAction = destination.type === "section" && (destination.section !== "concept" || sectionEntryCount > 0);
  return (
    <>
    {overlay && <button type="button" className="app-sidebar-backdrop" aria-label="앱 사이드바 닫기" tabIndex={-1} onClick={closeOverlay} />}
    <aside className={`sidebar app-sidebar${collapsed ? " app-sidebar--collapsed" : ""}`} aria-label="주요 탐색">
      <div className="logo">
        <div className="logo-icon" aria-hidden="true"><BookOpen size={18} /></div>
        {!collapsed && <h1>오답노트</h1>}
        <button
          ref={collapseButton}
          type="button"
          className="app-sidebar-collapse ui-icon-button"
          aria-label={collapsed ? "앱 사이드바 펼치기" : "앱 사이드바 접기"}
          aria-expanded={!collapsed}
          title={collapsed ? "사이드바 펼치기" : "사이드바 접기"}
          onClick={() => onCollapsedChange?.(!collapsed)}
        >
          {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
        </button>
      </div>

      {navigationError && <p className="form-error" role="alert">화면을 열지 못했습니다. 다시 시도해 주세요.</p>}
      <div className="section-tabs">
        {sectionTabs.filter(([key]) => key !== "lecture").map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            className={`section-tab-btn ${destinationSection === key ? "active" : ""}`}
            aria-current={destinationSection === key ? "page" : undefined}
            aria-label={label}
            title={collapsed ? label : undefined}
            onClick={() => {
              handleSectionSelect(key);
            }}
          >
            <Icon size={18} aria-hidden="true" />
            {!collapsed && <span>{label}</span>}
          </button>
        ))}
        <button
          type="button"
          className={`section-tab-btn ${destination.type === "question_bank" ? "active" : ""}`}
          aria-current={destination.type === "question_bank" ? "page" : undefined}
          aria-label="문제 은행"
          title={collapsed ? "문제 은행" : undefined}
          onClick={() => navigateAndClose(() => navigationController.openQuestionBank())}
        >
          <BookOpen size={18} aria-hidden="true" />
          {!collapsed && <span>문제 은행</span>}
        </button>
        <details className="sidebar-secondary-navigation" data-collapsed={collapsed || undefined} open={collapsed || destination.type === "learning_hub" || destination.type === "library" || destinationSection === "lecture" ? true : undefined}><summary hidden={collapsed}>학습 도구</summary>
        <button type="button" className={`section-tab-btn ${destinationSection === "lecture" ? "active" : ""}`} aria-label="특강자료" title={collapsed ? "특강자료" : undefined} aria-current={destinationSection === "lecture" ? "page" : undefined} onClick={() => handleSectionSelect("lecture")}><GraduationCap size={18} aria-hidden="true" />{!collapsed && <span>특강자료</span>}</button>
        {(
          <button
            type="button"
            className={`section-tab-btn ${destination.type === "learning_hub" ? "active" : ""}`}
            aria-current={destination.type === "learning_hub" ? "page" : undefined}
            aria-label="학습 허브"
            title={collapsed ? "학습 허브" : undefined}
          onClick={() => navigateAndClose(() => navigationController.openLearningHub())}
          >
            <Library size={18} aria-hidden="true" />
            {!collapsed && <span>학습 허브</span>}
          </button>
        )}
        {(
          <button
            type="button"
            className={`section-tab-btn ${destination.type === "library" ? "active" : ""}`}
            aria-current={destination.type === "library" ? "page" : undefined}
            aria-label="보관함"
            title={collapsed ? "보관함" : undefined}
          onClick={() => navigateAndClose(() => navigationController.openLibrary())}
          >
            <Archive size={18} aria-hidden="true" />
            {!collapsed && <span>보관함</span>}
          </button>
        )}
        {actions.resumeStudy && <button type="button" className="section-tab-btn" aria-label="최근 학습 이어보기" title="최근 학습 이어보기" onClick={actions.resumeStudy}>
          <BookOpen size={18} aria-hidden="true" />{!collapsed && <span>최근 학습 이어보기</span>}
        </button>}
        {actions.openStatistics && <button type="button" className="section-tab-btn" aria-label="학습 통계" title="학습 통계" onClick={actions.openStatistics}>
          <GraduationCap size={18} aria-hidden="true" />{!collapsed && <span>학습 통계</span>}
        </button>}
        </details>
      </div>

      {!collapsed && !isLibraryDestination && <div className="app-sidebar-scroll-region">
        <details className="sidebar-summary">
          <summary>요약</summary>
          <dl>{sidebarStats.slice(0, 5).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          {destinationSection === "wrong_answer" && <div className="learning-insights">
            <div className="learning-insight">
              <span>7일 복습</span>
              <strong>{learningStats.recentReviewCount}</strong>
            </div>
            <div className="learning-insight">
              <span>주요 원인</span>
              <strong>
                {learningStats.topCauses[0]
                  ? mistakeCauseLabel(learningStats.topCauses[0].type)
                  : "미분류"}
              </strong>
            </div>
            <div className="learning-insight">
              <span>약점 개념</span>
              <strong>{learningStats.weakConcepts[0]?.concept ?? "-"}</strong>
            </div>
          </div>}
        </details>

        <div className="filter-section">
          <SubjectList
            subjectOrder={subjectOrder}
            subjectFilter={subjectFilter}
            subjectCounts={visibleSubjectCounts}
            totalCount={visibleSubjectTotal}
            onSelect={subjects.select}
            onReorder={subjects.move}
          />
        </div>
      </div>}

      <div className="sidebar-footer">
        {collapsed && showCreateAction && <button
          type="button"
          data-import-launcher={destinationSection === "problem_sheet" ? "true" : undefined}
          className="ui-icon-button sidebar-collapsed-create"
          aria-label={destinationSection === "problem_sheet" ? "시험지 가져오기" : destinationSection === "lecture" ? "특강 자료 가져오기" : newEntryLabel(destination.section)}
          title={destinationSection === "problem_sheet" ? "시험지 가져오기" : destinationSection === "lecture" ? "특강 자료 가져오기" : newEntryLabel(destination.section)}
          onClick={destinationSection === "problem_sheet" ? openImport : destinationSection === "lecture" ? openLearningImport : openNew}
        ><Plus size={18} aria-hidden="true" /></button>}
        {!collapsed && showCreateAction && <Button type="button" data-import-launcher={destinationSection === "problem_sheet" ? "true" : undefined} variant="primary" className="sidebar-create-button" onClick={destinationSection === "problem_sheet" ? openImport : destinationSection === "lecture" ? openLearningImport : openNew}>
          + {destinationSection === "problem_sheet" ? "시험지 가져오기" : destinationSection === "lecture" ? "특강 자료 가져오기" : newEntryLabel(destination.section)}
        </Button>}
        {(destinationSection === "problem_sheet" || destinationSection === "lecture") && (
          <Menu key={destinationSection} className="sidebar-create-menu" label={collapsed ? <Plus size={18} aria-hidden="true" /> : <>새로 만들기 <ChevronDown size={15} aria-hidden="true" /></>} triggerAriaLabel="새로 만들기" triggerTitle="새로 만들기">
            <button type="button" onClick={openNew}>{newEntryLabel(destinationSection)}</button>
            {destinationSection === "problem_sheet" && onOpenExamBuilder && (
              <button type="button" onClick={onOpenExamBuilder}>모의고사 만들기</button>
            )}
          </Menu>
        )}
        {actions.openSettings && <button type="button" className="btn-icon sidebar-settings" onClick={actions.openSettings} title="설정" aria-label="설정">
          <Settings size={17} aria-hidden="true" />{!collapsed && <span>설정</span>}
        </button>}
      </div>
    </aside>
    </>
  );
}
