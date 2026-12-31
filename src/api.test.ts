import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validPngBytes } from "./test/fixtures/validPng";
import { withBuiltInPromptTemplates } from "./services/api/prompts";
import { normalizeSettings } from "./services/api/settings";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: vi.fn(() => false),
  invoke: vi.fn(),
  convertFileSrc: vi.fn((path: string) => `asset://${path}`),
}));

import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  builtInPromptTemplates,
  applyBrowserBackupAtomically,
  createBackupAtDestination,
  defaultSettings,
  generateImportWithAi,
  getAiProviderStatus,
  loadExamSessions,
  loadGeneratedExams,
  MAX_IMPORT_IMAGE_BYTES,
  cleanupOrphanImages,
  deleteImage,
  clearImageUrlCache,
  getImageUrl,
  IMAGE_URL_CACHE_LIMIT,
  previewOrphanImages,
  saveExamSessions,
  saveGeneratedExams,
  saveImageFiles,
} from "./api";
import { EXAM_SESSIONS_STORAGE_KEY } from "./features/exam/storage/examSessionStorage";
import { GENERATED_EXAMS_STORAGE_KEY } from "./features/exam-builder/storage/generatedExamStorage";
import { LIBRARY_FOLDERS_STORAGE_KEY } from "./services/api/libraryFolders";
import { GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY } from "./features/gpt-solution-roundtrip/storage/gptSolutionRoundtripStorage";
import type { ExamSession, WrongAnswerEntry } from "./types";
import { IMPORT_LIMITS } from "./features/import/services/importLimits";

const mockedInvoke = vi.mocked(invoke);
const mockedIsTauri = vi.mocked(isTauri);

describe("builtInPromptTemplates", () => {
  it("shows built-in prompts alongside saved custom prompts without storing the built-in text in settings", () => {
    const builtIn = builtInPromptTemplates[0];
    const custom = { id: "custom-prompt", name: "내 프롬프트", content: "사용자 내용" };
    const settings = normalizeSettings({
      ...defaultSettings,
      promptTemplates: [builtIn, { ...builtIn, builtIn: false, content: "낡은 복사본" }, custom],
    });
    expect(settings.promptTemplates.map(template => template.id)).toEqual([custom.id]);
    const templates = withBuiltInPromptTemplates(settings.promptTemplates);
    expect(templates).toHaveLength(builtInPromptTemplates.length + 1);
    expect(templates[0]).toEqual(builtIn);
    expect(templates.at(-1)).toMatchObject(custom);
  });

  it("keeps the sheet JSON prompt strict about raw JSON, printed content, and excluded handwriting", () => {
    const prompt = builtInPromptTemplates.find((template) => template.id === "builtin-sheet-answer-json");

    expect(prompt?.content).toContain("도표/그래프/표");
    expect(prompt?.content).toContain("순수 JSON 객체 1개");
    expect(prompt?.content).toContain("학생 풀이 흔적은 question, memo, importantNotes, answerKey 어디에도 넣지 말고 rejectedNotes에만 기록");
    expect(prompt?.content).toContain("expectedQuestionNumbers");
    expect(prompt?.content).toContain("needsReview");
    expect(prompt?.content).toContain("모든 문항에 같은 difficulty를 반복해서 채우지 마");
    expect(prompt?.content).toContain("인라인은 $...$, 별도 줄 수식은 $$...$$");
    expect(prompt?.content).toContain("한 문항당 최대 1개");
    expect(prompt?.content).toContain("전체 learningBlocks diagram은 최대 3개");
    expect(prompt?.content).not.toContain('"tags"');
    expect(prompt?.content).not.toContain('"difficulty":');
  });

  it("adds a PNG package prompt without base64 image output", () => {
    const prompt = builtInPromptTemplates.find((template) => template.id === "builtin-sheet-png-package");

    expect(prompt?.content).toContain("import.json");
    expect(prompt?.content).toContain('"schemaVersion": "wrong-answer-notebook-import-v2"');
    expect(prompt?.content).toContain('"importType": "problem_sheet"');
    expect(prompt?.content).toContain('"entryKind": "problem_sheet"');
    expect(prompt?.content).toContain("figures");
    expect(prompt?.content).toContain("graph_1.png");
    expect(prompt?.content).toContain('"deterministic_cleanup"');
    expect(prompt?.content).toContain('"deterministic_redraw"');
    expect(prompt?.content).toContain("questionSourceCrops[].image");
    expect(prompt?.content).toContain("renderedQuestionPng");
    expect(prompt?.content).toContain("clamp하지 말고");
    expect(prompt?.content).toContain("base64 이미지");
    expect(prompt?.content).not.toContain('"tags"');
  });

  it("keeps the JSON-only prompt explicit about the problem-sheet entry kind", () => {
    const prompt = builtInPromptTemplates.find((template) => template.id === "builtin-sheet-answer-json");
    expect(prompt?.content).toContain('"entryKind": "problem_sheet"');
  });
});

