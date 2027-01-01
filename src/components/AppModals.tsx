import { withBuiltInPromptTemplates } from "../services/api/prompts";
import { Button } from "../shared/ui/Button";
import { archiveOriginalFile } from "../services/originalDocuments";
import { normalizeQuestionPresentationSegments } from "../utils/questionPresentation";
import { resolvePageRoles, type PageRoleReviewer } from "../features/import/vision/pageRoles";
import { auditObservationCoverage, observeVisionInBatches } from "../features/import/vision/observationBatches";
import { checkPdfEvidence } from "../features/import/vision/pdfEvidence";
import { pendingVisionNumbers } from "../features/import/vision/visionNumbers";
import { withRequestImages } from "../features/import/vision/requestImages";
import { readVisionPages } from "../features/import/vision/visionPages";
import { sourceHashes, readAssessmentCheckpoint, writeAssessmentCheckpoint } from "../features/import/vision/assessmentCheckpoint";
import { requestVisionAssessment } from "../services/api/ai";
import { runPrepackageAssessment, type SourceRole } from "../features/import/vision/assessmentFlow";
import { prepareOriginalVisionImport, createVisionJobDraft, type VisionJobDraft } from "../features/import/vision/visionJob";
import { parseVisionAnalysis } from "../features/import/vision/visionSchema";
import { bindWorkspaceVision } from "../features/import/vision/updateWorkspaceAssessment";
import { readFigureTokenReferences } from "../utils/figureTokens";
import { resolveEntryQuestionStimuli } from "../utils/questionStimuli";
import { getImportAssetPreviewUrl } from "../services/api/importAssets";
import { getImageUrl } from "../api";
import { VisualPaperImportError, type VisualPaperImportResult } from "../features/import/services/visualPaperImportResult";
import type { LearningImportAnalysis } from "./LearningImportModal";
import Dialog from "../shared/ui/Dialog";
import ProtectedExamContent from "../features/exam/components/ProtectedExamContent";
import { deleteImage, discardImportAssetSession, generateImportWithAi, stageImportAssetFiles, validateImportAssetSession, type ImportAssetStageResult } from "../api";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { SUBJECTS } from "../types";
import type {
  AiProviderStatus,
  AppSettings,
  EntryFormData,
  EntryKind,
  EntryTemplate,
  LearningBlock,
  LectureSourceType,
  PromptTemplate,
  ReviewResult,
  ReviewItem,
  Subject,
  WrongAnswerEntry,
  ReviewSession,
} from "../types";
import type { GptSolutionApplyMode } from "../utils/gptSolution";
import type { SettingsTab } from "./SettingsModal";
import { reviewSessionCompletedCount, reviewSessionFingerprint } from "../features/review/storage/reviewSessionIdentity";
import ImportDraftRecovery from "../features/import-workspace/components/ImportDraftRecovery";
import { clearImportWorkspaceDraft, loadImportWorkspaceDraft, saveImportWorkspaceDraft } from "../features/import-workspace/hooks/useImportWorkspaceAutosave";
import { commitImportWorkspace } from "../features/import-workspace/services/commitImportWorkspace";
import type { SupplementalImportMode } from "../features/supplemental-resources/model/supplementalResource";
import type { AnswerMergeResolution } from "../features/supplemental-resources/services/mergeAnswerKey";
import type { ImportAssetSessionManifest, ImportQuestionDraft, ImportWorkspace } from "../features/import-workspace/model/importWorkspace";
import { questionDraftToEntryData, normalizeChoice } from "../features/import-workspace/model/importWorkspace";
import { resolveImportProcessingStatus, toImportDraftStatus } from "../utils/importProcessingStatus";
import { parseQuestionText } from "../utils/textLayout";
import { parseLectureImportText } from "../utils/learningContent";
import { rasterizeVisualImportFile, type VisualImportProgress } from "../utils/visualImportFiles";
import { normalizeQuestionNumber } from "../utils/questionMeta";
import type { TransientWriteRegistration } from "../hooks/useAppWriteRegistrations";
import type { AppModalControllerGroup } from "../hooks/useAppModalController";
import { deferDialog } from "../shared/ui/deferDialog";

const ImportFromGptModal = deferDialog(() => import("../features/import/components/ImportFromGptModal"), "시험지 가져오기");
const EntryForm = deferDialog(() => import("../features/entries/components/EntryForm"), "자료 편집");
const ImportWorkspaceView = deferDialog(() => import("../features/import-workspace/components/ImportWorkspaceView"), "가져온 자료 검토");
const LearningImportModal = deferDialog(() => import("./LearningImportModal"), "학습 자료 가져오기");
const ReviewPanel = deferDialog(() => import("./ReviewPanel"), "복습");
const SupplementalMergeModal = deferDialog(() => import("../features/supplemental-resources/components/SupplementalMergeModal"), "보충 자료 병합");
const SupplementalResourceManagerModal = deferDialog(() => import("../features/supplemental-resources/components/SupplementalResourceManagerModal"), "보충 자료 관리");
const SupplementalLinkModal = deferDialog(() => import("../features/supplemental-resources/components/SupplementalLinkModal"), "보충 자료 연결");

type PendingSupplementalImport = {
  target: WrongAnswerEntry;
  expectedUpdatedAt: string;
  mode: SupplementalImportMode;
  data: Partial<EntryFormData>;
  assetFiles: File[];
  savedImageFilenames: string[];
  sourceFilename?: string;
  assetSession?: ImportWorkspace["assetSession"];
};

