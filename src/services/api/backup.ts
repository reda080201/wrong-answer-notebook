import { EXAM_CORRECTIONS_STORAGE_KEY, isExamCorrections } from "./examCorrections";
import type { ExamCorrection } from "../../features/exam/services/examCorrections";
import { collectOriginalDocuments, decodeOriginal, encodeOriginal, readOriginal, storeOriginal, verifyOriginal } from "../originalDocuments";
import { AI_STUDY_STORAGE_KEY, AI_BACKUP_PREFERENCE_KEY, isAiStudyStore, type AiStudyStore } from "../../features/study-ai/model";
import { pickBrowserFiles } from "./browserFilePicker";
import { backupFilename } from "./backupFilename";
import { readUiStorageValue } from "../uiStorage";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { AppSettings, ExamSession, GeneratedExam, IntegrityReport, KnowledgeGraphStore, OrphanImagePreview, WrongAnswerEntry, ReviewSession } from "../../types";
import type { ImportWorkspace } from "../../features/import-workspace/model/importWorkspace";
import { isGptSolutionRoundtripDraftArray, type GptSolutionRoundtripDraft } from "../../features/gpt-solution-roundtrip/model";
import { EXAM_SESSIONS_STORAGE_KEY } from "../../features/exam/storage/examSessionStorage";
import { GENERATED_EXAMS_STORAGE_KEY } from "../../features/exam-builder/storage/generatedExamStorage";
import { isLibraryFolderArray, type LibraryFolder } from "../../models/library";
import { LIBRARY_FOLDERS_STORAGE_KEY } from "./libraryFolders";
import { GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY } from "../../features/gpt-solution-roundtrip/storage/gptSolutionRoundtripStorage";
import { getBrowserProtectedImageReferences as collectBrowserImageReferences } from "./browserImageReferences";
import { readStorageJson, writeStorageJson } from "../storageJson";
import { clearImageUrlCache } from "./images";
import {
  ENTRIES_STORAGE_KEY,
  ENTRIES_SCHEMA_VERSION,
  errorMessage,
  isUnknownStorageValue,
  parseStoredEntries,
  SETTINGS_STORAGE_KEY,
} from "./shared";
import { normalizeSettings } from "./settings";
import { getStorageBackendKind } from "../storageBackend";
import { REVIEW_SESSIONS_STORAGE_KEY, normalizeReviewSession } from "../../features/review/storage/reviewSessionStorage";
import { EMPTY_KNOWLEDGE_GRAPH, isKnowledgeGraphStore, normalizeKnowledgeGraph } from "../../models/knowledgeGraph";

const IMPORT_WORKSPACE_DRAFT_STORAGE_KEY = "wrong-answer-import-workspace-draft";

interface BrowserBackupMeta<Version extends 1 | 2> {
  version: Version;
  createdAt: string;
  source: "browser";
}

interface BrowserBackupPayloadBase {
  entries: WrongAnswerEntry[];
  settings: AppSettings;
  browserImages: Record<string, string>;
}

export interface BrowserBackupPayloadV1 extends BrowserBackupPayloadBase {
  meta: BrowserBackupMeta<1>;
}

export interface BrowserBackupPayloadV2 extends BrowserBackupPayloadBase {
  meta: BrowserBackupMeta<2>;
  examSessions: ExamSession[];
  examCorrections?: ExamCorrection[];
  generatedExams: GeneratedExam[];
  libraryFolders: LibraryFolder[];
  gptSolutionDrafts: GptSolutionRoundtripDraft[];
  importWorkspaceDraft: ImportWorkspace | null;
  reviewSessions?: ReviewSession[];
  knowledgeGraph?: KnowledgeGraphStore;
  aiStudy?: AiStudyStore;
  originalAssetsV1?: Record<string, string>;
}

export type BackupPayload = BrowserBackupPayloadV1 | BrowserBackupPayloadV2;

export interface RestoreBackupResult {
  restored: true;
  warnings: string[];
}

function browserBackupImageKey(filename: string): string {
  return filename.startsWith("img_") ? filename : "img_" + filename;
}