describe("image file security limits", () => {
  beforeEach(() => {
    vi.stubGlobal("createImageBitmap", vi.fn(async (file: File) => {
      if (file.size < validPngBytes.length) throw new Error("corrupt image");
      return { width: 1, height: 1, close: vi.fn() };
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    mockedIsTauri.mockReturnValue(false);
    localStorage.clear();
    clearImageUrlCache();
  });

  it("exposes the shared 25MB import image cap", () => {
    expect(MAX_IMPORT_IMAGE_BYTES).toBe(IMPORT_LIMITS.MAX_IMAGE_BYTES);
    expect(MAX_IMPORT_IMAGE_BYTES).toBe(25 * 1024 * 1024);
  });

  it("rejects oversized browser image files", async () => {
    const largeImage = new File([new Uint8Array(MAX_IMPORT_IMAGE_BYTES + 1)], "large.png", {
      type: "image/png",
    });

    await expect(saveImageFiles([largeImage])).rejects.toThrow("25MB 이하");
  });

  it("stores browser image files in localStorage", async () => {
    const bytes = validPngBytes;
    const file = new File([bytes], "tiny.png", { type: "image/png" });

    const names = await saveImageFiles([file]);

    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^img_.*_tiny\.png$/);
    expect(localStorage.getItem(names[0])).toMatch(/^data:image\/png;base64,/);
    expect(mockedInvoke).not.toHaveBeenCalled();
  });

  it("invokes save_image_bytes with arrayBuffer bytes in Tauri mode", async () => {
    mockedIsTauri.mockReturnValue(true);
    mockedInvoke.mockResolvedValue("stored-graph.png");
    const bytes = validPngBytes;
    const file = new File([bytes], "graph.png", { type: "image/png" });

    const names = await saveImageFiles([file]);

    expect(names).toEqual(["stored-graph.png"]);
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    expect(mockedInvoke).toHaveBeenCalledWith("save_import_image_bytes", {
      filename: "graph.png",
      mime: "image/png",
      bytes: expect.any(Uint8Array),
    });
    const payload = mockedInvoke.mock.calls[0]?.[1] as { bytes: Uint8Array };
    expect(Array.from(payload.bytes)).toEqual(Array.from(bytes));
    expect(localStorage.length).toBe(0);
  });

  it("bounds desktop image URL caching and does not cache browser data URLs", async () => {
    mockedIsTauri.mockReturnValue(true);
    mockedInvoke.mockImplementation(async (_command, args) => `C:/images/${(args as { filename: string }).filename}`);
    for (let index = 0; index <= IMAGE_URL_CACHE_LIMIT; index += 1) {
      await getImageUrl(`image-${index}.png`);
    }
    const afterInitialLoad = mockedInvoke.mock.calls.length;
    await getImageUrl("image-0.png");
    expect(mockedInvoke).toHaveBeenCalledTimes(afterInitialLoad + 1);

    mockedIsTauri.mockReturnValue(false);
    localStorage.setItem("img_browser.png", "data:image/png;base64,value");
    await getImageUrl("img_browser.png");
    await getImageUrl("img_browser.png");
    expect(mockedInvoke).toHaveBeenCalledTimes(afterInitialLoad + 1);
  });

  it("rejects oversized image files in Tauri mode", async () => {
    mockedIsTauri.mockReturnValue(true);
    const largeImage = new File([new Uint8Array(MAX_IMPORT_IMAGE_BYTES + 1)], "large.png", {
      type: "image/png",
    });

    await expect(saveImageFiles([largeImage])).rejects.toThrow("25MB 이하");
    expect(mockedInvoke).not.toHaveBeenCalled();
  });

  it("accepts a supported image with an empty MIME type", async () => {
    const file = new File([validPngBytes], "empty-type.png", { type: "" });
    await expect(saveImageFiles([file])).resolves.toHaveLength(1);
  });

  it.each([false, true])("rejects header-only images before writing (Tauri %s)", async tauri => {
    mockedIsTauri.mockReturnValue(tauri);
    await expect(saveImageFiles([new File([validPngBytes.slice(0, 8)], "bad.png", { type: "image/png" })])).rejects.toThrow("디코딩");
    expect(localStorage.length).toBe(0);
    expect(mockedInvoke).not.toHaveBeenCalled();
  });
  it("rejects decode failures, zero dimensions and extension mismatches", async () => {
    const file = new File([validPngBytes], "valid.png");
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("damaged")));
    await expect(saveImageFiles([file])).rejects.toThrow("디코딩");
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 0, height: 1, close }));
    await expect(saveImageFiles([file])).rejects.toThrow("디코딩");
    expect(close).toHaveBeenCalledOnce();
    await expect(saveImageFiles([new File([validPngBytes], "bad.jpg")])).rejects.toThrow("확장자");
    expect(localStorage.length).toBe(0);
  });

  it("uses stored entries, including source pages and learning blocks, for browser orphan cleanup", async () => {
    localStorage.setItem("wrong-answer-entries", JSON.stringify({
      schemaVersion: 2,
      entries: [{
        id: "lecture-1",
        subject: "수학",
        title: "특강",
        question: "",
        entryKind: "lecture",
        questionImages: [],
        sourcePageImages: ["img_source.png"],
        learningBlocks: [{ id: "block-1", type: "concept", title: "", content: "", images: ["img_block.png"] }],
        explanationParts: [],
        annotations: [],
        tags: [],
        figures: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        mastered: false,
      }],
    }));
    localStorage.setItem("img_source.png", "data:image/png;base64,source");
    localStorage.setItem("img_block.png", "data:image/png;base64,block");
    localStorage.setItem("img_orphan.png", "data:image/png;base64,orphan");

    await expect(previewOrphanImages()).resolves.toEqual(expect.objectContaining({ filenames: ["img_orphan.png"] }));
    await expect(cleanupOrphanImages()).resolves.toBe(1);
    expect(localStorage.getItem("img_source.png")).toBeTruthy();
    expect(localStorage.getItem("img_block.png")).toBeTruthy();
    expect(localStorage.getItem("img_orphan.png")).toBeNull();
  });

  it("preserves an image removed from an entry while a saved exam still references it", async () => {
    localStorage.setItem("wrong-answer-entries", JSON.stringify({ schemaVersion: 2, entries: [] }));
    localStorage.setItem(EXAM_SESSIONS_STORAGE_KEY, JSON.stringify([{ id: "saved", questions: [{ questionImages: ["img_exam.png"] }] }]));
    localStorage.setItem("img_exam.png", "data:image/png;base64,exam");

    await deleteImage("img_exam.png");

    expect(localStorage.getItem("img_exam.png")).toBe("data:image/png;base64,exam");
  });

  it("stops image deletion when a saved image-reference store is malformed", async () => {
    localStorage.setItem("wrong-answer-entries", JSON.stringify({ schemaVersion: 2, entries: [] }));
    localStorage.setItem(EXAM_SESSIONS_STORAGE_KEY, "not-json");
    localStorage.setItem("img_exam.png", "data:image/png;base64,exam");

    await expect(deleteImage("img_exam.png")).rejects.toThrow("이미지 참조");
    expect(localStorage.getItem("img_exam.png")).toBe("data:image/png;base64,exam");
  });
  it("stops deletion and orphan cleanup for parseable malformed references", async () => {
    localStorage.setItem("wrong-answer-entries", JSON.stringify({ schemaVersion: 2, entries: [] }));
    localStorage.setItem(EXAM_SESSIONS_STORAGE_KEY, JSON.stringify({ broken: "lost array" }));
    localStorage.setItem("img_exam.png", "data:image/png;base64,exam");
    await expect(deleteImage("img_exam.png")).rejects.toThrow("이미지 참조");
    await expect(cleanupOrphanImages()).rejects.toThrow("이미지 참조");
    expect(localStorage.getItem("img_exam.png")).toBeTruthy();
  });
});

