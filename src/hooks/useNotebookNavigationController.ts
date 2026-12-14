import { useCallback, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { EntryKind } from "../types";
import type { NavigationDestination } from "./useNavigationHistory";

export interface NavigationTarget {
  destination?: NavigationDestination;
  section?: EntryKind;
  entryId?: string | null;
  question?: { entryId: string; questionNumber: string };
}

interface UseNotebookNavigationControllerOptions {
  activeSection: EntryKind;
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

export function useNotebookNavigationController({
  activeSection,
  examSubmitting,
  examSession,
  closeExamSession,
  setActiveSection,
  setSelectedId,
  setDestination,
  setQuestionTarget,
  setExamSaveError,
}: UseNotebookNavigationControllerOptions) {
  const pendingClose = useRef<Promise<boolean> | null>(null);
  const canNavigate = useCallback((target: NavigationTarget): boolean | Promise<boolean> => {
    if (examSubmitting) {
      setExamSaveError("시험 제출 중에는 이동할 수 없습니다.");
      return false;
    }
    if (examSession) {
      const isSameEntry = target.entryId === undefined || target.entryId === examSession.entryId;
      const isSameSection = target.section === undefined || target.section === activeSection;
      if (!isSameEntry || !isSameSection || (target.destination && target.destination !== "section")) {
        pendingClose.current ??= closeExamSession().finally(() => { pendingClose.current = null; });
        return pendingClose.current;
      }
    }
    return true;
  }, [activeSection, closeExamSession, examSession, examSubmitting, setExamSaveError]);

  const requestNavigation = useCallback(async (target: NavigationTarget): Promise<boolean> => {
    const allowed = canNavigate(target);
    if (allowed === false || (allowed !== true && !(await allowed))) return false;
    if (target.section) setActiveSection(target.section);
    setDestination(target.destination ?? "section");
    if (target.entryId !== undefined) setSelectedId(target.entryId);
    if (target.question) {
      setQuestionTarget({ ...target.question, requestId: Date.now() });
    }
    return true;
  }, [canNavigate, setActiveSection, setSelectedId, setDestination, setQuestionTarget]);
  return { canNavigate, requestNavigation };
}
