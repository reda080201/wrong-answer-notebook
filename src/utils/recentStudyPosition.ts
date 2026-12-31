import { readUiStorageValue, writeUiStorageJson } from "../services/uiStorage";

const key = "wrong-answer-recent-study-position";

export interface RecentStudyPosition {
  entryId: string;
  updatedAt: string;
  questionNumber?: string;
  index: number;
  scrollTop: number;
  original: boolean;
  originalPage?: number;
}

export function readRecentStudyPosition(): RecentStudyPosition | null {
  const raw = readUiStorageValue(key);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<RecentStudyPosition> | null;
    if (!value || typeof value.entryId !== "string" || !value.entryId || typeof value.updatedAt !== "string"
        || typeof value.index !== "number" || !Number.isSafeInteger(value.index) || value.index < 0
        || typeof value.scrollTop !== "number" || !Number.isFinite(value.scrollTop) || value.scrollTop < 0
        || typeof value.original !== "boolean"
        || (value.originalPage !== undefined && (!Number.isSafeInteger(value.originalPage) || value.originalPage < 0))
        || (value.questionNumber !== undefined && typeof value.questionNumber !== "string")) return null;
    return value as RecentStudyPosition;
  } catch {
    return null;
  }
}

export function saveRecentStudyPosition(value: RecentStudyPosition) {
  writeUiStorageJson(key, value);
}