describe("browser ai provider fallback", () => {
  it("keeps browser mode manual-only and refuses frontend AI calls", async () => {
    const status = await getAiProviderStatus();

    expect(status).toEqual(expect.objectContaining({
      type: "manual",
      enabled: false,
      available: false,
    }));
    await expect(generateImportWithAi("prompt", "", [])).rejects.toThrow("데스크톱 앱");
  });
});

describe("browser backup restore transaction", () => {
  const IMPORT_WORKSPACE_DRAFT_STORAGE_KEY = "wrong-answer-import-workspace-draft";

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("replaces entries, settings, and images as one browser snapshot", async () => {
    localStorage.setItem("wrong-answer-entries", JSON.stringify({ schemaVersion: 2, entries: [{ id: "old-entry" }] }));
    localStorage.setItem("wrong-answer-settings", JSON.stringify({ theme: "dark" }));
    localStorage.setItem("img_old.png", "old-image");

    await applyBrowserBackupAtomically({
      meta: { version: 1, createdAt: "2026-01-01T00:00:00.000Z", source: "browser" },
      entries: [],
      settings: defaultSettings,
      browserImages: { "img_new.png": "new-image" },
    });

    expect(JSON.parse(localStorage.getItem("wrong-answer-entries") ?? "{}")).toEqual({ schemaVersion: 2, entries: [] });
    expect(localStorage.getItem("img_old.png")).toBeNull();
    expect(localStorage.getItem("img_new.png")).toBe("new-image");
  });

  it("rolls back every managed key when restoring an image exceeds storage capacity", async () => {
    const originalSetItem = Storage.prototype.setItem;
    localStorage.setItem("wrong-answer-entries", JSON.stringify({ schemaVersion: 2, entries: [{ id: "old-entry" }] }));
    localStorage.setItem("wrong-answer-settings", JSON.stringify({ theme: "dark" }));
    localStorage.setItem("img_old.png", "old-image");
    const before = Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]));
    let failImageWrite = true;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function setItem(this: Storage, key: string, value: string) {
      if (key === "img_new.png" && failImageWrite) {
        failImageWrite = false;
        throw new DOMException("quota", "QuotaExceededError");
      }
      return originalSetItem.call(this, key, value);
    });

    await expect(applyBrowserBackupAtomically({
      meta: { version: 1, createdAt: "2026-01-01T00:00:00.000Z", source: "browser" },
      entries: [],
      settings: defaultSettings,
      browserImages: { "img_new.png": "new-image" },
    })).rejects.toThrow("브라우저 백업을 복원하지 못했습니다");

    expect(Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))).toEqual(before);
  });

  it("reads the persisted browser snapshot after queues have flushed instead of stale caller props", async () => {
    localStorage.setItem("wrong-answer-entries", JSON.stringify({ schemaVersion: 2, entries: [] }));
    localStorage.setItem("wrong-answer-settings", JSON.stringify({ mcpBridge: { enabled: true, port: 45000 } }));
    let captured: Blob | null = null;
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn((blob: Blob) => {
        captured = blob;
        return "blob:backup";
      }),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    await createBackupAtDestination(null, [{ id: "stale" } as WrongAnswerEntry], defaultSettings);

    expect(captured).not.toBeNull();
    const payload = JSON.parse(await captured!.text());
    expect(payload.entries).toEqual([]);
    expect(payload.settings.mcpBridge.port).toBe(45000);
    expect(payload.meta).toEqual(expect.objectContaining({ version: 2, source: "browser" }));
    expect(payload).toEqual(expect.objectContaining({
      examSessions: [],
      generatedExams: [],
      libraryFolders: [],
      gptSolutionDrafts: [],
      importWorkspaceDraft: null,
      reviewSessions: [],
    }));
  });

  it("backs up and restores a valid selection review session", async () => {
    const session = {
      id: "selection-session", mode: "selection", itemRefs: [{ kind: "entry", entryId: "entry-1" }],
      currentIndex: 0, completedItemKeys: [], reviewEvents: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    };
    localStorage.setItem("wrong-answer-review-sessions", JSON.stringify([session]));
    let backupBlob: Blob | null = null;
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn((blob: Blob) => { backupBlob = blob; return "blob:selection-backup"; }),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    await expect(createBackupAtDestination(null, [], defaultSettings)).resolves.toContain("내려받았습니다");
    const payload = JSON.parse(await backupBlob!.text());
    expect(payload.reviewSessions).toEqual([session]);
    await expect(applyBrowserBackupAtomically(payload)).resolves.toEqual({ restored: true, warnings: [] });
    expect(JSON.parse(localStorage.getItem("wrong-answer-review-sessions")!)[0].mode).toBe("selection");
  });

  it("restores every browser persistent store atomically with a v2 payload", async () => {
    localStorage.setItem(EXAM_SESSIONS_STORAGE_KEY, JSON.stringify([{ id: "old-session" }]));
    localStorage.setItem(GENERATED_EXAMS_STORAGE_KEY, JSON.stringify([{ id: "old-exam" }]));
    localStorage.setItem(LIBRARY_FOLDERS_STORAGE_KEY, JSON.stringify([{ id: "old-folder" }]));
    localStorage.setItem(GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY, JSON.stringify([{ id: "old-draft" }]));
    localStorage.setItem(IMPORT_WORKSPACE_DRAFT_STORAGE_KEY, JSON.stringify({ id: "old-workspace" }));

    const result = await applyBrowserBackupAtomically({
      meta: { version: 2, createdAt: "2026-01-01T00:00:00.000Z", source: "browser" },
      entries: [],
      settings: defaultSettings,
      browserImages: {},
      examSessions: [],
      generatedExams: [],
      libraryFolders: [],
      gptSolutionDrafts: [],
      importWorkspaceDraft: null,
      reviewSessions: [],
    });

    expect(result).toEqual({ restored: true, warnings: [] });
    expect(localStorage.getItem(EXAM_SESSIONS_STORAGE_KEY)).toBe("[]");
    expect(localStorage.getItem(GENERATED_EXAMS_STORAGE_KEY)).toBe("[]");
    expect(localStorage.getItem(LIBRARY_FOLDERS_STORAGE_KEY)).toBe("[]");
    expect(localStorage.getItem(GPT_SOLUTION_ROUNDTRIP_DRAFTS_STORAGE_KEY)).toBe("[]");
    expect(localStorage.getItem(IMPORT_WORKSPACE_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it("keeps newer browser stores when applying a valid legacy v1 backup and reports a warning", async () => {
    localStorage.setItem(EXAM_SESSIONS_STORAGE_KEY, JSON.stringify([{ id: "keep-session", questions: [] }]));
    localStorage.setItem(GENERATED_EXAMS_STORAGE_KEY, JSON.stringify([{ id: "keep-exam", questions: [] }]));

    const result = await applyBrowserBackupAtomically({
      meta: { version: 1, createdAt: "2026-01-01T00:00:00.000Z", source: "browser" },
      entries: [],
      settings: defaultSettings,
      browserImages: {},
    });

    expect(result.warnings).toHaveLength(1);
    expect(localStorage.getItem(EXAM_SESSIONS_STORAGE_KEY)).toContain("keep-session");
    expect(localStorage.getItem(GENERATED_EXAMS_STORAGE_KEY)).toContain("keep-exam");
  });

  it("strictly rejects invalid v2 metadata and store shapes before changing storage", async () => {
    localStorage.setItem(EXAM_SESSIONS_STORAGE_KEY, JSON.stringify([{ id: "keep" }]));
    const before = Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]));

    await expect(applyBrowserBackupAtomically({
      meta: { version: 2, createdAt: "not-a-date", source: "browser" },
      entries: [],
      settings: defaultSettings,
      browserImages: {},
      examSessions: {} as never,
      generatedExams: [],
      libraryFolders: [],
      gptSolutionDrafts: [],
      importWorkspaceDraft: null,
    })).rejects.toThrow("브라우저 백업 형식이 올바르지 않습니다");

    expect(Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))).toEqual(before);
  });

  it("rejects malformed review session backup data before changing storage", async () => {
    await expect(applyBrowserBackupAtomically({
      meta: { version: 2, createdAt: "2026-01-01T00:00:00.000Z", source: "browser" },
      entries: [],
      settings: defaultSettings,
      browserImages: {},
      examSessions: [],
      generatedExams: [],
      libraryFolders: [],
      gptSolutionDrafts: [],
      importWorkspaceDraft: null,
      reviewSessions: [{} as never],
    })).rejects.toThrow("브라우저 백업 형식이 올바르지 않습니다");
  });

  it("rejects malformed knowledge graph backups before changing the existing graph", async () => {
    localStorage.setItem("wrong-answer-knowledge-graph", JSON.stringify({ entities: [], relations: [], questionLinks: [] }));
    const before = localStorage.getItem("wrong-answer-knowledge-graph");
    await expect(applyBrowserBackupAtomically({
      meta: { version: 2, createdAt: "2026-01-01T00:00:00.000Z", source: "browser" },
      entries: [], settings: defaultSettings, browserImages: {}, examSessions: [], generatedExams: [], libraryFolders: [], gptSolutionDrafts: [], importWorkspaceDraft: null, reviewSessions: [],
      knowledgeGraph: { entities: [], relations: [], questionLinks: [{ id: "bad", entityId: "missing", entryId: "entry-1", questionNumber: "9", relation: "tests", provenance: "manual", createdAt: "2026-01-01T00:00:00.000Z" }] },
    })).rejects.toThrow("지식 그래프");
    expect(localStorage.getItem("wrong-answer-knowledge-graph")).toBe(before);
  });

  it("rejects backups from an unsupported browser backup source or version", async () => {
    const basePayload = {
      entries: [],
      settings: defaultSettings,
      browserImages: {},
    };

    await expect(applyBrowserBackupAtomically({
      ...basePayload,
      meta: { version: 1, createdAt: "2026-01-01T00:00:00.000Z", source: "tauri" as never },
    })).rejects.toThrow("브라우저 백업 형식이 올바르지 않습니다");
    await expect(applyBrowserBackupAtomically({
      ...basePayload,
      meta: { version: 3 as never, createdAt: "2026-01-01T00:00:00.000Z", source: "browser" },
    })).rejects.toThrow("브라우저 백업 형식이 올바르지 않습니다");
  });
});


