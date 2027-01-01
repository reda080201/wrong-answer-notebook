import { useState } from "react";
import type { SheetAnswerItem, WrongAnswerEntry } from "../../../types";
import { Button } from "../../../shared/ui/Button";
import MathText from "../../../components/MathText";
import { confirmAssessmentAnswer, needsAssessmentConfirmation } from "../../../utils/studyAssessment";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";
import AssessmentCard from "../../import/vision/AssessmentCard";

interface EntryAssessmentConfirmationOptions {
  entry: WrongAnswerEntry;
  hideAnswers: boolean;
  onApplyGptSolutionRoundtrip?: (
    entry: WrongAnswerEntry,
    patch: Pick<WrongAnswerEntry, "answerKey" | "learningBlocks">,
  ) => Promise<void>;
  pushToast: (message: string, tone: "success") => void;
}

export function useEntryAssessmentConfirmation({
  entry,
  hideAnswers,
  onApplyGptSolutionRoundtrip,
  pushToast,
}: EntryAssessmentConfirmationOptions) {
  const [answerConfirmationSaving, setAnswerConfirmationSaving] = useState(false);
  const [answerConfirmationError, setAnswerConfirmationError] = useState<{
    answerId: string;
    message: string;
  } | null>(null);

  const renderAssessmentAnswerConfirmation = (item: SheetAnswerItem) => {
    const provenance = item.answerProvenance;
    if (hideAnswers) return null;
    const assessmentMetas = (entry.questionMeta ?? []).filter(
      (meta) => normalizeQuestionNumber(meta.questionNumber) === normalizeQuestionNumber(item.questionNumber),
    );
    const assessment =
      assessmentMetas.length === 1 && assessmentMetas[0].studyAssessment ? (
        <AssessmentCard key={`assessment-${item.id}`} meta={assessmentMetas[0]} answer={item} />
      ) : null;
    if (!provenance || !needsAssessmentConfirmation(item)) return assessment;
    const normalized = normalizeQuestionNumber(item.questionNumber);
    const matchingAnswers = (entry.answerKey ?? []).filter(
      (answer) => normalizeQuestionNumber(answer.questionNumber) === normalized,
    );
    if (
      !normalized ||
      matchingAnswers.length !== 1 ||
      matchingAnswers[0].id !== item.id ||
      !onApplyGptSolutionRoundtrip
    )
      return assessment;
    const error = answerConfirmationError?.answerId === item.id ? answerConfirmationError.message : null;
    return (
      <>
        {assessment}
        <div className="assessment-answer-confirmation">
          {!assessment && item.sourceNote && <p>{item.sourceNote}</p>}
          <p>
            AI 예상 답: <MathText text={provenance.proposedAnswer?.trim() || "제안 없음"} />
          </p>
          <p>
            현재 정답: <MathText text={item.answer || "정답 없음"} />
          </p>
          <Button
            type="button"
            size="compact"
            disabled={answerConfirmationSaving}
            onClick={() => {
              setAnswerConfirmationSaving(true);
              setAnswerConfirmationError(null);
              void (async () => {
                try {
                  const answerKey = (entry.answerKey ?? []).map((answer) =>
                    answer.id === item.id ? confirmAssessmentAnswer(answer) : answer,
                  );
                  await onApplyGptSolutionRoundtrip(entry, { answerKey, learningBlocks: entry.learningBlocks });
                  pushToast("이 정답을 확인했습니다.", "success");
                } catch (reason) {
                  setAnswerConfirmationError({
                    answerId: item.id,
                    message: reason instanceof Error ? reason.message : "정답 확인을 저장하지 못했습니다.",
                  });
                } finally {
                  setAnswerConfirmationSaving(false);
                }
              })();
            }}
          >
            이 정답 확인
          </Button>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </div>
      </>
    );
  };

  return renderAssessmentAnswerConfirmation;
}