async function readBrowserBackupSnapshot(
  fallbackEntries: WrongAnswerEntry[],
  fallbackSettings: AppSettings,
): Promise<Omit<BrowserBackupPayloadV2, "meta">> {
  const storedEntries = readStorageJson(localStorage, ENTRIES_STORAGE_KEY, isUnknownStorageValue);
  const storedSettings = readStorageJson(localStorage, SETTINGS_STORAGE_KEY, isUnknownStorageValue);
  const entries = storedEntries === null ? fallbackEntries : parseStoredEntries(storedEntries);
  if (storedSettings !== null && (!storedSettings || typeof storedSettings !== "object" || Array.isArray(storedSettings))) {
    throw new Error("저장된 설정 형식이 올바르지 않습니다.");
  }
  const importWorkspaceDraft = readBrowserValue(
    IMPORT_WORKSPACE_DRAFT_STORAGE_KEY,
    isImportWorkspace,
    "가져오기 작업실 초안",
    null,
  );
  const { listBrowserImages } = await import("./browserImageStore");
  const browserImages = await listBrowserImages();
  const includeAiConversations = readUiStorageValue(AI_BACKUP_PREFERENCE_KEY) === "true";
  if (!includeAiConversations) {
    const chat = collectBrowserImageReferences([], { onlyKeys: [AI_STUDY_STORAGE_KEY] });
    const others = collectBrowserImageReferences(entries, { excludeAiStudy: true });
    const sharedKeys = new Set(Array.from(others, browserBackupImageKey));
    for (const filename of chat) {
      const key = browserBackupImageKey(filename);
      if (!sharedKeys.has(key)) delete browserImages[key];
    }
  }
  return {
    ...(includeAiConversations ? { aiStudy: readBrowserValue(AI_STUDY_STORAGE_KEY, isAiStudyStore, "AI 대화", { version: 1 as const, conversations: [] }) } : {}),
    entries,
    settings: storedSettings === null ? fallbackSettings : normalizeSettings(storedSettings as AppSettings),
    browserImages,
    examCorrections: readBrowserValue(EXAM_CORRECTIONS_STORAGE_KEY, isExamCorrections, "재채점 기록", []),
    examSessions: readBrowserArray<ExamSession>(EXAM_SESSIONS_STORAGE_KEY, "모의고사 세션"),
    generatedExams: readBrowserArray<GeneratedExam>(GENERATED_EXAMS_STORAGE_KEY, "생성 모의고사"),
    libraryFolders: readBrowserValue(LIBRARY_FOLDERS_STORAGE_KEY, isLibraryFolderArray, "폴더 목록", []),
    gptSolutionDrafts: readBrowserValue(
      GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY,
      isGptSolutionRoundtripDraftArray,
      "GPT 해설 초안",
      [],
    ),
    importWorkspaceDraft,
    reviewSessions: readBrowserValue(REVIEW_SESSIONS_STORAGE_KEY, isReviewSessionArray, "복습 세션", []).map(normalizeReviewSession),
    knowledgeGraph: normalizeKnowledgeGraph(readBrowserValue("wrong-answer-knowledge-graph", isKnowledgeGraphStore, "지식 그래프", EMPTY_KNOWLEDGE_GRAPH)),
  };
}

function readBrowserValue<T>(
  key: string,
  guard: (value: unknown) => value is T,
  label: string,
  fallback: T,
): T {
  if (localStorage.getItem(key) === null) return fallback;
  const value = readStorageJson(localStorage, key, guard);
  if (value === null) throw new Error(`${label} 저장 형식이 올바르지 않습니다.`);
  return value;
}

function readBrowserArray<T>(key: string, label: string): T[] {
  return readBrowserValue(key, Array.isArray as (value: unknown) => value is T[], label, []);
}

function isImportWorkspace(value: unknown): value is ImportWorkspace {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const workspace = value as Partial<ImportWorkspace>;
  return typeof workspace.id === "string"
    && typeof workspace.createdAt === "string"
    && typeof workspace.updatedAt === "string"
    && typeof workspace.status === "string"
    && Array.isArray(workspace.sourceFiles)
    && Array.isArray(workspace.assets)
    && Array.isArray(workspace.groups)
    && Array.isArray(workspace.unassignedBlocks)
    && Array.isArray(workspace.excludedBlocks)
    && Array.isArray(workspace.warnings)
    && Number.isFinite(workspace.revision);
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && !Number.isNaN(Date.parse(value));
}

