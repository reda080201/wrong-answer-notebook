import { useCallback, useState } from "react";
import { getStorageBackendKind } from "../services/storageBackend";
import type { NavigationDestination } from "./useNavigationHistory";

export function useNotebookWorkspace() {
  const storageBackendKind = getStorageBackendKind();
  const [destination, setDestination] = useState<NavigationDestination>("section");
  const [readerEntryId, setReaderEntryId] = useState<string | null>(null);
  const [workspaceRequested, setWorkspaceRequested] = useState(storageBackendKind !== "tauri");
  const [examDataRequested, setExamDataRequested] = useState(storageBackendKind !== "tauri");
  const activateWorkspace = useCallback(() => setWorkspaceRequested(true), []);
  const activateExamWorkspace = useCallback(() => {
    activateWorkspace();
    setExamDataRequested(true);
  }, [activateWorkspace]);
  const changeDestination = useCallback((next: NavigationDestination) => {
    const catalogScreen = next === "question_bank" || next === "learning_hub";
    // The SQLite catalog screens own their filters and load just the selected data.
    if (next !== "section" && !(catalogScreen && storageBackendKind === "tauri")) {
      activateWorkspace();
      if (catalogScreen) setExamDataRequested(true);
    }
    if (next !== "section") setReaderEntryId(null);
    setDestination(next);
  }, [activateWorkspace, storageBackendKind]);

  return {
    storageBackendKind, destination, changeDestination, readerEntryId, setReaderEntryId,
    workspaceRequested, examDataRequested, setExamDataRequested, activateWorkspace, activateExamWorkspace,
  };
}
