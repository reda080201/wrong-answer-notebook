import { useCallback, useState } from "react";
import { getStorageBackendKind } from "../services/storageBackend";
import type { NavigationDestination } from "./useNavigationHistory";

export function useNotebookWorkspace() {
  const storageBackendKind = getStorageBackendKind();
  const [destination, setDestination] = useState<NavigationDestination>("section");
  const [readerEntryId, setReaderEntryId] = useState<string | null>(null);
  const workspaceRequested = storageBackendKind !== "tauri";
  const [examDataRequested, setExamDataRequested] = useState(workspaceRequested);
  const changeDestination = useCallback((next: NavigationDestination) => {
    if (next !== "section") setReaderEntryId(null);
    setDestination(next);
  }, []);

  return {
    storageBackendKind, destination, changeDestination, readerEntryId, setReaderEntryId,
    workspaceRequested, examDataRequested, setExamDataRequested,
  };
}