function isImageMap(value: unknown): value is Record<string, string> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
    && Object.entries(value as Record<string, unknown>).every(
      ([key, image]) => key.startsWith("img_") && typeof image === "string",
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isExamSessionArray(value: unknown): value is ExamSession[] {
  return Array.isArray(value) && value.every((item) => isRecord(item)
    && typeof item.id === "string" && typeof item.entryId === "string"
    && typeof item.title === "string" && typeof item.subject === "string"
    && Array.isArray(item.questions) && Array.isArray(item.responses)
    && typeof item.currentQuestionIndex === "number"
    && typeof item.startedAt === "string" && typeof item.updatedAt === "string");
}

function isGeneratedExamArray(value: unknown): value is GeneratedExam[] {
  return Array.isArray(value) && value.every((item) => isRecord(item)
    && typeof item.id === "string" && typeof item.title === "string"
    && typeof item.subject === "string" && typeof item.preset === "string"
    && typeof item.seed === "string" && Array.isArray(item.questions)
    && isRecord(item.generationReport));
}

function isReviewSessionArray(value: unknown): value is ReviewSession[] {
  return Array.isArray(value) && value.every((item) => isRecord(item)
    && typeof item.id === "string"
    && ["today", "random", "difficult", "important", "selection"].includes(String(item.mode))
    && Array.isArray(item.itemRefs)
    && item.itemRefs.every((ref) => isRecord(ref)
      && (ref.kind === "entry" || ref.kind === "sheet-question")
      && typeof ref.entryId === "string"
      && (ref.questionNumber === undefined || typeof ref.questionNumber === "string"))
    && typeof item.currentIndex === "number"
    && Number.isInteger(item.currentIndex)
    && item.currentIndex >= 0
    && item.currentIndex <= item.itemRefs.length
    && Array.isArray(item.completedItemKeys)
    && item.completedItemKeys.every((key) => typeof key === "string")
    && Array.isArray(item.reviewEvents)
    && item.reviewEvents.every((event) => isRecord(event)
      && typeof event.id === "string"
      && typeof event.reviewedAt === "string"
      && (event.result === "again" || event.result === "hard" || event.result === "good"))
    && typeof item.createdAt === "string"
    && typeof item.updatedAt === "string"
    && (item.seedFingerprint === undefined || typeof item.seedFingerprint === "string"));
}

function isBrowserBackupPayload(value: unknown): value is BackupPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Partial<BackupPayload>;
  if (!payload.meta || payload.meta.source !== "browser" || !isIsoDate(payload.meta.createdAt)) return false;
  if (payload.meta.version !== 1 && payload.meta.version !== 2) return false;
  const common = Array.isArray(payload.entries)
    && Boolean(payload.settings && typeof payload.settings === "object" && !Array.isArray(payload.settings))
    && isImageMap(payload.browserImages);
  if (!common || payload.meta.version === 1) return common;
  const v2 = payload as Partial<BrowserBackupPayloadV2>;
  return isExamSessionArray(v2.examSessions)
    && (v2.examCorrections === undefined || isExamCorrections(v2.examCorrections))
    && isGeneratedExamArray(v2.generatedExams)
    && isLibraryFolderArray(v2.libraryFolders)
    && isGptSolutionRoundtripDraftArray(v2.gptSolutionDrafts)
    && (v2.aiStudy === undefined || isAiStudyStore(v2.aiStudy))
    && (v2.reviewSessions === undefined || isReviewSessionArray(v2.reviewSessions))
    && (v2.importWorkspaceDraft === null || isImportWorkspace(v2.importWorkspaceDraft));
}

function restoreBrowserStorageSnapshot(snapshot: Map<string, string | null>): void {
  for (const key of snapshot.keys()) localStorage.removeItem(key);
  for (const [key, value] of snapshot) {
    if (value !== null) localStorage.setItem(key, value);
  }
}

/**
 * Browser backups span entries, settings, and image keys. Keep their writes
 * all-or-nothing so quota failures cannot leave a mixed point-in-time state.
 */