interface AppModalsProps {
  modalController?: AppModalControllerGroup;
  workspaceActions: { registerDraftFlush(registration: TransientWriteRegistration): void };
  form: { transitionRef?: import("../features/entries/components/EntryForm").EntryTransitionRef; show: boolean; editingEntry?: WrongAnswerEntry; handleSave(data: EntryFormData, removedImages: string[]): Promise<void>; close(): void; activeSection: EntryKind; prefilledTitle: string; importedInitialData?: Partial<EntryFormData> };
  settings: { value: AppSettings; saveTemplate(template: EntryTemplate): Promise<void>; aiProviderStatus: AiProviderStatus | null; setLastImportTemplate(templateId: string): Promise<void>; savePromptTemplate(template: PromptTemplate): Promise<void>; open?(tab?: SettingsTab): void };
  importFlow: { cancelPending?(): Promise<void>; show: boolean; mode: "import" | "solution"; solutionSourceEntry?: WrongAnswerEntry; fallbackSubject: Subject; close(): void; apply(data: Partial<EntryFormData>, applyMode?: GptSolutionApplyMode, assetFiles?: File[]): Promise<void> | void; applyEntries(entries: Partial<EntryFormData>[], assetFiles?: File[], assetSession?: ImportWorkspace["assetSession"], plannedIds?: string[]): Promise<string[] | void> };
  learningImport: {
    show: boolean;
    setShow(show: boolean): void;
    apply(blocks: LearningBlock[], meta: {
      title: string;
      sourceType: LectureSourceType;
      originalDocuments?: import("../models/entry").OriginalDocument[];
      sourcePageImages?: string[];
      figures?: import("../types").SheetFigureItem[];
      issues?: import("./LearningImportModal").LearningImportIssue[];
      assetSession?: ImportWorkspace["assetSession"];
    }): Promise<void>;
  };
  review: { mode: "today" | "random" | "difficult" | "important" | "selection" | null; seed: ReviewItem[]; setMode(mode: "today" | "random" | "difficult" | "important" | "selection" | null): void; handle(item: ReviewItem | WrongAnswerEntry, submission: import("../types").ReviewSubmission | ReviewResult): Promise<void>; session?: ReviewSession; saveSession?: (session: ReviewSession) => Promise<void> };
  navigation: { setActiveSection(section: EntryKind): void; setSelectedId(id: string | null): void; handleWikiLinkClick(target: string): void; existingTargets: Set<string> };
  supplemental: { target?: { entry: WrongAnswerEntry; mode: SupplementalImportMode } | null; closeImport(): void; applyMerge(payload: { entryId: string; expectedUpdatedAt: string; data: Partial<EntryFormData>; mode: SupplementalImportMode; title: string; resolutions: AnswerMergeResolution[]; assetFiles: File[]; sourceFilename?: string; assetSession?: ImportWorkspace["assetSession"] }): Promise<void>; managerEntry?: WrongAnswerEntry | null; closeManager(): void; rename(entryId: string, resourceId: string, title: string): Promise<void>; remove(entryId: string, resourceId: string): Promise<void>; linkTarget?: WrongAnswerEntry | null; linkCandidates: WrongAnswerEntry[]; closeLink(): void; link(entryId: string, source: WrongAnswerEntry): Promise<void> };
}

