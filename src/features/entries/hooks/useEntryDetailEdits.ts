import { useState } from "react";
import type { ChecklistItem, QuestionMeta, WrongAnswerEntry } from "../../../types";
import { normalizeDifficultyScore } from "../../../utils/difficulty";
import {
  normalizeQuestionMeta,
  normalizeQuestionNumber,
  toggleQuestionImportant,
} from "../../../utils/questionMeta";

interface EntryDetailEditOptions {
  entry: WrongAnswerEntry;
  onQuickMemo?: (entry: WrongAnswerEntry, text: string) => Promise<void>;
  onTitleChange?: (entry: WrongAnswerEntry, title: string) => Promise<void>;
  onChecklistChange?: (items: ChecklistItem[]) => Promise<void>;
  onToggleDifficult: () => Promise<void>;
  onQuestionMetaChange?: (
    entry: WrongAnswerEntry,
    update: (current: QuestionMeta[]) => QuestionMeta[],
  ) => Promise<void>;
  pushToast: (message: string, tone: "success" | "error") => void;
}

export function useEntryDetailEdits({
  entry,
  onQuickMemo,
  onTitleChange,
  onChecklistChange,
  onToggleDifficult,
  onQuestionMetaChange,
  pushToast,
}: EntryDetailEditOptions) {
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(entry.title);
  const [quickMemoOpen, setQuickMemoOpen] = useState(false);
  const [quickMemoText, setQuickMemoText] = useState("");

  const [titleSource, setTitleSource] = useState({ title: entry.title, editing: titleEditing });
  if (titleSource.title !== entry.title || titleSource.editing !== titleEditing) {
    setTitleSource({ title: entry.title, editing: titleEditing });
    if (!titleEditing) setTitleDraft(entry.title);
  }

  const updateChecklist = async (next: ChecklistItem[]) => {
    try {
      await onChecklistChange?.(next);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "체크리스트 저장에 실패했습니다.", "error");
    }
  };

  const handleQuickMemoSubmit = async () => {
    const text = quickMemoText.trim();
    if (!text || !onQuickMemo) return;
    try {
      await onQuickMemo(entry, text);
      setQuickMemoText("");
      setQuickMemoOpen(false);
      pushToast("빠른 메모를 추가했습니다.", "success");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "메모 저장에 실패했습니다.", "error");
    }
  };

  const handleToggleDifficultWithToast = async () => {
    try {
      await onToggleDifficult();
      pushToast(entry.difficult ? "어려움 표시를 해제했습니다." : "어려움으로 표시했습니다.", "success");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "난이도 상태 저장에 실패했습니다.", "error");
    }
  };

  const handleTitleSave = async () => {
    const title = titleDraft.trim();
    if (!title) {
      pushToast("빈 제목은 사용할 수 없습니다.", "error");
      return;
    }
    if (!onTitleChange || title === entry.title.trim()) {
      setTitleEditing(false);
      return;
    }
    try {
      await onTitleChange(entry, title);
      setTitleEditing(false);
      pushToast("시험지 이름을 변경했습니다.", "success");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "시험지 이름 변경에 실패했습니다.", "error");
    }
  };

  const handleToggleQuestionImportant = async (questionNumber: string) => {
    if (!onQuestionMetaChange) return;
    const changed = normalizeQuestionMeta(entry.questionMeta).find(
      (meta) => normalizeQuestionNumber(meta.questionNumber) === normalizeQuestionNumber(questionNumber),
    );
    try {
      await onQuestionMetaChange(entry, (current) => toggleQuestionImportant(current, questionNumber));
      pushToast(
        !(changed?.important ?? false)
          ? `${normalizeQuestionNumber(questionNumber)}번 문제를 중요 표시했습니다.`
          : `${normalizeQuestionNumber(questionNumber)}번 문제 중요 표시를 해제했습니다.`,
        "success",
      );
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "중요 표시 저장에 실패했습니다.", "error");
    }
  };

  const handleQuestionDifficultyScoreChange = async (questionNumber: string, score: number | undefined) => {
    if (!onQuestionMetaChange) return;
    const normalized = normalizeQuestionNumber(questionNumber);
    const normalizedScore = normalizeDifficultyScore(score);
    try {
      await onQuestionMetaChange(entry, (current) => {
        const now = new Date().toISOString();
        const normalizedCurrent = normalizeQuestionMeta(current);
        const index = normalizedCurrent.findIndex(
          (meta) => normalizeQuestionNumber(meta.questionNumber) === normalized,
        );
        return index >= 0
          ? normalizedCurrent.map((meta, metaIndex) =>
              metaIndex === index ? { ...meta, difficultyScore: normalizedScore, updatedAt: now } : meta,
            )
          : [
              ...normalizedCurrent,
              {
                questionNumber: normalized,
                important: false,
                difficultyScore: normalizedScore,
                updatedAt: now,
              },
            ];
      });
      pushToast(
        normalizedScore
          ? `${normalized}번 난이도를 ${normalizedScore}점으로 저장했습니다.`
          : `${normalized}번 난이도 점수를 자동 추정으로 되돌렸습니다.`,
        "success",
      );
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "난이도 점수 저장에 실패했습니다.", "error");
    }
  };

  const markQuestionsImportant = async (selectedQuestionNumbers: string[]) => {
    if (!onQuestionMetaChange || selectedQuestionNumbers.length === 0) return;
    try {
      await onQuestionMetaChange(entry, (current) => {
        let next = current;
        for (const questionNumber of selectedQuestionNumbers) {
          const currentImportant = next.some(
            (meta) =>
              normalizeQuestionNumber(meta.questionNumber) === normalizeQuestionNumber(questionNumber) &&
              meta.important,
          );
          if (!currentImportant) next = toggleQuestionImportant(next, questionNumber);
        }
        return next;
      });
      pushToast("선택한 문제를 중요 표시했습니다.", "success");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "중요 표시 저장에 실패했습니다.", "error");
    }
  };

  return {
    quickMemoOpen,
    setQuickMemoOpen,
    quickMemoText,
    setQuickMemoText,
    handleQuickMemoSubmit,
    titleEditing,
    setTitleEditing,
    titleDraft,
    setTitleDraft,
    handleTitleSave,
    updateChecklist,
    handleToggleDifficultWithToast,
    handleToggleQuestionImportant,
    handleQuestionDifficultyScoreChange,
    markQuestionsImportant,
  };
}