export async function applyBrowserBackupAtomically(payload: BackupPayload): Promise<RestoreBackupResult> {
  if (getStorageBackendKind() !== "isolated-browser") throw new Error("브라우저 백업 복원은 격리 브라우저 저장소에서만 사용할 수 있습니다.");
  if (!isBrowserBackupPayload(payload)) throw new Error("브라우저 백업 형식이 올바르지 않습니다.");

  const v2Payload = payload.meta.version === 2 ? payload as BrowserBackupPayloadV2 : null;
  const documents = collectOriginalDocuments({ entries: payload.entries, draft: v2Payload?.importWorkspaceDraft });
  const originals = v2Payload?.originalAssetsV1;
  if (documents.length && (!originals || typeof originals !== "object" || Array.isArray(originals))) {
    throw new Error("백업에 원본 문서 자산이 없습니다.");
  }
  const decoded = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const doc of documents) {
    let bytes = decoded.get(doc.originalAssetId);
    if (!bytes) {
      const encoded = originals?.[doc.originalAssetId];
      if (typeof encoded !== "string") throw new Error(`백업에 원본 문서가 없습니다: ${doc.filename}`);
      bytes = decodeOriginal(encoded);
      decoded.set(doc.originalAssetId, bytes);
    }
    await verifyOriginal(doc, bytes);
  }
  for (const [id, bytes] of decoded) {
    await storeOriginal(documents.find(doc => doc.originalAssetId === id)!, bytes);
  }
  if (v2Payload?.knowledgeGraph !== undefined && !isKnowledgeGraphStore(v2Payload.knowledgeGraph)) {
    throw new Error("백업의 지식 그래프 형식이 올바르지 않습니다.");
  }
  const retainedReferences = v2Payload ? v2Payload.aiStudy ? new Set<string>() : collectBrowserImageReferences([], { includeStoredEntries: false, onlyKeys: [AI_STUDY_STORAGE_KEY] })
    : collectBrowserImageReferences([], { includeStoredEntries: false });
  const { listBrowserImages, replaceBrowserImages } = await import("./browserImageStore");
  const previousImages = await listBrowserImages();
  const restoredImages = { ...payload.browserImages };
  for (const filename of retainedReferences) {
    const key = browserBackupImageKey(filename);
    const existing = previousImages[key];
    const incoming = restoredImages[key];
    if (existing !== undefined && incoming !== undefined && existing !== incoming) {
      throw new Error(`유지할 자료의 이미지와 백업 이미지가 충돌합니다 (${filename}). 원본을 확인한 뒤 다시 시도하세요.`);
    }
    if (existing === undefined && incoming === undefined) {
      throw new Error(`유지할 자료의 이미지를 찾을 수 없습니다 (${filename}). 이미지 연결을 확인한 뒤 다시 시도하세요.`);
    }
    if (existing !== undefined) restoredImages[key] = existing;
  }
  const managedKeys = new Set([
    ENTRIES_STORAGE_KEY,
    SETTINGS_STORAGE_KEY,
    ...Object.keys(localStorage).filter((key) => key.startsWith("img_")),
    ...Object.keys(payload.browserImages),
  ]);
  if (v2Payload) {
    if (v2Payload.aiStudy) managedKeys.add(AI_STUDY_STORAGE_KEY);
    managedKeys.add(EXAM_SESSIONS_STORAGE_KEY);
    managedKeys.add(EXAM_CORRECTIONS_STORAGE_KEY);
    managedKeys.add(GENERATED_EXAMS_STORAGE_KEY);
    managedKeys.add(LIBRARY_FOLDERS_STORAGE_KEY);
    managedKeys.add(GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY);
    managedKeys.add(IMPORT_WORKSPACE_DRAFT_STORAGE_KEY);
    managedKeys.add(REVIEW_SESSIONS_STORAGE_KEY);
    managedKeys.add("wrong-answer-knowledge-graph");
  }
  const previous = new Map([...managedKeys].map((key) => [key, localStorage.getItem(key)]));

  try {
    for (const key of managedKeys) localStorage.removeItem(key);
    writeStorageJson(localStorage, ENTRIES_STORAGE_KEY, {
      schemaVersion: ENTRIES_SCHEMA_VERSION,
      entries: payload.entries,
    });
    writeStorageJson(localStorage, SETTINGS_STORAGE_KEY, normalizeSettings(payload.settings));
    await replaceBrowserImages(restoredImages);
    if (v2Payload) {
      if (v2Payload.aiStudy) writeStorageJson(localStorage, AI_STUDY_STORAGE_KEY, v2Payload.aiStudy);
      writeStorageJson(localStorage, EXAM_SESSIONS_STORAGE_KEY, v2Payload.examSessions);
      writeStorageJson(localStorage, EXAM_CORRECTIONS_STORAGE_KEY, v2Payload.examCorrections ?? []);
      writeStorageJson(localStorage, GENERATED_EXAMS_STORAGE_KEY, v2Payload.generatedExams);
      writeStorageJson(localStorage, LIBRARY_FOLDERS_STORAGE_KEY, v2Payload.libraryFolders);
      writeStorageJson(localStorage, GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY, v2Payload.gptSolutionDrafts);
      if (v2Payload.importWorkspaceDraft) {
        writeStorageJson(localStorage, IMPORT_WORKSPACE_DRAFT_STORAGE_KEY, v2Payload.importWorkspaceDraft);
      }
      writeStorageJson(localStorage, REVIEW_SESSIONS_STORAGE_KEY, (v2Payload.reviewSessions ?? []).map(normalizeReviewSession));
      writeStorageJson(localStorage, "wrong-answer-knowledge-graph", normalizeKnowledgeGraph(v2Payload.knowledgeGraph ?? EMPTY_KNOWLEDGE_GRAPH));
    }
    clearImageUrlCache();
  } catch (error) {
    try {
      restoreBrowserStorageSnapshot(previous);
      await replaceBrowserImages(previousImages);
      clearImageUrlCache();
    } catch (rollbackError) {
      throw new Error("백업 복원과 원래 데이터 복구에 모두 실패했습니다.", {
        cause: rollbackError,
      });
    }
    throw new Error(errorMessage(error, "브라우저 백업을 복원하지 못했습니다."), { cause: error });
  }
  return {
    restored: true,
    warnings: v2Payload ? [] : ["이 v1 백업에는 오답·설정·이미지만 포함되어 나머지 브라우저 저장소는 유지했습니다."],
  };
}

