import type { ReactNode } from "react";
import type { SheetAnswerItem, WrongAnswerEntry } from "../../../types";
import type { QuestionTextBlock } from "../../../utils/textLayout";
import { Button } from "../../../shared/ui/Button";
import MathText from "../../../components/MathText";
import { LinkifiedText } from "../../../utils/wikiLinks";
import { buildConceptLinkContext } from "../../learning/utils/conceptIndex";

export type AnswerViewMode = "card" | "table";

interface EntryAnswerKeyProps {
  entry: WrongAnswerEntry;
  sheetAnswerKey: SheetAnswerItem[];
  answerView: AnswerViewMode;
  hideAnswers: boolean;
  existingTargets: Set<string>;
  onWikiLinkClick: (target: string) => void;
  findQuestionTarget: (questionNumber: string) => QuestionTextBlock | undefined;
  scrollToQuestion: (start: number) => void;
  renderAssessmentAnswerConfirmation: (item: SheetAnswerItem) => ReactNode;
}

export function EntryAnswerKey({
  entry,
  sheetAnswerKey,
  answerView,
  hideAnswers,
  existingTargets,
  onWikiLinkClick,
  findQuestionTarget,
  scrollToQuestion,
  renderAssessmentAnswerConfirmation,
}: EntryAnswerKeyProps) {
  return answerView === "table" ? (
    <div className="sheet-answer-table">
      <div className="sheet-answer-table-head">
        <span>번호</span>
        <span>정답</span>
        <span>난이도</span>
        <span>개념</span>
        <span>풀이</span>
      </div>
      {sheetAnswerKey.map((item) => {
        const target = findQuestionTarget(item.questionNumber);
        return (
          <div key={item.id} className="sheet-answer-table-row">
            <button
              type="button"
              className="sheet-answer-number"
              onClick={() => {
                if (target?.kind === "question") scrollToQuestion(target.start);
              }}
              disabled={!target}
            >
              {item.questionNumber || "검토"}번
            </button>
            <div className="sheet-answer-table-answer">
              <strong className={hideAnswers ? "answer-hidden" : ""}>
                {hideAnswers ? "•••" : <MathText text={item.answer || "정답 없음"} />}
              </strong>
              {renderAssessmentAnswerConfirmation(item)}
            </div>
            <span>
              {item.difficulty === "high"
                ? "상"
                : item.difficulty === "medium"
                  ? "중"
                  : item.difficulty === "low"
                    ? "하"
                    : "-"}
            </span>
            <span>{item.concepts?.join(", ") || "-"}</span>
            <span className={hideAnswers ? "answer-hidden" : ""}>
              {hideAnswers ? "가려짐" : item.explanation || "-"}
            </span>
          </div>
        );
      })}
    </div>
  ) : (
    <div className="sheet-answer-list">
      {sheetAnswerKey.map((item) => {
        const target = findQuestionTarget(item.questionNumber);
        return (
          <article key={item.id} className="sheet-answer-card">
            <div className="sheet-answer-card-head">
              <button
                type="button"
                className="sheet-answer-number"
                onClick={() => {
                  if (target?.kind === "question") scrollToQuestion(target.start);
                }}
                disabled={!target}
              >
                {item.questionNumber || "검토"}번
              </button>
              <strong className={hideAnswers ? "answer-hidden" : ""}>
                {hideAnswers ? "•••" : <MathText text={item.answer || "정답 없음"} />}
              </strong>
              {item.needsReview && <span className="answer-review-badge">검토 필요</span>}
              {item.difficulty && (
                <span className={`difficulty-badge difficulty-badge--${item.difficulty}`}>
                  {item.difficulty === "high" ? "상" : item.difficulty === "medium" ? "중" : "하"}
                </span>
              )}
            </div>
            {item.concepts?.length ? (
              <div className="sheet-answer-concepts">
                {item.concepts.map((concept) => (
                  <button key={concept} type="button" onClick={() => onWikiLinkClick(concept)}>
                    [[{concept}]]
                  </button>
                ))}
              </div>
            ) : null}
            {!hideAnswers && item.notes?.trim() && (
              <p className="sheet-answer-source">문제별 메모: {item.notes}</p>
            )}
            {item.sourceNote?.trim() && <p className="sheet-answer-source">{item.sourceNote}</p>}
            {renderAssessmentAnswerConfirmation(item)}
            {item.explanation.trim() && (
              <div className={`sheet-answer-explanation ${hideAnswers ? "answer-hidden" : ""}`}>
                {hideAnswers ? (
                  "답 가리기 모드입니다."
                ) : (
                  <LinkifiedText
                    text={item.explanation}
                    onLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                    conceptContext={buildConceptLinkContext(entry, item.questionNumber)}
                  />
                )}
              </div>
            )}
            {!hideAnswers && item.importantPoints.length > 0 && (
              <ul className="sheet-answer-points">
                {item.importantPoints.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            )}
          </article>
        );
      })}
    </div>
  );
}

interface EntryAnswerToolbarProps {
  answerView: AnswerViewMode;
  hideAnswers: boolean;
  onHideAnswersChange: (hidden: boolean) => void;
  onAnswerViewChange: (mode: AnswerViewMode) => void;
}

export function EntryAnswerToolbar({
  answerView,
  hideAnswers,
  onHideAnswersChange,
  onAnswerViewChange,
}: EntryAnswerToolbarProps) {
  return (
    <div className="sheet-answer-toolbar">
      <Button
        type="button"
        size="compact"
        className={`${hideAnswers ? "active" : ""}`}
        onClick={() => onHideAnswersChange(!hideAnswers)}
      >
        {hideAnswers ? "정답 보이기" : "답 가리기"}
      </Button>
      <div className="sheet-layout-toggle" aria-label="답안지 보기 방식">
        <button
          type="button"
          className={answerView === "card" ? "active" : ""}
          onClick={() => onAnswerViewChange("card")}
        >
          카드
        </button>
        <button
          type="button"
          className={answerView === "table" ? "active" : ""}
          onClick={() => onAnswerViewChange("table")}
        >
          표
        </button>
      </div>
    </div>
  );
}
