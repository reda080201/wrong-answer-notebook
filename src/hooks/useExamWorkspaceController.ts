import { useMemo } from "react";
import type { ExamPrintPreferences, GeneratedExam, WrongAnswerEntry } from "../types";
import { useExamSessionController, type ExamOpenOptions } from "./useExamSessionController";
import { useGeneratedExamController } from "./useGeneratedExamController";

interface UseExamWorkspaceControllerOptions {
  autoLoad?: boolean;
  loadSessions?: Parameters<typeof useExamSessionController>[0]["loadSessions"];
  sessionScope?: string;
  existingEntries: WrongAnswerEntry[];
  commitExamSubmission: Parameters<typeof useExamSessionController>[0]["commitExamSubmission"];
  examPrintPreferences: ExamPrintPreferences;
}

export function useExamWorkspaceController(options: UseExamWorkspaceControllerOptions) {
  const exam = useExamSessionController({
    autoLoad: (options.autoLoad ?? true) || Boolean(options.sessionScope),
    loadSessions: options.loadSessions,
    sessionScope: options.sessionScope,
    existingEntries: options.existingEntries,
    commitExamSubmission: options.commitExamSubmission,
  });
  const generated = useGeneratedExamController({
    autoLoad: options.autoLoad,
    examPrintPreferences: options.examPrintPreferences,
    entries: options.existingEntries,
    onOpenExam: exam.openGenerated,
  });
  return useMemo(() => ({
    ...exam,
    generated,
    openGeneratedExam: (generatedExam: GeneratedExam, openOptions?: ExamOpenOptions) => generated.openExam(generatedExam, openOptions),
  }), [exam, generated]);
}