export async function selectBackupDestination(): Promise<string | null> {
  if (getStorageBackendKind() === "desktop-proxy") {
    throw new Error("Web 데스크톱 저장소 모드의 백업은 데스크톱 앱에서 실행해 주세요.");
  }
  if (!isTauri()) return null;
  const backupPath = await save({
    title: "백업 저장",
    defaultPath: backupFilename("zip"),
    filters: [{ name: "ZIP", extensions: ["zip"] }],
  });
  return typeof backupPath === "string" ? backupPath : null;
}

export async function selectBackupSource(): Promise<string | File | null> {
  if (getStorageBackendKind() === "desktop-proxy") {
    throw new Error("Web 데스크톱 저장소 모드의 복원은 데스크톱 앱에서 실행해 주세요.");
  }
  if (isTauri()) {
    const selected = await open({ multiple: false, filters: [{ name: "ZIP", extensions: ["zip"] }] });
    return typeof selected === "string" ? selected : null;
  }
  return (await pickBrowserFiles("application/json,.json"))[0] ?? null;
}

export async function createBackupAtDestination(
  backupPath: string | null,
  entries: WrongAnswerEntry[],
  settings: AppSettings,
): Promise<string> {
  if (getStorageBackendKind() === "desktop-proxy") {
    throw new Error("Web 데스크톱 저장소 모드의 백업은 데스크톱 앱에서 실행해 주세요.");
  }
  if (isTauri()) {
    if (!backupPath) return "백업이 취소되었습니다.";
    await invoke("create_backup_zip", { backupPath, includeAiConversations: readUiStorageValue(AI_BACKUP_PREFERENCE_KEY) === "true" });
    return `백업을 저장했습니다: ${backupPath}`;
  }
  const snapshot = await readBrowserBackupSnapshot(entries, settings);
  const documents = collectOriginalDocuments({ entries: snapshot.entries, draft: snapshot.importWorkspaceDraft });
  const assets = new Map<string, string>();
  for (const doc of documents) {
    const bytes = await readOriginal(doc);
    if (!assets.has(doc.originalAssetId)) assets.set(doc.originalAssetId, encodeOriginal(bytes));
  }
  const payload: BackupPayload = {
    meta: { version: 2, createdAt: new Date().toISOString(), source: "browser" },
    ...snapshot,
    ...(assets.size ? { originalAssetsV1: Object.fromEntries(assets) } : {}),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = backupFilename("json");
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return "브라우저 백업 파일을 내려받았습니다.";
}

export async function restoreBackupFromSource(source: string | File): Promise<BackupPayload | RestoreBackupResult> {
  if (isTauri()) {
    const restored = await invoke<RestoreBackupResult>("restore_backup_zip", { backupPath: source });
    clearImageUrlCache();
    return restored;
  }
  if (!(source instanceof File)) throw new Error("브라우저 백업 파일을 찾을 수 없습니다.");
  const payload: unknown = JSON.parse(await source.text());
  if (!isBrowserBackupPayload(payload)) throw new Error("브라우저 백업 형식이 올바르지 않습니다.");
  return payload;
}

export async function createBackup(
  entries: WrongAnswerEntry[],
  settings: AppSettings,
  beforeSnapshot?: () => Promise<void>,
): Promise<string> {
  try {
    if (isTauri()) {
      const backupPath = await selectBackupDestination();
      if (!backupPath) return "백업이 취소되었습니다.";
      await beforeSnapshot?.();
      return createBackupAtDestination(backupPath, entries, settings);
    }

    await beforeSnapshot?.();
    return createBackupAtDestination(null, entries, settings);
  } catch (error) {
    throw new Error(errorMessage(error, "백업을 만들지 못했습니다."), {
      cause: error,
    });
  }
}

export async function restoreBackup(
  beforeRestore?: () => Promise<void>,
): Promise<BackupPayload | RestoreBackupResult | null> {
  try {
    if (isTauri()) {
      const selected = await selectBackupSource();
      if (!selected || Array.isArray(selected)) return null;
      await beforeRestore?.();
      return restoreBackupFromSource(selected);
    }

    const selected = await selectBackupSource();
    if (!selected) return null;
    await beforeRestore?.();
    return restoreBackupFromSource(selected);
  } catch (error) {
    throw new Error(errorMessage(error, "백업을 복원하지 못했습니다."), {
      cause: error,
    });
  }
}

export async function runNativeIntegrityCheck(): Promise<IntegrityReport | null> {
  if (!isTauri()) return null;
  return invoke<IntegrityReport>("run_integrity_check");
}

function getBrowserProtectedImageReferences(entries: WrongAnswerEntry[]): Set<string> {
  return collectBrowserImageReferences(entries);
}

export async function previewOrphanImages(): Promise<OrphanImagePreview> {
  if (isTauri()) {
    return invoke<OrphanImagePreview>("preview_orphan_images");
  }

  const stored = readStorageJson(localStorage, ENTRIES_STORAGE_KEY, isUnknownStorageValue);
  const entries = stored === null ? [] : parseStoredEntries(stored);
  const referenced = getBrowserProtectedImageReferences(entries);
  const { listBrowserImages } = await import("./browserImageStore");
  const browserImages = await listBrowserImages();
  const filenames = Object.keys(browserImages).filter((key) => !referenced.has(key));
  const totalBytes = filenames.reduce((sum, filename) => sum + (browserImages[filename]?.length ?? 0), 0);
  return { filenames, totalBytes };
}

export async function cleanupOrphanImages(): Promise<number> {
  if (isTauri()) {
    return invoke<number>("cleanup_orphan_images");
  }

  const stored = readStorageJson(localStorage, ENTRIES_STORAGE_KEY, isUnknownStorageValue);
  const entries = stored === null ? [] : parseStoredEntries(stored);
  const referenced = getBrowserProtectedImageReferences(entries);
  let removed = 0;
  const { listBrowserImages, deleteBrowserImage } = await import("./browserImageStore");
  const browserImages = await listBrowserImages();
  for (const key of Object.keys(browserImages)) {
    if (!referenced.has(key)) {
      await deleteBrowserImage(key);
      clearImageUrlCache(key);
      removed += 1;
    }
  }
  return removed;
}

export async function createAutoBackup(): Promise<string | null> {
  if (!isTauri()) return null;
  return invoke<string>("create_auto_backup");
}

export async function createPreUpdateBackup(fromVersion: string, toVersion: string): Promise<string | null> {
  if (!isTauri()) return null;
  return invoke<string>("create_pre_update_backup", { fromVersion, toVersion });
}
