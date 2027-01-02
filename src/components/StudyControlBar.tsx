import { Check, RotateCcw, Star } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReviewResult } from "../types";

type DetailViewMode = "paper" | "solution" | "learning" | "analysis";

export interface StudyNextAction {
  label: string;
  disabled?: boolean;
  onExecute: () => void;
}


interface StudyControlBarProps {
  isSheet: boolean;
  isConcept: boolean;
  questionLabel?: string;
  questionIndex: number;
  questionCount: number;
  hideAnswers: boolean;
  detailViewMode: DetailViewMode;
  difficult: boolean;
  reviewSaving: ReviewResult | null;
  nextStudyAction?: StudyNextAction;
  compact: boolean;
  showModeControls: boolean;
  quickMemoOpen: boolean;
  quickMemoText: string;
  onPrevious: () => void;
  onNext: () => void;
  onToggleAnswers: () => void;
  onReview: (result: ReviewResult) => void;
  onToggleDifficult: () => void;
  onModeChange: (mode: DetailViewMode) => void;
  onCompactChange: (compact: boolean) => void;
  onQuickMemoOpenChange: (open: boolean) => void;
  onQuickMemoTextChange: (text: string) => void;
  onQuickMemoSubmit: () => void;
  onOpenGptExport?: () => void;
}

