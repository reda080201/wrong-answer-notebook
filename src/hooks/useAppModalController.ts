import { useCallback, useMemo, useState } from "react";
import type { SettingsTab } from "../components/SettingsModal";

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
    dismissedUpdateVersion, setDismissedUpdateVersion,
    openSettings, closeSettings,
    controller,
  };
}

export interface AppModalControllerGroup {
  settings: { open(tab?: SettingsTab): void; close(): void };
  examHistory: { open(): void; close(): void };
}
