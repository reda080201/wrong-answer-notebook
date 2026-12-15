import { useMemo } from "react";
import { buildQuestionBankItems } from "../features/question-bank/utils/buildQuestionBankItems";
import type { ExamSession, WrongAnswerEntry } from "../types";
import { presentSessionSharedPassages, presentWrongAnswerSharedPassage } from "../utils/sharedPassageRecovery";

type QuestionItems = ReturnType<typeof buildQuestionBankItems>;
const emptyItems: QuestionItems = [];
interface CachedQuestions { items: QuestionItems; expiresAt: number }
const itemsByEntry = new WeakMap<WrongAnswerEntry, CachedQuestions>();
const itemsByCollection = new WeakMap<WrongAnswerEntry[], CachedQuestions>();

function projectQuestions(entries: WrongAnswerEntry[]) {
  const now = new Date();
  const timestamp = now.getTime();
  const cached = itemsByCollection.get(entries);
  if (cached && timestamp < cached.expiresAt) return cached.items;
  let expiresAt = Infinity;
  const items = entries.flatMap(entry => {
    let projected = itemsByEntry.get(entry);
    if (!projected || timestamp >= projected.expiresAt) {
      let nextReview = Infinity;
      for (const meta of entry.questionMeta ?? []) {
        const dueAt = meta.review?.dueAt ? Date.parse(meta.review.dueAt) : NaN;
        if (dueAt > timestamp) nextReview = Math.min(nextReview, dueAt);
      }
      projected = { items: buildQuestionBankItems([entry], now), expiresAt: nextReview };
      itemsByEntry.set(entry, projected);
    }
    expiresAt = Math.min(expiresAt, projected.expiresAt);
    return projected.items;
  });
  itemsByCollection.set(entries, { items, expiresAt });
  return items;
}

interface Options {
  entries: WrongAnswerEntry[];
  savedExamSessions: ExamSession[];
  examSession: ExamSession | null;
  selectedId: string | null;
  showEntryWorkspace: boolean;
  showKnowledgeWorkspace: boolean;
  needsNotebookQuestionItems: boolean;
  protection: { sourceIds: ReadonlySet<string>; unavailable: boolean };
}

export function useNotebookStudyData({
  entries, savedExamSessions, examSession, selectedId,
  showEntryWorkspace, showKnowledgeWorkspace, needsNotebookQuestionItems, protection,
}: Options) {
  // Shared passages are projected for display. The original entries remain the writable models.
  const studyEntries = useMemo(
    () => savedExamSessions.length && entries.some(entry => entry.generatedFromExamSessionId)
      ? entries.map(entry => presentWrongAnswerSharedPassage(entry, savedExamSessions, entries))
      : entries,
    [entries, savedExamSessions],
  );
  const { sourceIds, unavailable } = protection;
  const accessibleStudyEntries = useMemo(() => {
    if (unavailable) return [];
    return sourceIds.size ? studyEntries.filter(entry => !sourceIds.has(entry.id)) : studyEntries;
  }, [sourceIds, studyEntries, unavailable]);
  const studySelected = studyEntries.find(entry => entry.id === selectedId);
  const notebookQuestionItems = needsNotebookQuestionItems ? projectQuestions(entries) : emptyItems;
  const workspaceQuestionItems = showKnowledgeWorkspace ? projectQuestions(accessibleStudyEntries) : emptyItems;
  const showRelatedQuestions = showEntryWorkspace && !examSession && (studySelected?.entryKind === "concept" || studySelected?.entryKind === "lecture");
  const studyQuestionItems = showRelatedQuestions ? projectQuestions(studyEntries) : emptyItems;
  const studyExamSession = useMemo(
    () => examSession ? presentSessionSharedPassages(examSession, entries) : null,
    [examSession, entries],
  );
  return {
    studyEntries, accessibleStudyEntries, studySelected, notebookQuestionItems,
    workspaceQuestionItems, studyQuestionItems, studyExamSession,
  };
}
