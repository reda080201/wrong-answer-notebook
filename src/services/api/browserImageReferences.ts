import { AI_STUDY_STORAGE_KEY, isAiStudyStore } from "../../features/study-ai/model";
import type { WrongAnswerEntry } from "../../types";
import { EXAM_SESSIONS_STORAGE_KEY } from "../../features/exam/storage/examSessionStorage";
import { GENERATED_EXAMS_STORAGE_KEY } from "../../features/exam-builder/storage/generatedExamStorage";
import { GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY } from "../../features/gpt-solution-roundtrip/storage/gptSolutionRoundtripStorage";
import { getAllImageFilenames } from "../../utils/entry";
import { ENTRIES_STORAGE_KEY, parseStoredEntries } from "./shared";
import { assertImageReferenceStore } from "./imageReferenceValidation";

const BROWSER_IMAGE_REFERENCE_KEYS = [
  AI_STUDY_STORAGE_KEY,
  ENTRIES_STORAGE_KEY,
  EXAM_SESSIONS_STORAGE_KEY,
  GENERATED_EXAMS_STORAGE_KEY,
  GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY,
  "wrong-answer-import-workspace-draft",
  "wrong-answer-pending-deletions",
] as const;

const AI_IMAGE_FIELDS = new Set([
  "images", "questionImages", "explanationImages", "sourcePageImages", "linkedSourcePageImages",
  "selectedSourcePageImages", "imageReferences", "questionImageAssets", "sourcePageAssets",
  "image", "sourcePageImage", "renderedImage", "renderedQuestionPng",
]);

function collectImageFilenames(value: unknown, referenced: Set<string>, reporting = false, pages: unknown[] = [], parentKey = "", aiStudy = false): void {
  if (typeof value === "string") {
    if (aiStudy && !AI_IMAGE_FIELDS.has(parentKey)) return;
    if (/^[^/\\:]{1,255}\.(?:png|jpe?g|gif|webp)$/i.test(value) && !value.includes("..")) referenced.add(value);
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectImageFilenames(item, referenced, reporting, pages, parentKey, aiStudy));
  } else if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sourcePages = Array.isArray(record.sourcePageImages) ? record.sourcePageImages : pages;
    for (const [key, item] of Object.entries(record)) {
      // A mapped source page is the asset; reference retains its original printed filename.
      if (reporting && parentKey === "source" && key === "reference" && Number.isInteger(record.page) && Number(record.page) > 0 && typeof sourcePages[Number(record.page) - 1] === "string") continue;
      collectImageFilenames(item, referenced, reporting, sourcePages, key, aiStudy);
    }
  }
}

export function getBrowserProtectedImageReferences(
  entries: WrongAnswerEntry[],
  options: { excludePendingDeletionIds?: readonly string[]; includeStoredEntries?: boolean; onlyKeys?: readonly string[]; excludeAiStudy?: boolean; reporting?: boolean } = {},
): Set<string> {
  const referenced = new Set(entries.flatMap(getAllImageFilenames));
  const excluded = new Set(options.excludePendingDeletionIds ?? []);
  for (const key of BROWSER_IMAGE_REFERENCE_KEYS) {
    if (options.excludeAiStudy && key === AI_STUDY_STORAGE_KEY) continue;
    if (options.onlyKeys && !options.onlyKeys.includes(key)) continue;
    // A v1 restore replaces entries but retains the other reference stores.
    if (key === ENTRIES_STORAGE_KEY && options.includeStoredEntries === false) continue;
    const stored = localStorage.getItem(key);
    if (stored === null) continue;
    let value: unknown;
    try {
      value = JSON.parse(stored);
    } catch (cause) {
      throw new Error(`저장된 이미지 참조(${key})를 읽지 못했습니다.`, { cause });
    }
    const kind = key === ENTRIES_STORAGE_KEY ? "entries" : key === EXAM_SESSIONS_STORAGE_KEY ? "exam"
      : key === GENERATED_EXAMS_STORAGE_KEY ? "generated"
        : key === GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY ? "gpt"
          : key === "wrong-answer-import-workspace-draft" ? "workspace" : "pending";
    if (key === AI_STUDY_STORAGE_KEY) { if (!isAiStudyStore(value)) throw new Error("AI 대화의 이미지 참조 형식이 잘못되었습니다."); }
    else assertImageReferenceStore(value, kind);
    if (key === "wrong-answer-pending-deletions" && Array.isArray(value)) {
      value = value.filter((record) => !record || typeof record !== "object" || !excluded.has(String((record as { id?: unknown }).id ?? "")));
    }
    collectImageFilenames(value, referenced, options.reporting, [], "", key === AI_STUDY_STORAGE_KEY);
  }
  return referenced;
}

export function loadBrowserEntriesForImageReferences(): WrongAnswerEntry[] {
  const raw = localStorage.getItem(ENTRIES_STORAGE_KEY);
  if (raw === null) return [];
  let stored: unknown;
  try { stored = JSON.parse(raw); }
  catch (cause) { throw new Error("저장된 항목의 이미지 참조를 읽지 못했습니다.", { cause }); }
  assertImageReferenceStore(stored, "entries");
  return parseStoredEntries(stored);
}
