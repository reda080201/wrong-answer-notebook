import type { WrongAnswerEntry } from "../../types";
import { normalizeEntry } from "../../utils/entry";
import { getStorageBackend } from "../storageBackend";
import { errorMessage } from "./shared";
import { reconcileBrowserExamSubmissionJournal } from "./examSubmission";

let loadedEntriesRevision: string | undefined;
let loadedEntries: WrongAnswerEntry[] | undefined;

export function updateLoadedEntriesRevision(revision: string | undefined): void {
  if (revision !== undefined) {
    if (loadedEntriesRevision !== revision) loadedEntries = undefined;
    loadedEntriesRevision = revision;
  }
}

export async function loadEntries(): Promise<WrongAnswerEntry[]> {
  try {
    const backend = getStorageBackend();
    if (backend.kind === "isolated-browser") {
      reconcileBrowserExamSubmissionJournal();
    }
    const snapshot = backend.loadEntriesSnapshot ? await backend.loadEntriesSnapshot() : undefined;
    const data = snapshot?.entries ?? await backend.loadEntries();
    loadedEntriesRevision = snapshot?.revision;
    const normalized = data.map(normalizeEntry);
    loadedEntries = normalized;
    return normalized;
  } catch (error) {
    throw new Error(errorMessage(error, "저장된 노트를 불러오지 못했습니다."), {
      cause: error,
    });
  }
}

export async function saveEntries(entries: WrongAnswerEntry[]): Promise<void> {
  try {
    const backend = getStorageBackend();
    let nextRevision: string | null | void = undefined;
    const previous = loadedEntries;
    if (backend.patchEntries && loadedEntriesRevision !== undefined && previous?.length === entries.length
      && entries.every((entry, ordinal) => entry.id === previous[ordinal].id)) {
      const patches = entries.flatMap((entry, ordinal) => entry === previous[ordinal] ? [] : [{ ordinal, entry }]);
      nextRevision = patches.length ? await backend.patchEntries(patches, loadedEntriesRevision) : loadedEntriesRevision;
    }
    if (typeof nextRevision !== "string") nextRevision = await backend.saveEntries(entries, loadedEntriesRevision);
    if (typeof nextRevision === "string") loadedEntriesRevision = nextRevision;
    loadedEntries = entries;
  } catch (error) {
    throw new Error(errorMessage(error, "노트를 저장하지 못했습니다."), {
      cause: error,
    });
  }
}
