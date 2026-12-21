import { useCallback, useRef, useState } from "react";
import type { QuestionMeta, ReviewResult, WrongAnswerEntry } from "../../../types";
import type { QuestionBlock } from "../../../utils/textLayout";
import {
  applyQuestionReviewResult,
  normalizeQuestionMeta,
  normalizeQuestionNumber,
} from "../../../utils/questionMeta";

export interface EntryDetailReviewQueue {
  entryId: string;
  questionNumbers: string[];
  currentIndex: number;
  mode: "selected" | "important" | "sheet";
}

interface EntryDetailReviewOptions {
  entry: WrongAnswerEntry;
  isSheet: boolean;
  focusMode: "closed" | "expanded" | "mini";
  focusedQuestion: QuestionBlock | undefined;
  theaterQuestionIndex: number | null;
  questionAnchors: QuestionBlock[];
  questionIdentifier: (question?: QuestionBlock) => string | null;
  selectedReviewQueue: EntryDetailReviewQueue | null;
  setSelectedReviewQueue: (value: EntryDetailReviewQueue) => void;
  setTheaterQuestionIndex: (value: number) => void;
  setFocusedQuestionIndex: (value: number) => void;
  onQuestionMetaChange?: (
    entry: WrongAnswerEntry,
    update: (current: QuestionMeta[]) => QuestionMeta[],
  ) => Promise<void>;
  onReview?: (entry: WrongAnswerEntry, result: ReviewResult) => Promise<void>;
  pushToast: (message: string, tone: "success" | "error" | "info") => void;
}

export function useEntryDetailReview({
  entry,
  isSheet,
  focusMode,
  focusedQuestion,
  theaterQuestionIndex,
  questionAnchors,
  questionIdentifier,
  selectedReviewQueue,
  setSelectedReviewQueue,
  setTheaterQuestionIndex,
  setFocusedQuestionIndex,
  onQuestionMetaChange,
  onReview,
  pushToast,
}: EntryDetailReviewOptions) {
  const [reviewSaving, setReviewSaving] = useState<ReviewResult | null>(null);
  const reviewActionLock = useRef(false);

  const handleReviewResult = useCallback(
    async (result: ReviewResult, explicitQuestion?: QuestionBlock) => {
      if (reviewActionLock.current) return;
      if (isSheet && !explicitQuestion && theaterQuestionIndex === null && focusMode === "closed") {
        pushToast("문제를 크게 보거나 집중 보기에서 복습 결과를 기록하세요.", "info");
        return;
      }
      reviewActionLock.current = true;
      setReviewSaving(result);
      try {
        const currentSheetQuestion =
          explicitQuestion ??
          (theaterQuestionIndex !== null
            ? (questionAnchors[theaterQuestionIndex] as QuestionBlock | undefined)
            : focusedQuestion);
        if (isSheet && currentSheetQuestion && onQuestionMetaChange) {
          await onQuestionMetaChange(entry, (current) => {
            const questionMeta = normalizeQuestionMeta(current).find(
              (meta) =>
                normalizeQuestionNumber(meta.questionNumber) === questionIdentifier(currentSheetQuestion),
            );
            return applyQuestionReviewResult(
              current,
              questionIdentifier(currentSheetQuestion) ?? String(currentSheetQuestion.displayNumber),
              result,
              new Date(),
              questionMeta?.mistakeAnalysis?.primaryCause,
            );
          });
        } else if (onReview) {
          await onReview(entry, result);
        } else {
          return;
        }
        pushToast(
          result === "again"
            ? "다시 볼 문제로 기록했습니다."
            : result === "hard"
              ? "어려움으로 기록했습니다."
              : "맞음으로 기록했습니다.",
          "success",
        );
        if (selectedReviewQueue?.entryId === entry.id) {
          const nextQueueIndex = Math.min(
            selectedReviewQueue.questionNumbers.length - 1,
            selectedReviewQueue.currentIndex + 1,
          );
          if (nextQueueIndex !== selectedReviewQueue.currentIndex) {
            const nextQuestionNumber = selectedReviewQueue.questionNumbers[nextQueueIndex];
            const nextQuestionIndex = questionAnchors.findIndex(
              (block) => questionIdentifier(block) === normalizeQuestionNumber(nextQuestionNumber),
            );
            if (nextQuestionIndex >= 0) {
              setSelectedReviewQueue({ ...selectedReviewQueue, currentIndex: nextQueueIndex });
              setTheaterQuestionIndex(nextQuestionIndex);
              setFocusedQuestionIndex(nextQuestionIndex);
            }
          }
        }
      } catch (error) {
        pushToast(error instanceof Error ? error.message : "복습 결과 저장에 실패했습니다.", "error");
      } finally {
        reviewActionLock.current = false;
        setReviewSaving(null);
      }
    },
    [
      entry,
      focusMode,
      focusedQuestion,
      isSheet,
      onQuestionMetaChange,
      onReview,
      pushToast,
      questionAnchors,
      questionIdentifier,
      selectedReviewQueue,
      theaterQuestionIndex,
      setSelectedReviewQueue,
      setTheaterQuestionIndex,
      setFocusedQuestionIndex,
    ],
  );

  return { reviewSaving, handleReviewResult };
}