export default function StudyControlBar({
  isSheet,
  isConcept,
  questionLabel,
  questionIndex,
  questionCount,
  hideAnswers,
  detailViewMode,
  difficult,
  reviewSaving,
  nextStudyAction,
  compact,
  showModeControls,
  quickMemoOpen,
  quickMemoText,
  onPrevious,
  onNext,
  onToggleAnswers,
  onReview,
  onToggleDifficult,
  onModeChange,
  onCompactChange,
  onQuickMemoOpenChange,
  onQuickMemoTextChange,
  onQuickMemoSubmit,
  onOpenGptExport,
}: StudyControlBarProps) {
  const boundaryId = useId();
  const canMove = isSheet && questionCount > 1;
  const canGoPrevious = canMove && questionIndex > 0;
  const canGoNext = canMove && questionIndex < questionCount - 1;
  const showSecondaryGood = !isConcept;
  const [toolsOpen, setToolsOpen] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const dock = dockRef.current;
    const panel = dock?.closest<HTMLElement>(".detail-panel");
    if (!dock || !panel || typeof ResizeObserver === "undefined") return;

    const updateHeight = () => panel.style.setProperty("--study-dock-height", dock.offsetHeight + "px");
    const observer = new ResizeObserver(updateHeight);
    updateHeight();
    observer.observe(dock);
    return () => {
      observer.disconnect();
      panel.style.removeProperty("--study-dock-height");
    };
  }, []);

  const renderQuickMemo = () =>
    quickMemoOpen ? (
      <div className="study-quick-memo">
        <textarea
          value={quickMemoText}
          onChange={(event) => onQuickMemoTextChange(event.target.value)}
          placeholder="빠른 메모를 남기기"
          aria-label="빠른 메모 입력"
        />
        <button type="button" onClick={onQuickMemoSubmit} disabled={!quickMemoText.trim()}>
          메모 저장
        </button>
      </div>
    ) : null;

  const renderPrimaryRow = () => (
    <div className={`study-control-row study-control-row--primary ${compact ? "study-control-row--compact" : ""}`}>
        {canMove && (
          <button
            type="button"
            className="study-control-nav-button"
            aria-label="하단 이전 문제"
            onClick={onPrevious}
            disabled={!canGoPrevious}
            aria-describedby={!canGoPrevious ? boundaryId : undefined}
          >
            이전
          </button>
        )}

        {canMove && <span id={boundaryId} className="sr-only">{questionIndex === 0 ? "첫 번째 문항입니다" : questionIndex === questionCount - 1 ? "마지막 문항입니다" : ""}</span>}
        {!isConcept && <span className="study-control-counter">{isSheet && questionCount > 0 ? `${questionIndex + 1} / ${questionCount}` : "단일 문제"}</span>}

        {canMove && (
          <button
            type="button"
            className="study-control-nav-button"
            aria-label="하단 다음 문제"
            onClick={onNext}
            disabled={!canGoNext}
            aria-describedby={!canGoNext ? boundaryId : undefined}
          >
            다음
          </button>
        )}

        {!isConcept && <button type="button" className="study-control-nav-button" aria-label="정답 보기" onClick={onToggleAnswers} disabled={!hideAnswers || reviewSaving !== null}>{hideAnswers ? "정답 보기" : "정답 공개됨"}{questionLabel && ` · ${questionLabel}번`}</button>}
        {onOpenGptExport && !isConcept && <button type="button" data-testid="question-chatgpt-help" className="study-control-nav-button study-control-gpt-button" onClick={onOpenGptExport}>GPT 질문{questionLabel && ` · ${questionLabel}번`}</button>}

        <button type="button" className="study-control-nav-button study-ai-open" aria-label="AI 학습 대화 열기" onClick={event => window.dispatchEvent(new CustomEvent("study-ai:open", { detail: event.currentTarget }))}>AI 대화</button>
        <button
          type="button"
          className={`study-control-tools-button ${toolsOpen ? "active" : ""}`}
          aria-label={toolsOpen ? "하단 도구 닫기" : "하단 도구 열기"}
          aria-expanded={toolsOpen}
          onClick={() => setToolsOpen((open) => !open)}
        >
          {toolsOpen ? "도구 닫기" : "도구 열기"}
        </button>
      </div>
  );

  const renderSecondaryRow = (isCompactTools = false) => (
    <div
      className={`study-control-row study-control-row--secondary ${
        isCompactTools ? "study-control-row--compact-tools" : ""
      }`}
    >
        {!isConcept && (
          <div className="study-control-group study-control-group--review">
            <button type="button" aria-label="하단 다시" onClick={() => onReview("again")} disabled={reviewSaving !== null}>
              <RotateCcw size={14} aria-hidden="true" /> 다시
            </button>
            <button type="button" aria-label="하단 어려웠음 평가" onClick={() => onReview("hard")} disabled={reviewSaving !== null}>
              어려웠음
            </button>
            {showSecondaryGood && (
              <button type="button" aria-label="하단 맞음" onClick={() => onReview("good")} disabled={reviewSaving !== null}>
                <Check size={14} aria-hidden="true" /> 맞음
              </button>
            )}
            <button
              type="button"
              className={difficult ? "active" : ""}
              onClick={onToggleDifficult}
              aria-label={difficult ? "하단 어려운 문제 표시 해제" : "하단 어려운 문제로 표시"}
            aria-pressed={difficult}
          >
              <Star size={14} fill={difficult ? "currentColor" : "none"} aria-hidden="true" />
              {difficult ? "어려운 문제" : "어려운 문제로 표시"}
            </button>
          </div>
        )}

        {showModeControls && (
          <div className="study-control-group study-control-group--modes">
            <button
              type="button"
              className={detailViewMode === "paper" ? "active" : ""}
              aria-label="하단 문제지 모드"
              onClick={() => onModeChange("paper")}
            >
              문제
            </button>
            <button
              type="button"
              className={detailViewMode === "solution" ? "active" : ""}
              aria-label="하단 해설지 모드"
              onClick={() => onModeChange("solution")}
              disabled={isConcept}
            >
              해설
            </button>
            <button
              type="button"
              className={detailViewMode === "learning" ? "active" : ""}
              aria-label="하단 특강 모드"
              onClick={() => onModeChange("learning")}
              disabled={isConcept}
            >
              특강
            </button>
            <button
              type="button"
              className={detailViewMode === "analysis" ? "active" : ""}
              aria-label="하단 분석 모드"
              onClick={() => onModeChange("analysis")}
              disabled={isConcept}
            >
              분석
            </button>
          </div>
        )}

        <button
          type="button"
          className={`study-memo-toggle ${quickMemoOpen ? "active" : ""}`}
          aria-label="하단 빠른 메모"
          onClick={() => onQuickMemoOpenChange(!quickMemoOpen)}
        >
          메모
        </button>
        <button
          type="button"
          className="study-memo-toggle"
          onClick={() => window.dispatchEvent(new CustomEvent("wrong-answer:restore-study-zoom"))}
        >
          줌 컨트롤 다시 표시
        </button>
        {nextStudyAction && !isConcept && (
          <button type="button" className="study-memo-toggle" onClick={nextStudyAction?.onExecute} disabled={!nextStudyAction || nextStudyAction.disabled}>
            {nextStudyAction?.label ?? "다음 행동"}
          </button>
        )}
        <button
          type="button"
          className="study-compact-toggle"
          aria-label={compact ? "하단바 펼침 모드" : "하단바 컴팩트 모드"}
          onClick={() => {
            const nextCompact = !compact;
            onCompactChange(nextCompact);
            setToolsOpen(false);
          }}
        >
          {compact ? "펼침" : "컴팩트"}
        </button>
      </div>
  );

  return (
    <div ref={dockRef} className={`study-control-bar ${compact ? "study-control-bar--compact" : ""} ${toolsOpen || quickMemoOpen ? "study-control-bar--open" : ""}`} aria-label="학습 빠른 조작">
      {renderQuickMemo()}
      {renderPrimaryRow()}
      {toolsOpen && renderSecondaryRow(compact)}
    </div>
  );
}
