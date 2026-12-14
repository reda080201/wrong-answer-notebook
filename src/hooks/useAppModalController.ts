import { useCallback, useMemo, useState } from "react";
import type { SettingsTab } from "../components/SettingsModal";
import type { WrongAnswerEntry } from "../types";

export function useAppModalController() {
  const [showSettings, setShowSettings] = useState(false);
  const [learningHubTarget, setLearningHubTarget] = useState<{ entryId: string; blockId: string } | null>(null);
  const [examHistoryOpen, setExamHistoryOpen] = useState(false);
  const [learningCandidateEntryId, setLearningCandidateEntryId] = useState<string | null>(null);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined);
  const [questionTarget, setQuestionTarget] = useState<{
    entryId: string;
    questionNumber: string;
    requestId: number;
  } | null>(null);
  const [realExamStartEntry, setRealExamStartEntry] = useState<WrongAnswerEntry | null>(null);
  const [realExamMinutes, setRealExamMinutes] = useState(50);
  const [realExamShowTimer, setRealExamShowTimer] = useState(true);
  const [realExamAnswerSheetOpen, setRealExamAnswerSheetOpen] = useState(true);
  const [realExamAnswerSheetLayout, setRealExamAnswerSheetLayout] = useState<"auto" | "vertical" | "horizontal">("auto");
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);

  const openSettings = useCallback((tab?: SettingsTab) => {
    setSettingsInitialTab(tab);
    setShowSettings(true);
  }, []);
  const closeSettings = useCallback(() => setShowSettings(false), []);
  const controller = useMemo<AppModalControllerGroup>(() => ({
    settings: { open: openSettings, close: closeSettings },
    examHistory: { open: () => setExamHistoryOpen(true), close: () => setExamHistoryOpen(false) },
  }), [closeSettings, openSettings]);
  return {
    showSettings, setShowSettings,
    learningHubTarget, setLearningHubTarget,
    examHistoryOpen, setExamHistoryOpen,
    learningCandidateEntryId, setLearningCandidateEntryId,
    settingsInitialTab, setSettingsInitialTab,
    questionTarget, setQuestionTarget,
    realExamStartEntry, setRealExamStartEntry,
    realExamMinutes, setRealExamMinutes,
    realExamShowTimer, setRealExamShowTimer,
    realExamAnswerSheetOpen, setRealExamAnswerSheetOpen,
    realExamAnswerSheetLayout, setRealExamAnswerSheetLayout,
    dismissedUpdateVersion, setDismissedUpdateVersion,
    openSettings, closeSettings,
    controller,
  };
}

export interface AppModalControllerGroup {
  settings: { open(tab?: SettingsTab): void; close(): void };
  examHistory: { open(): void; close(): void };
}
