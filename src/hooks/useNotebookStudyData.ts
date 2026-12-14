import { useMemo } from "react";
import { buildQuestionBankItems } from "../features/question-bank/utils/buildQuestionBankItems";
import type { ExamSession, WrongAnswerEntry } from "../types";
import { presentSessionSharedPassages, presentWrongAnswerSharedPassage } from "../utils/sharedPassageRecovery";

interface Options {
  entries: WrongAnswerEntry[];
  savedExamSessions: ExamSession[];
  examSession: ExamSession | null;
  selectedId: string | null;
  showEntryWorkspace: boolean;
  showKnowledgeWorkspace: boolean;
  protection: { sourceIds: ReadonlySet<string>; unavailable: boolean };
}

export function useNotebookStudyData({
  entries, savedExamSessions, examSession, selectedId,
  showEntryWorkspace, showKnowledgeWorkspace, protection,
}: Options) {
  // Shared passages are projected for display. The original entries remain the writable models.
  const studyEntries = useMemo(
    () => entries.map(entry => presentWrongAnswerSharedPassage(entry, savedExamSessions, entries)),
    [entries, savedExamSessions],
  );
  const { sourceIds, unavailable } = protection;
  const accessibleStudyEntries = useMemo(() => {
    if (unavailable) return [];
    return sourceIds.size ? studyEntries.filter(entry => !sourceIds.has(entry.id)) : studyEntries;
  }, [sourceIds, studyEntries, unavailable]);
  const studySelected = studyEntries.find(entry => entry.id === selectedId);
  const notebookQuestionItems = useMemo(() => buildQuestionBankItems(entries), [entries]);
  const workspaceQuestionItems = useMemo(
    () => showKnowledgeWorkspace ? buildQuestionBankItems(accessibleStudyEntries) : [],
    [accessibleStudyEntries, showKnowledgeWorkspace],
  );
  const showStudyEntry = Boolean(studySelected) && showEntryWorkspace && !examSession;
  const studyQuestionItems = useMemo(
    () => showStudyEntry ? buildQuestionBankItems(studyEntries) : [],
    [showStudyEntry, studyEntries],
  );
  const studyExamSession = useMemo(
    () => examSession ? presentSessionSharedPassages(examSession, entries) : null,
    [examSession, entries],
  );
  return {
    studyEntries, accessibleStudyEntries, studySelected, notebookQuestionItems,
    workspaceQuestionItems, studyQuestionItems, studyExamSession,
  };
}