describe("exam session persistence", () => {
  const sampleSession = (): ExamSession => ({
    id: "session-1",
    entryId: "entry-1",
    title: "모의고사",
    subject: "수학",
    status: "in_progress",
    questions: [],
    responses: [],
    currentQuestionIndex: 0,
    mode: "practice",
    startedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  afterEach(() => {
    vi.clearAllMocks();
    mockedIsTauri.mockReturnValue(false);
    localStorage.clear();
  });

  it("loads and saves exam sessions from localStorage in browser mode", async () => {
    const sessions = [sampleSession()];
    localStorage.setItem(EXAM_SESSIONS_STORAGE_KEY, JSON.stringify(sessions));

    await expect(loadExamSessions()).resolves.toEqual(sessions);

    const updated = [{ ...sampleSession(), currentQuestionIndex: 2 }];
    await saveExamSessions(updated);

    expect(JSON.parse(localStorage.getItem(EXAM_SESSIONS_STORAGE_KEY) ?? "[]")).toEqual(updated);
    expect(mockedInvoke).not.toHaveBeenCalled();
  });

  it("uses Tauri invoke for exam session persistence in desktop mode", async () => {
    mockedIsTauri.mockReturnValue(true);
    const sessions = [sampleSession()];
    mockedInvoke.mockResolvedValueOnce(sessions).mockResolvedValueOnce(undefined);

    await expect(loadExamSessions()).resolves.toEqual(sessions);
    await saveExamSessions(sessions);

    expect(mockedInvoke).toHaveBeenNthCalledWith(1, "load_exam_sessions");
    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "save_exam_sessions", { sessions });
  });

  it("rejects non-array Tauri persistence payloads without invoking save", async () => {
    mockedIsTauri.mockReturnValue(true);
    mockedInvoke.mockResolvedValueOnce({}).mockResolvedValueOnce({});

    await expect(loadExamSessions()).rejects.toThrow("모의고사 세션 저장 형식이 올바르지 않습니다");
    await expect(loadGeneratedExams()).rejects.toThrow("생성 모의고사 저장 형식이 올바르지 않습니다");
    await expect(saveExamSessions({} as unknown as ExamSession[])).rejects.toThrow("모의고사 세션 저장 형식이 올바르지 않습니다");
    await expect(saveGeneratedExams({} as never)).rejects.toThrow("생성 모의고사 저장 형식이 올바르지 않습니다");
    expect(mockedInvoke).toHaveBeenCalledTimes(2);
  });
});