export default function AppModals({
  modalController,
  workspaceActions, form, settings: settingsGroup, importFlow, learningImport, review, navigation, supplemental,
}: AppModalsProps) {
  const { registerDraftFlush: registerWorkspaceDraftFlush } = workspaceActions;
  const { show: showForm, editingEntry, handleSave, close: closeForm, activeSection, prefilledTitle, importedInitialData } = form;
  const { value: settings, saveTemplate, aiProviderStatus, setLastImportTemplate, savePromptTemplate, open: onOpenSettings } = settingsGroup;
  const { show: showImportModal, mode: importMode, solutionSourceEntry, fallbackSubject: importFallbackSubject, close: closeImportModal, apply: handleImportApply, applyEntries: handleImportedEntriesApply } = importFlow;
  const { show: showLearningImportModal, setShow: setShowLearningImportModal, apply: handleLearningImportApply } = learningImport;
  const { mode: reviewMode, seed: reviewSeed, setMode: setReviewMode, handle: handleReview, session: reviewSession, saveSession: saveReviewSession } = review;
  const { setActiveSection, setSelectedId, handleWikiLinkClick, existingTargets } = navigation;
  const { target: supplementalTarget, closeImport: onCloseSupplementalImport, applyMerge: applySupplementalMerge, managerEntry: supplementalManagerEntry, closeManager: onCloseSupplementalManager, rename: renameSupplementalResource, remove: deleteSupplementalResource, linkTarget: supplementalLinkTarget, linkCandidates: supplementalLinkCandidates, closeLink: onCloseSupplementalLink, link: onLinkLearningEntry } = supplemental;
  const openSettings = onOpenSettings ?? modalController?.settings.open;
  const [workspace, setWorkspace] = useState<ImportWorkspace | null>(null);
  const [workspaceAssetFiles, setWorkspaceAssetFiles] = useState<File[]>([]);
  const [workspaceVisionFiles, setWorkspaceVisionFiles] = useState<File[]>([]);
  const [pendingSupplemental, setPendingSupplemental] = useState<PendingSupplementalImport | null>(null);
  const [supplementalCleanupError, setSupplementalCleanupError] = useState<string | null>(null);
  const [supplementalCleanupBusy, setSupplementalCleanupBusy] = useState(false);
  const reviewRunKey = reviewMode
    ? reviewSessionFingerprint(reviewMode, reviewSeed)
    : "none";
  const [activeReviewRun, setActiveReviewRun] = useState<{ runKey: string; session: ReviewSession; panelSession?: ReviewSession } | null>(null);
  const reviewRunKeyRef = useRef(reviewRunKey);
  useLayoutEffect(() => {
    if (reviewRunKeyRef.current === reviewRunKey) return;
    reviewRunKeyRef.current = reviewRunKey;
    setActiveReviewRun(null);
  }, [reviewRunKey]);
  const activeReviewSession = activeReviewRun?.runKey === reviewRunKey
    ? activeReviewRun.session
    : undefined;
  const reviewSessionForChoice = activeReviewSession ?? reviewSession;
  const reviewResumeIdentity = `${reviewMode ?? "none"}:${reviewSessionForChoice?.id ?? "none"}`;
  const [reviewResumeDecision, setReviewResumeDecision] = useState<{ identity: string; choice: "pending" | "resume" | "restart" }>({ identity: "", choice: "restart" });
  const [reviewResumeBusy, setReviewResumeBusy] = useState(false);
  const [reviewResumeError, setReviewResumeError] = useState<string | null>(null);
  const reviewResumeIdentityRef = useRef(reviewResumeIdentity);
  useLayoutEffect(() => { reviewResumeIdentityRef.current = reviewResumeIdentity; }, [reviewResumeIdentity]);
  const reviewResumeBusyRef = useRef(false);
  const reviewResumeOperationRef = useRef(0);
  useEffect(() => () => { reviewResumeOperationRef.current += 1; }, []);
  const reviewResumeChoice = activeReviewSession
    ? "resume"
    : reviewResumeDecision.identity === reviewResumeIdentity
      ? reviewResumeDecision.choice
      : reviewMode && reviewSessionForChoice
        ? "pending"
        : "restart";
  const chooseReviewResume = async (choice: "resume" | "restart") => {
    if (reviewResumeBusyRef.current) return;
    setReviewResumeError(null);
    if (choice === "resume") {
      if (reviewMode && reviewSessionForChoice) {
        setActiveReviewRun({ runKey: reviewRunKey, session: reviewSessionForChoice, panelSession: reviewSessionForChoice });
      }
      setReviewResumeDecision({ identity: reviewResumeIdentity, choice });
      return;
    }
    if (!reviewSessionForChoice || !saveReviewSession) {
      setReviewResumeDecision({ identity: reviewResumeIdentity, choice });
      return;
    }
    const operationId = ++reviewResumeOperationRef.current;
    const operationIdentity = reviewResumeIdentity;
    reviewResumeBusyRef.current = true;
    setReviewResumeBusy(true);
    try {
      const now = new Date().toISOString();
      await saveReviewSession({ ...reviewSessionForChoice, abandonedAt: now, updatedAt: now });
      if (reviewResumeOperationRef.current === operationId && reviewResumeIdentityRef.current === operationIdentity) {
        setReviewResumeDecision({ identity: operationIdentity, choice });
      }
    } catch (cause) {
      if (reviewResumeOperationRef.current === operationId && reviewResumeIdentityRef.current === operationIdentity) {
        setReviewResumeError(cause instanceof Error ? cause.message : "기존 복습 세션을 정리하지 못했습니다.");
      }
    } finally {
      if (reviewResumeOperationRef.current === operationId) {
        reviewResumeBusyRef.current = false;
        setReviewResumeBusy(false);
      }
    }
  };
  const saveActiveReviewSession = async (session: ReviewSession) => {
    setActiveReviewRun((current) => ({
      runKey: reviewRunKey,
      session,
      panelSession: current?.runKey === reviewRunKey ? current.panelSession : undefined,
    }));
    await saveReviewSession?.(session);
  };
  const buildWorkspace = (items: Partial<EntryFormData>[], assetFiles: File[] = [], staged?: ImportAssetStageResult, existingSession?: ImportAssetSessionManifest): ImportWorkspace => {
    const now = new Date().toISOString();
    const groups = items.map((item, groupIndex) => {
      const groupId = `import-group-${uuidv4()}`;
      const structuredQuestions = item.structuredQuestions ?? [];
      const blocks = structuredQuestions.length ? [] : parseQuestionText(item.question ?? "").filter((block) => block.kind === "question");
      const questionImageAssets = item.questionImages ?? [];
      const sourcePageAssets = item.sourcePageImages ?? [];
      const knownEntryKeys = new Set(["entryKind", "subject", "title", "question", "questionImages", "sourcePageImages", "originalDocuments", "questionSourceCrops", "questionSolutionHotspots", "problemSource", "importAudit", "questionMeta", "sheetGroup", "tags", "difficulty", "difficultyScore", "concepts", "checklist", "learningBlocks", "answerKey", "figures", "structuredQuestions", "questionContentSegments", "explanationParts", "memo", "annotations", "myAnswer", "correctAnswer", "difficult", "mastered"]);
      const findQuestionNumber = (value: string | number | undefined) => normalizeQuestionNumber(String(value ?? ""));
      const questions: ImportQuestionDraft[] = blocks.length
        ? blocks.map((block, index) => {
          const number = findQuestionNumber(block.numberLabel) || String(block.displayNumber);
          const figures = (item.figures ?? []).filter((figure) => findQuestionNumber(figure.questionNumber) === number);
          const answer = item.answerKey?.find((candidate) => findQuestionNumber(candidate.questionNumber) === number);
          const meta = (item.questionMeta ?? []).find((candidate) => findQuestionNumber(candidate.questionNumber) === number);
          const localNeedsReview = Boolean(meta?.needsReview || answer?.needsReview || answer?.processingStatus === "needs_review" || answer?.processingStatus === "rejected" || figures.some((figure) => figure.needsReview || figure.processingStatus === "needs_review" || figure.processingStatus === "rejected"));
          const status = resolveImportProcessingStatus({ localNeedsReview });
          const contentSegments = item.questionContentSegments?.[number];
          return { id: uuidv4(), groupId, order: index, displayQuestionNumber: String(block.displayNumber), sourceQuestionNumber: block.numberLabel, conditions: [], equations: [], contentSegments: contentSegments?.length ? structuredClone(contentSegments) : block.bodySegments.map((segment, segmentIndex) => ({ id: `segment-${segmentIndex + 1}`, type: segment.kind === "condition" ? "condition" : "text", text: segment.text, ...(segment.kind === "condition" ? { label: segment.label } : {}) } as never)), choices: block.choices.map((choice, choiceIndex) => normalizeChoice(`${choice.marker} ${choice.text}`, choiceIndex)), figures, questionImageAssets, sourcePageAssets, figureIds: figures.map((figure) => figure.id), answer: answer ? { ...answer, id: uuidv4(), confirmed: false } : undefined, explanationParts: [], sourceReferences: [], status: toImportDraftStatus(status), warnings: localNeedsReview ? ["문항 또는 연결 자산의 로컬 검증 결과를 확인해야 합니다."] : [], needsReview: localNeedsReview };
        })
        : structuredQuestions.length
          ? structuredQuestions.map((structured, index) => {
            const number = findQuestionNumber(structured.questionNumber) || String(index + 1);
            const figures = structured.figureIds.length
              ? (item.figures ?? []).filter((figure) => structured.figureIds.includes(figure.id))
              : (item.figures ?? []).filter((figure) => findQuestionNumber(figure.questionNumber) === number);
            const answer = item.answerKey?.find((candidate) => findQuestionNumber(candidate.questionNumber) === number);
            const meta = (item.questionMeta ?? []).find((candidate) => findQuestionNumber(candidate.questionNumber) === number);
            const figuresNeedReview = figures.some((figure) => figure.needsReview || figure.processingStatus === "needs_review" || figure.processingStatus === "rejected");
            const resolvedStatus = resolveImportProcessingStatus({
              externalStatus: structured.processingStatus,
              legacyNeedsReview: structured.needsReview,
              localNeedsReview: Boolean(structured.needsReview || structured.warning || meta?.needsReview || answer?.needsReview || answer?.processingStatus === "needs_review" || answer?.processingStatus === "rejected" || figuresNeedReview),
            });
            // A rejected external structure is either excluded or converted to
            // a text-only review fallback before it reaches this workspace.
            const importStatus = toImportDraftStatus(resolvedStatus);
            return { id: uuidv4(), groupId, order: index, displayQuestionNumber: number, sourceQuestionNumber: structured.questionNumber, section: structured.section, questionType: structured.questionType, conditions: [...structured.conditions], equations: [...structured.equations], points: structured.points, contentSegments: normalizeQuestionPresentationSegments(structured), choices: structured.choices.map((choice, choiceIndex) => normalizeChoice(choice, choiceIndex)), figures, questionImageAssets, sourcePageAssets, answer: answer ? { ...answer, id: uuidv4(), confirmed: false } : undefined, explanationParts: [], sourceReferences: [], status: importStatus, warnings: structured.warning ? [structured.warning] : [], needsReview: structured.needsReview, warning: structured.warning, source: structured.source ? { ...structured.source } : undefined, figureIds: [...structured.figureIds] };
          })
          : [{ id: uuidv4(), groupId, order: 0, displayQuestionNumber: "1", sourceQuestionNumber: "1", conditions: [], equations: [], contentSegments: [{ id: "segment-1", type: "text", text: item.question ?? "" }], choices: [], figures: item.figures ?? [], questionImageAssets, sourcePageAssets, figureIds: (item.figures ?? []).map((figure) => figure.id), answer: item.answerKey?.[0] ? { ...item.answerKey[0], id: uuidv4() } : undefined, explanationParts: [], sourceReferences: [], status: item.question?.trim() ? "needs_review" : "invalid", warnings: item.question?.trim() ? [] : ["문항 본문이 비어 있습니다."] }];
      const stimuli = resolveEntryQuestionStimuli({ question: item.question ?? "" });
      const preservedQuestions = questions.map(question => {
        const passage = stimuli.get(findQuestionNumber(question.sourceQuestionNumber ?? question.displayQuestionNumber))?.text;
        const sharedIds = new Set(readFigureTokenReferences([passage]).map(reference => reference.id));
        const figures = [...new Map([...question.figures, ...(item.figures ?? []).filter(figure => sharedIds.has(figure.id))].map(figure => [figure.id, figure])).values()];
        return { ...question, figures, passage, originalStructuredQuestion: questionDraftToEntryData({ id: groupId, title: "", questions: [question], answerItems: [], sourceFileIds: [], userConfirmed: false }).structuredQuestions![0] };
      });
      return { compatibilityText: item.question, originalQuestions: preservedQuestions.map(question => ({ id: question.id, question: question.originalStructuredQuestion })), id: groupId, title: item.title ?? `가져온 회차 ${groupIndex + 1}`, subject: SUBJECTS.includes(item.subject as Subject) ? item.subject as Subject : undefined, confidence: .7, entryMetadata: { originalDocuments: item.originalDocuments, memo: item.memo, annotations: item.annotations, myAnswer: item.myAnswer, correctAnswer: item.correctAnswer, difficult: item.difficult, mastered: item.mastered, problemSource: item.problemSource, importAudit: item.importAudit, questionMeta: item.questionMeta, sheetGroup: item.sheetGroup, tags: item.tags, difficulty: item.difficulty, difficultyScore: item.difficultyScore, concepts: item.concepts, checklist: item.checklist, learningBlocks: item.learningBlocks, questionSourceCrops: item.questionSourceCrops, questionSolutionHotspots: item.questionSolutionHotspots, unknownFields: Object.fromEntries(Object.entries(item).filter(([key]) => !knownEntryKeys.has(key))) }, explanationParts: item.explanationParts ?? [], questions: preservedQuestions, answerItems: [], sourceFileIds: [], userConfirmed: false };
    });
    return { id: `workspace-${uuidv4()}`, createdAt: now, updatedAt: now, status: "review_required", sourceFiles: [], assets: [], assetSession: existingSession ?? (assetFiles.length ? { id: staged?.sessionId ?? `memory-${uuidv4()}`, mode: staged ? "tauri-staged" : "memory-only", manifestVersion: staged ? 1 : undefined, createdAt: staged ? now : undefined, sourceToStaged: staged?.sourceToStaged, assets: staged?.assets ?? assetFiles.map((file) => ({ sourceName: file.name, size: file.size, lastModified: file.lastModified })) } : undefined), groups, unassignedBlocks: [], excludedBlocks: [], warnings: [], revision: 0 };
  };
  const workspaceFileUrls = useRef(new Map<File, string>());
  useEffect(() => {
    for (const [file, url] of workspaceFileUrls.current) {
      if (!workspaceAssetFiles.includes(file)) { URL.revokeObjectURL(url); workspaceFileUrls.current.delete(file); }
    }
  }, [workspaceAssetFiles]);
  useEffect(() => {
    const urls = workspaceFileUrls.current;
    return () => { urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); };
  }, []);
  const resolveWorkspacePageUrl = useCallback(async (filename: string, session?: ImportAssetSessionManifest) => {
    const file = workspaceAssetFiles.find(item => item.name === filename || item.name === filename.split(/[\\/]/).pop());
    if (file) {
      const cached = workspaceFileUrls.current.get(file);
      if (cached) return cached;
      const url = URL.createObjectURL(file);
      workspaceFileUrls.current.set(file, url);
      return url;
    }
    if (session?.mode === "tauri-staged") return getImportAssetPreviewUrl(session, filename);
    return getImageUrl(filename);
  }, [workspaceAssetFiles]);
  const handleWorkspaceEntries = async (items: Partial<EntryFormData>[], assetFiles?: File[], assetSession?: ImportAssetSessionManifest, visionJob?: VisionJobDraft, originalFiles?: File[]) => {
    const problemSheets = items.filter((item) => item.entryKind === "problem_sheet");
    if (problemSheets.length > 0 && problemSheets.length === items.length) {
      const staged = assetSession ? undefined : await stageImportAssetFiles(assetFiles ?? []);
      setWorkspace(bindWorkspaceVision({ ...buildWorkspace(problemSheets, assetFiles ?? [], staged ?? undefined, assetSession), ...(visionJob ? { visionJob } : {}) }));
      setWorkspaceAssetFiles(assetFiles ?? []);
      setWorkspaceVisionFiles(originalFiles ?? []);
      return;
    }
    await handleImportedEntriesApply(items, assetFiles, assetSession);
  };
  const directCommitRef = useRef<ImportWorkspace | null>(null);
  const [directCommitLocked, setDirectCommitLocked] = useState(false);
  const [recoveryRevision, setRecoveryRevision] = useState(0);
  const directTaskRef = useRef<Promise<void> | null>(null);
  const directMaintenanceRef = useRef(false);
  useEffect(() => {
    if (!showImportModal || importMode !== "import") return;
    let active = true;
    void loadImportWorkspaceDraft().then(draft => {
      if (!active || directTaskRef.current) return;
      if (draft?.commitAttempt) { directCommitRef.current = draft; setDirectCommitLocked(true); }
      else { directCommitRef.current = null; setDirectCommitLocked(false); }
    }).catch(() => { if (active) setDirectCommitLocked(true); });
    return () => { active = false; };
  }, [showImportModal, importMode, workspace, recoveryRevision]);
  useEffect(() => {
    if (workspace) return;
    registerWorkspaceDraftFlush({ flush: async () => { await directTaskRef.current; }, setMaintenanceBlocked: blocked => { directMaintenanceRef.current = blocked; } });
    return () => registerWorkspaceDraftFlush(null);
  }, [workspace, registerWorkspaceDraftFlush]);
  const handleDirectEntries = async (items: Partial<EntryFormData>[], assetFiles?: File[], assetSession?: ImportAssetSessionManifest) => {
    if (directMaintenanceRef.current) throw new Error("백업·복원이 끝난 뒤 저장해 주세요.");
    if (directTaskRef.current) throw new Error("가져오기를 저장하는 중입니다.");
    const operation = (async () => {
      const existing = await loadImportWorkspaceDraft();
      if (existing && existing.id !== directCommitRef.current?.id) throw new Error("보존된 가져오기 초안을 작업실에서 먼저 확인해 주세요.");
      let snapshot = existing ?? directCommitRef.current;
      if (!snapshot) {
        snapshot = buildWorkspace(items, assetFiles ?? [], undefined, assetSession);
        snapshot = { ...snapshot, commitAttempt: { attemptId: crypto.randomUUID(), createdAt: new Date().toISOString(), entryIds: items.map(() => crypto.randomUUID()), groupIds: snapshot.groups.map(group => group.id), state: "pending" } };
        await saveImportWorkspaceDraft(snapshot);
        directCommitRef.current = snapshot;
        setDirectCommitLocked(true);
      }
      const attempt = snapshot.commitAttempt!;
      if (!attempt.preparedEntries && snapshot.assetSession?.mode === "memory-only" && snapshot.assetSession.assets.length && !assetFiles?.length) throw new Error("임시 원본 파일을 복구할 수 없습니다. 원본 파일과 항목 목록을 확인해 주세요.");
      const ids = await handleImportedEntriesApply(attempt.preparedEntries ?? items, assetFiles, assetSession ?? snapshot.assetSession, attempt.entryIds);
      if (JSON.stringify(ids) !== JSON.stringify(attempt.entryIds)) throw new Error("실제 저장된 항목 ID를 모두 확인하지 못했습니다.");
      snapshot = await loadImportWorkspaceDraft() ?? snapshot;
      await saveImportWorkspaceDraft({ ...snapshot, commitAttempt: { ...snapshot.commitAttempt!, state: "completed" } });
      await clearImportWorkspaceDraft();
      directCommitRef.current = null;
      setDirectCommitLocked(false);
    })();
    directTaskRef.current = operation;
    try { await operation; } finally { directTaskRef.current = null; }
  };
  const validateWorkspaceAssets = async (candidate: ImportWorkspace) => {
    const assetSession = candidate.assetSession;
    if (!assetSession) return { valid: true, message: undefined };
    if (assetSession.mode === "tauri-staged") {
      const result = await validateImportAssetSession(assetSession);
      if (result.valid) return { valid: true, message: undefined };
      const details = [...result.missingFiles.map((name) => `누락: ${name}`), ...result.mismatchedFiles.map((name) => `변경됨: ${name}`)].join(", ");
      return { valid: false, message: `복구 초안의 staged 이미지 자산을 검증하지 못했습니다. ${details || "session이 없습니다."}` };
    }
    const valid = assetSession.assets.every((asset) => workspaceAssetFiles.some((file) => file.name === asset.sourceName && file.size === asset.size && file.lastModified === asset.lastModified));
    return { valid, message: valid ? undefined : "브라우저 초안의 이미지 자산은 현재 업로드와 일치하지 않습니다." };
  };
  const discardWorkspaceAssets = async (candidate: ImportWorkspace) => {
    if (candidate.assetSession?.mode === "tauri-staged") await discardImportAssetSession(candidate.assetSession.id);
  };
  const discardPendingSupplemental = async (pending: PendingSupplementalImport) => {
    setSupplementalCleanupBusy(true);
    setSupplementalCleanupError(null);
    let remainingSession = pending.assetSession;
    const remainingImages = [...pending.savedImageFilenames];
    try {
      if (pending.assetSession?.mode === "tauri-staged") {
        await discardImportAssetSession(pending.assetSession.id);
        remainingSession = undefined;
      }
      for (const filename of pending.savedImageFilenames) {
        await deleteImage(filename);
        remainingImages.splice(remainingImages.indexOf(filename), 1);
      }
      setPendingSupplemental(null);
    } catch (cleanupError) {
      // Retain only work that still needs cleanup. A failed staged-session discard
      // keeps its ID, so the user can retry without losing the recoverable assets.
      setPendingSupplemental((current) => current === pending
        ? { ...current, assetSession: remainingSession, savedImageFilenames: remainingImages }
        : current);
      setSupplementalCleanupError(
        cleanupError instanceof Error
          ? `임시 이미지 자산을 정리하지 못했습니다. ${cleanupError.message}`
          : "임시 이미지 자산을 정리하지 못했습니다. 다시 시도하거나 병합을 저장해 주세요.",
      );
    } finally {
      setSupplementalCleanupBusy(false);
    }
  };

  const analyzeLearningVisualFile = async (file: File, signal: AbortSignal): Promise<LearningImportAnalysis> => {
    const throwIfAborted = () => {
      if (signal.aborted) throw new DOMException("분석을 취소했습니다.", "AbortError");
    };
    throwIfAborted();
    const visualFiles = await rasterizeVisualImportFile(file, { signal });
    throwIfAborted();
    if (!visualFiles.every((candidate) => candidate.type.startsWith("image/"))) {
      throw new Error("이미지 또는 PDF 파일만 분석할 수 있습니다.");
    }

    const staged = await stageImportAssetFiles(visualFiles);
    if (!staged) throw new Error("이미지/PDF 분석은 데스크톱 저장소 연결에서만 사용할 수 있습니다.");
    const sourcePageImages = Object.values(staged.sourceToStaged);
    const assetSession = { id: staged.sessionId, mode: "tauri-staged" as const, manifestVersion: 1 as const, createdAt: new Date().toISOString(), sourceToStaged: staged.sourceToStaged, assets: staged.assets };
    try {
      throwIfAborted();
      const prompt = [
        "이미지에서 학습 자료를 추출해 JSON으로 반환하세요.",
        "learningBlocks 배열만 만들고, 확실하지 않은 제목/내용은 reviewStatus를 needs_review로 표시하세요.",
        "원본 이미지의 내용은 추측하지 말고, 사용자 검증 또는 verified 상태를 생성하지 마세요.",
      ].join("\n");
      const response = await generateImportWithAi(prompt, "이미지/PDF 기반 특강 자료를 분석하세요.", sourcePageImages, signal, staged.sessionId);
      throwIfAborted();
      const parsed = parseLectureImportText(response, file.name);
      const genericTitle = /^(instruction|in'?sight|insight|concept|summary)$/i.test(parsed.title.trim());
      const blocks = parsed.blocks.map((block) => ({
        ...block,
        reviewStatus: genericTitle || block.reviewStatus === "reviewed" ? "needs_review" : block.reviewStatus ?? "draft",
      }));
      return {
        title: parsed.title,
        originalDocuments: [await archiveOriginalFile(file, staged.sessionId, sourcePageImages, signal)],
        blocks,
        sourcePageImages,
        figures: [],
        assetSession,
        counts: {
          questions: 0,
          images: sourcePageImages.length,
          extracted: blocks.length,
          machineChecked: 0,
          needsReview: blocks.filter((block) => block.reviewStatus === "needs_review").length + (genericTitle ? 1 : 0),
          blocked: 0,
        },
        issues: genericTitle
          ? [{ severity: "review_required", path: "title", message: "일반적인 자동 제목입니다. 원문에 맞는 제목인지 확인하세요." }]
          : [],
      };
    } catch (error) {
      await discardImportAssetSession(staged.sessionId).catch(() => undefined);
      throw error;
    }
  };

  const analyzeProblemVisualFile = async (
    file: File | File[],
    signal: AbortSignal,
    onProgress: (progress: VisualImportProgress | { phase: "stage" | "analyze"; current: number; total?: number; indeterminate?: boolean; stageLabel?: string }) => void,
    roles?: SourceRole[],
    assessmentEnabled = true,
    reviewPages?: PageRoleReviewer,
  ): Promise<VisualPaperImportResult> => {
    const throwIfAborted = () => { if (signal.aborted) throw new DOMException("시험지 분석을 취소했습니다.", "AbortError"); };
    throwIfAborted();
    const originals = Array.isArray(file) ? file : [file];
    const { sourcePages, textEvidence, pageFiles } = await readVisionPages(originals, signal, onProgress);
    throwIfAborted();
    onProgress({ phase: "stage", current: 0, indeterminate: true });
    const staged = await stageImportAssetFiles(pageFiles);
    if (!staged) throw new Error("PDF/이미지 시험지 분석은 데스크톱 저장소 연결에서만 사용할 수 있습니다.");
    const assetSession: ImportAssetSessionManifest = {
      id: staged.sessionId,
      mode: "tauri-staged",
      manifestVersion: 1,
      createdAt: new Date().toISOString(),
      sourceToStaged: staged.sourceToStaged,
      assets: staged.assets,
    };

    let retainedAnalysis: string | undefined;
    try {
      throwIfAborted();
      onProgress({ phase: "analyze", current: 0, indeterminate: true });
      const { default: observationPrompt } = await import("../features/import/vision/vision-prompt-v8.txt?raw");
      throwIfAborted();
      const observationSources = sourcePages.map(source => ({ sourceKey: source.sourceKey, pageCount: source.pages.length }));
      const prompt = `${observationPrompt}\n앱이 발급한 sources: ${JSON.stringify(observationSources)}. 첨부 순서와 물리 페이지는 이 요청에 지정된 대응을 따르세요. 여러 페이지 문항은 sourceRefs 배열에 source와 같은 구조로 명시합니다.`;
      let visionAnalysisText: string;
      let assessmentEvidence: import("../features/import/vision/assessmentFlow").AssessmentRunEvidence | undefined;
      const roleBySource = new Map(sourcePages.map((source,index) => [source.sourceKey, roles?.[index] ?? "problem"]));
      const mixedSources = sourcePages.filter(source => roleBySource.get(source.sourceKey) === "mixed");
      if (mixedSources.length && !reviewPages) throw new Error("혼합 자료의 페이지 역할을 먼저 확인하세요.");
      const selections = mixedSources.length ? await reviewPages!(mixedSources, signal) : [];
      throwIfAborted();
      const pageRoles = resolvePageRoles(sourcePages, sourcePages.map(source => roleBySource.get(source.sourceKey)!), selections);
      const pageRole = (ref: {sourceKey:string;page:number}) => pageRoles.find(row => row.sourceKey === ref.sourceKey && row.page === ref.page)?.role;
      const referencedPages = (refs: Array<{ sourceKey: string; page: number }>) => [...new Set(refs.map(ref => {
        const file = sourcePages.find(source => source.sourceKey === ref.sourceKey)?.pages[ref.page - 1];
        if (!file) throw new Error("분석 페이지 연결을 확인하지 못했습니다.");
        return file;
      }))];
      const problemRefs = pageRoles.filter(row => row.role === "problem" || row.role === "mixed").map(({sourceKey,page}) => ({sourceKey,page}));
      if (!problemRefs.length) throw new Error("문제 자료를 한 개 이상 선택하세요.");
      const observationOptions = {
        sources: observationSources, refs: problemRefs, signal,
        checkEvidence: (part: ReturnType<typeof parseVisionAnalysis>, refs: typeof problemRefs) => checkPdfEvidence(part, refs, textEvidence),
        request: (refs: typeof problemRefs, batchPrompt: string) => withRequestImages(referencedPages(refs), staged, signal, async (images, sessionId) => {
          const instructions = prompt + "\n" + batchPrompt;
          const input = "문항을 관측하세요. 인쇄 원문만 전사하고 풀이와 정답은 제외하세요. 페이지 순서대로 모든 문항과 이어진 부분을 확인하세요.";
          const raw = assessmentEnabled
            ? (await requestVisionAssessment(instructions, input, images, sessionId, signal)).text
            : await generateImportWithAi(instructions, input, images, signal, sessionId);
          // Keep the first response editable even if parsing fails before the first checkpoint.
          retainedAnalysis ??= raw;
          return raw;
        }),
      };
      const showReadingProgress = (count: number) => onProgress({ phase: "analyze", current: Math.min(count * 3, problemRefs.length), total: problemRefs.length, stageLabel: "원본 읽는 중" });
      if (assessmentEnabled) {
      const hashes = [...await sourceHashes(originals), JSON.stringify(pageRoles)];
      const checkpoint = readAssessmentCheckpoint(hashes, originals.length);
      const initialEvidence = {
        independent: pageRoles.every(row => row.role !== "mixed") && (checkpoint?.evidence.independent ?? true),
        stages: [],
      };
      const observed = checkpoint && checkpoint.observationComplete !== false ? checkpoint.analysis : await observeVisionInBatches({
        ...observationOptions, previous: checkpoint?.observationParts,
        checkpoint: async (parts,partial,completed) => { retainedAnalysis = JSON.stringify(partial); writeAssessmentCheckpoint({ version: 1, sourceHashes: hashes, analysis: partial, evidence: initialEvidence, cache: {}, observationParts: parts, observationComplete: completed }); showReadingProgress(parts.length); },
      });
      if (checkpoint && checkpoint.observationComplete !== false) {
        auditObservationCoverage(observed, problemRefs);
        checkPdfEvidence(observed, problemRefs, textEvidence);
      }
      writeAssessmentCheckpoint({ version: 1, sourceHashes: hashes, analysis: observed, evidence: initialEvidence, cache: checkpoint?.cache ?? {}, observationComplete: true });
      if (pendingVisionNumbers(observed).length) {
        retainedAnalysis = JSON.stringify(observed);
        throw new Error("번호 미확인·중복 문항이 있어 풀이 전에 멈췄습니다. 아래 원본 연결에서 번호를 수정한 뒤 미리보기를 여세요.");
      }
      const answerRefs = pageRoles.filter(row => row.role === "answer" || row.role === "mixed").map(({sourceKey,page}) => ({sourceKey,page}));
      const stageLabels = { vision_observed: "원본 읽기 완료", solution_attempted: "GPT 풀이 중", scores_assessed: "난이도·중요도 평가 중", answer_compared: "정답지 대조 중", prepackage_validated: "파일 생성 가능" };
      const assessed = await runPrepackageAssessment(observed, (stagePrompt,input,refs,stage) => {
        if (stage !== "answer_compared" && refs.some(ref => pageRole(ref) !== "problem" && pageRole(ref) !== "mixed")) throw new Error("풀이에 답안 페이지를 전달할 수 없습니다. 문항 출처를 검토하세요.");
        return withRequestImages(referencedPages(refs), staged, signal,
          (images, sessionId) => requestVisionAssessment(stagePrompt,input,images,sessionId,signal));
      }, {
        cache: checkpoint?.cache,
        checkpoint: async (analysis,evidence,cache) => { writeAssessmentCheckpoint({ version: 1, sourceHashes: hashes, analysis, evidence, cache, observationComplete: true }); },
        answerRefs, independent: initialEvidence.independent, signal,
        progress: (stage,current,total) => onProgress({ phase: "analyze", current: current ?? 0, total, stageLabel: `${stageLabels[stage]}${total ? ` · ${current}/${total}문항` : ""}` }),
      });
      visionAnalysisText = JSON.stringify(assessed.analysis);
      assessmentEvidence = assessed.evidence;
      } else {
        const observed = await observeVisionInBatches({
          ...observationOptions,
          checkpoint: async (parts, partial) => {
            retainedAnalysis = JSON.stringify(partial);
            showReadingProgress(parts.length);
          },
        });
        visionAnalysisText = JSON.stringify(observed);
      }
      retainedAnalysis = visionAnalysisText;
      const analysis = parseVisionAnalysis(visionAnalysisText);
      const originalImport = await prepareOriginalVisionImport(analysis, pageFiles, sourcePages, signal, originals);
      const responseText = JSON.stringify(originalImport.document);
      const visionJob = { ...await createVisionJobDraft(visionAnalysisText, originals), assessmentEvidence };
      throwIfAborted();
      onProgress({ phase: "analyze", current: 1, total: 1 });
      const prepared = await stageImportAssetFiles(originalImport.files.slice(pageFiles.length), staged.sessionId);
      throwIfAborted();
      const sourceToStaged = { ...staged.sourceToStaged, ...prepared?.sourceToStaged };
      return { responseText, visionAnalysisText, visionJob, originalFiles: originals, sourcePageImages: pageFiles.map(page => sourceToStaged[page.name]), assetSession: { ...assetSession, sourceToStaged, assets: [...staged.assets, ...(prepared?.assets ?? [])] } };
    } catch (error) {
      try {
        await discardImportAssetSession(staged.sessionId);
      } catch (cleanupError) {
        const detail = cleanupError instanceof Error ? cleanupError.message : "다시 시도해 주세요.";
        throw new VisualPaperImportError(`분석 실패 후 임시 원본 정리도 실패했습니다. ${detail}`, assetSession, retainedAnalysis, originals);
      }
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      if (retainedAnalysis) throw new VisualPaperImportError(error instanceof Error ? error.message : "관측 결과를 검토하세요.", undefined, retainedAnalysis, originals);
      throw error;
    }
  };

  return (
    <>
      {workspace && <ImportWorkspaceView key={workspace.id} visionOriginalFiles={workspaceVisionFiles} resolvePageUrl={resolveWorkspacePageUrl} initialWorkspace={workspace} registerDraftFlush={registerWorkspaceDraftFlush} validateRecoveryAssets={validateWorkspaceAssets} discardWorkspaceAssets={discardWorkspaceAssets} onSave={(items, assetSession, plannedIds) => handleImportedEntriesApply(items, assetSession?.mode === "tauri-staged" ? [] : workspaceAssetFiles, assetSession?.mode === "tauri-staged" ? assetSession : undefined, plannedIds)} onClose={() => { setWorkspace(null); setWorkspaceAssetFiles([]); setWorkspaceVisionFiles([]); }} />}
      {showForm && (
        <ProtectedExamContent sourceId={editingEntry?.id} onClose={closeForm}>
        <EntryForm
          transitionRef={form.transitionRef}
          entry={editingEntry}
          onSave={handleSave}
          onClose={closeForm}
          defaultEntryKind={activeSection}
          prefilledTitle={prefilledTitle}
          initialData={importedInitialData}
          templates={settings.templates}
          memoTemplates={settings.memoTemplates}
          onSaveTemplate={saveTemplate}
        />
        </ProtectedExamContent>
      )}
      {showImportModal && (
        <ImportFromGptModal
          fallbackSubject={
            importMode === "solution" &&
            solutionSourceEntry &&
            SUBJECTS.includes(solutionSourceEntry.subject as Subject)
              ? (solutionSourceEntry.subject as Subject)
              : importFallbackSubject
          }
          promptTemplates={withBuiltInPromptTemplates(settings.promptTemplates)}
          aiProvider={settings.aiProvider}
          aiProviderStatus={aiProviderStatus}
          onGenerateWithAi={(prompt, inputText, imageFilenames) =>
            generateImportWithAi(prompt, inputText, imageFilenames)
          }
          onAnalyzeVisualFile={analyzeProblemVisualFile}
          onAnalyzeVisualFiles={analyzeProblemVisualFile}
          onDiscardAssetSession={(session) => session.mode === "tauri-staged" ? discardImportAssetSession(session.id) : undefined}
          selectedPromptTemplateId={
            settings.importPreferences.lastPromptTemplateId
          }
          onPromptTemplateSelect={(templateId) => setLastImportTemplate(templateId)}
          onSavePromptTemplate={savePromptTemplate}
          sourceEntry={solutionSourceEntry}
          mode={importMode}
          onClose={closeImportModal}
          onApply={handleImportApply}
          onApplyEntries={handleDirectEntries}
          recoveryNotice={importMode === "import" ? <ImportDraftRecovery key={recoveryRevision} onCancel={async () => {
            if (directTaskRef.current || directMaintenanceRef.current) throw new Error("진행 중 저장·백업·복원이 끝난 뒤 다시 시도하세요.");
            if (!importFlow.cancelPending) throw new Error("이 버전에서는 저장 전 취소를 지원하지 않습니다. 작업실에서 확인하세요.");
            await importFlow.cancelPending();
            directCommitRef.current = null;
            setDirectCommitLocked(false);
            setRecoveryRevision(value => value + 1);
          }} onVerify={async () => {
            const draft = await loadImportWorkspaceDraft();
            if (!draft?.commitAttempt) { setDirectCommitLocked(false); setRecoveryRevision(value => value + 1); return; }
            directCommitRef.current = draft;
            await handleDirectEntries(draft.commitAttempt.preparedEntries ?? commitImportWorkspace(draft).entries, undefined, draft.assetSession);
            closeImportModal();
          }} onResume={async draft => {
            if (directTaskRef.current || directMaintenanceRef.current) throw new Error("진행 중 저장·백업·복원이 끝난 뒤 다시 시도하세요.");
            if (!draft.commitAttempt) { const result = await validateWorkspaceAssets(draft); if (!result.valid) throw new Error(result.message); }
            setWorkspace(draft); closeImportModal();
          }} /> : undefined}
          commitLocked={directCommitLocked}
          onRecoverCommit={async () => { const draft = await loadImportWorkspaceDraft(); if (!draft?.commitAttempt) throw new Error("확정 기록을 읽지 못했습니다. 항목 목록과 초안을 확인해 주세요."); directCommitRef.current = draft; await handleDirectEntries(draft.commitAttempt?.preparedEntries ?? commitImportWorkspace(draft).entries, undefined, draft.assetSession); }}
          onOpenWorkspace={handleWorkspaceEntries}
          onOpenSettings={openSettings}
          gptMcpPreferences={settings.gptMcpPreferences}
        />
      )}
      {supplementalTarget && !pendingSupplemental && (
        <ImportFromGptModal
          fallbackSubject={SUBJECTS.includes(supplementalTarget.entry.subject as Subject) ? supplementalTarget.entry.subject as Subject : "기타"}
          sourceEntry={supplementalTarget.entry}
          mode="supplemental"
          supplementalMode={supplementalTarget.mode}
          onClose={onCloseSupplementalImport}
          onApply={async (data, _applyMode, assetFiles = [], savedImageFilenames = [], sourceFilename) => {
            const staged = assetFiles.length ? await stageImportAssetFiles(assetFiles) : null;
            const assetSession = staged ? {
              id: staged.sessionId,
              mode: "tauri-staged" as const,
              manifestVersion: 1 as const,
              createdAt: new Date().toISOString(),
              sourceToStaged: staged.sourceToStaged,
              assets: staged.assets,
            } : undefined;
            setSupplementalCleanupError(null);
            setPendingSupplemental({ target: supplementalTarget.entry, expectedUpdatedAt: supplementalTarget.entry.updatedAt, mode: supplementalTarget.mode, data, assetFiles: staged ? [] : assetFiles, savedImageFilenames, sourceFilename, assetSession });
            onCloseSupplementalImport();
          }}
          onOpenSettings={openSettings}
        />
      )}
      {pendingSupplemental && (
        <SupplementalMergeModal
          target={pendingSupplemental.target}
          imported={pendingSupplemental.data}
          mode={pendingSupplemental.mode}
          assetFiles={pendingSupplemental.assetFiles}
          assetSession={pendingSupplemental.assetSession}
          cleanupError={supplementalCleanupError}
          cleanupBusy={supplementalCleanupBusy}
          onClose={() => void discardPendingSupplemental(pendingSupplemental)}
          onRetryCleanup={supplementalCleanupError ? () => void discardPendingSupplemental(pendingSupplemental) : undefined}
          onSave={async ({ data, mode, title, resolutions, assetFiles, assetSession }) => {
            await applySupplementalMerge({ entryId: pendingSupplemental.target.id, expectedUpdatedAt: pendingSupplemental.expectedUpdatedAt, data, mode, title, resolutions, assetFiles, sourceFilename: pendingSupplemental.sourceFilename, assetSession: pendingSupplemental.assetSession ?? assetSession });
            setSupplementalCleanupError(null);
            setPendingSupplemental(null);
          }}
        />
      )}
      {supplementalManagerEntry && (
        <SupplementalResourceManagerModal
          entry={supplementalManagerEntry}
          onClose={onCloseSupplementalManager}
          onRename={(resourceId, title) => renameSupplementalResource(supplementalManagerEntry.id, resourceId, title)}
          onDelete={(resourceId) => deleteSupplementalResource(supplementalManagerEntry.id, resourceId)}
        />
      )}
      {supplementalLinkTarget && (
        <SupplementalLinkModal
          target={supplementalLinkTarget}
          candidates={supplementalLinkCandidates.filter((entry) => entry.id !== supplementalLinkTarget.id)}
          onClose={onCloseSupplementalLink}
          onLink={(source) => onLinkLearningEntry(supplementalLinkTarget.id, source)}
        />
      )}
      {showLearningImportModal && (
        <LearningImportModal
          onClose={() => setShowLearningImportModal(false)}
          onApply={handleLearningImportApply}
          onApplyEntries={async entries => { await handleImportedEntriesApply(entries); }}
          onDiscardAssetSession={(session) => session.mode === "tauri-staged" ? discardImportAssetSession(session.id) : undefined}
          mode={activeSection === "lecture" ? "lecture" : "append"}
          onVisualFile={analyzeLearningVisualFile}
        />
      )}
      {reviewMode && reviewSessionForChoice && reviewResumeChoice === "pending" && (
        <Dialog
          open
          title="복습 이어서 하기"
          ariaLabel="복습 이어서 하기"
          bodyClassName="review-resume-dialog-body"
          onClose={() => { if (!reviewResumeBusyRef.current) setReviewMode(null); }}
          closeDisabled={reviewResumeBusy}
          busy={reviewResumeBusy}
          footer={<><Button type="button" disabled={reviewResumeBusy} onClick={() => void chooseReviewResume("restart")}>{reviewResumeBusy ? "저장 중…" : "처음부터"}</Button><Button type="button" variant="primary" disabled={reviewResumeBusy} onClick={() => void chooseReviewResume("resume")}>이어서 하기</Button></>}
        >
          <div className="review-resume-dialog-content">
            <p>{`${reviewSessionCompletedCount(reviewSessionForChoice, reviewSeed)} / ${reviewSessionForChoice.itemRefs.length}개 문항을 평가한 ${reviewMode === "today" ? "오늘 복습" : "복습"} 세션이 있습니다.`}</p>
            <p className="form-hint">현재 복습 대상과 순서가 정확히 일치하는 세션만 이어갈 수 있습니다.</p>
            {reviewResumeError && <p className="form-error" role="alert">{reviewResumeError}</p>}
          </div>
        </Dialog>
      )}
      {reviewMode && (!reviewSession || reviewResumeChoice !== "pending") && (
        <ReviewPanel
          mode={reviewMode}
          title={
            reviewMode === "today"
              ? "오늘 복습"
              : reviewMode === "important"
                ? "중요 문제 복습"
              : reviewMode === "difficult"
                ? "어려움 집중"
              : reviewMode === "selection"
                ? "선택 문항 복습"
                : "랜덤 복습"
          }
          items={reviewSeed}
          onClose={() => setReviewMode(null)}
          onReview={handleReview}
          onOpenEntry={(entry) => {
            setActiveSection(entry.entryKind);
            setSelectedId(entry.id);
            setReviewMode(null);
          }}
          onWikiLinkClick={handleWikiLinkClick}
          existingTargets={existingTargets}
          session={activeReviewRun?.runKey === reviewRunKey
            ? activeReviewRun.panelSession
            : reviewResumeChoice === "resume" ? reviewSessionForChoice : undefined}
          onSessionSave={saveActiveReviewSession}
        />
      )}
    </>
  );
}
