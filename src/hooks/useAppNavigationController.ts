import { useCallback } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { EntryKind } from "../types";
import type { NavigationDestination } from "./useNavigationHistory";
import { useNotebookNavigationController, type NavigationTarget } from "./useNotebookNavigationController";

interface UseAppNavigationControllerOptions {
  activeSection: EntryKind;
  selectedId: string | null;
  examSubmitting: boolean;
  examSession: { entryId: string } | null;
  closeExamSession: () => Promise<boolean>;
  setActiveSection: Dispatch<SetStateAction<EntryKind>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setDestination: Dispatch<SetStateAction<NavigationDestination>>;
  setQuestionTarget: Dispatch<SetStateAction<{
    entryId: string;
    questionNumber: string;
    requestId: number;
  } | null>>;
  setExamSaveError: (message: string | null) => void;
}

export interface AppNavigationController {
  activeSection: EntryKind;
  selectedId: string | null;
  canNavigate(target: NavigationTarget): boolean | Promise<boolean>;
  requestNavigation(target: NavigationTarget): Promise<boolean>;
  selectSection(section: EntryKind): Promise<boolean>;
  selectEntry(entryId: string | null, section?: EntryKind): Promise<boolean>;
  openQuestion(entryId: string, questionNumber: string): Promise<boolean>;
  openLearningHub(): Promise<boolean>;
  openQuestionBank(): Promise<boolean>;
  openLibrary(): Promise<boolean>;
}

export type AppNavigationControllerGroup = Omit<AppNavigationController, "canNavigate">;

export function useAppNavigationController(options: UseAppNavigationControllerOptions): AppNavigationController {
  const { requestNavigation, canNavigate } = useNotebookNavigationController(options);
  const request = useCallback((target: NavigationTarget) => requestNavigation(target), [requestNavigation]);
  const selectSection = useCallback((section: EntryKind) => request({ section, entryId: null }), [request]);
  const selectEntry = useCallback((entryId: string | null, section?: EntryKind) => request({ entryId, section }), [request]);
  const openQuestion = useCallback((entryId: string, questionNumber: string) => request({ question: { entryId, questionNumber } }), [request]);
  const openLearningHub = useCallback(() => request({ entryId: null, destination: "learning_hub" }), [request]);
  const openQuestionBank = useCallback(() => request({ entryId: null, destination: "question_bank" }), [request]);
  const openLibrary = useCallback(() => request({ entryId: null, destination: "library" }), [request]);
  return {
    activeSection: options.activeSection,
    selectedId: options.selectedId,
    canNavigate,
    requestNavigation: request,
    selectSection,
    selectEntry,
    openQuestion,
    openLearningHub,
    openQuestionBank,
    openLibrary,
  };
}
