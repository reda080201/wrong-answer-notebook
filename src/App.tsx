import { applyExamCorrections, applyExamCorrectionsToSessions, type ExamCorrection } from "./features/exam/services/examCorrections";
import { loadExamCorrections } from "./services/api/examCorrections";
import { readRecentStudyPosition, type RecentStudyPosition } from "./utils/recentStudyPosition";
import { useQuestionRenderPersistence } from "./features/entries/hooks/useQuestionRenderPersistence";
import { getStorageBackend } from "./services/storageBackend";
import { useLibraryMetadata } from "./features/library/hooks/useLibraryMetadata";
import LoadingPlaceholder from "./shared/ui/LoadingPlaceholder";
import { Button } from "./shared/ui/Button";
import { flushSync } from "react-dom";
import { hydrateSessionSourceReferences } from "./features/exam-builder/services/questionSource";
import StudyAiLauncher from "./features/study-ai/StudyAiLauncher";
import { SourceNavigationContext } from "./features/exam-builder/components/sourceNavigationContext";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRealExamProtection, assertRealExamSourcesAllowed } from "./features/exam/services/realExamProtection";
import { useSavedRealExamProtection } from "./hooks/useSavedRealExamProtection";
import { isTauri } from "@tauri-apps/api/core";
import { discardExpiredFileUrls } from "./services/api/images";
import "./App.css";
import AppSidebar, { type SidebarDestination } from "./components/AppSidebar";
import AppToolbar from "./components/AppToolbar";
import EntryListPane from "./components/EntryListPane";
import { deferDialog } from "./shared/ui/deferDialog";
import { clearMcpSharedContexts, syncMcpBridgeActiveExamContext, syncMcpBridgeExportContext } from "./api";
import { useAppActions } from "./hooks/useAppActions";
import { useAppNavigationState } from "./hooks/useAppNavigationState";
import { useEntries, type EntryPatch } from "./hooks/useEntries";
import { useScopedExamHistory } from "./hooks/useScopedExamHistory";
import {
  countTodayScopedReview,
  loadEntryExamSessions,
  loadScopedReview,
  readScopedEntry,
  readScopedFormCandidates,
  useScopedNotebookWork,
} from "./hooks/useScopedNotebookWork";
import type { EntryFormData, ReviewItem } from "./types";
import { useSubjectOrder } from "./hooks/useSubjectOrder";
import type { ChatGptMcpPreferences, EntryKind, LearningBlock, McpExportContext } from "./types";
import type { SettingsTab } from "./components/SettingsModal";
import { BookOpen, FileText, GraduationCap, NotebookPen } from "lucide-react";
import { newEntryLabel, entryKindWithParticle } from "./utils/appUi";
import { useAppUpdater } from "./features/updater/hooks/useAppUpdater";
import { useAppDialog } from "./shared/ui/AppDialogProvider";
import { GITHUB_RELEASES_URL } from "./features/updater/services/appUpdater";
import { openExternalUrl } from "./services/externalLinks";
import ErrorNotice from "./shared/ui/ErrorNotice";
import Dialog from "./shared/ui/Dialog";
import { useAppMaintenance } from "./hooks/useAppMaintenance";
import { useExamWorkspaceController } from "./hooks/useExamWorkspaceController";
import { useAppNavigationController } from "./hooks/useAppNavigationController";
import { usePersistenceCoordinator } from "./hooks/usePersistenceCoordinator";
import { useNotebookStudyData } from "./hooks/useNotebookStudyData";
import { projectLearningBlocks } from "./features/learning/utils/learningHub";
import ConceptLinkProvider from "./features/learning/components/ConceptLinkProvider";
import { useLibraryFolders } from "./features/library/hooks/useLibraryFolders";
import { useGptSolutionRoundtripDrafts } from "./hooks/useGptSolutionRoundtripDrafts";
import { useAppWriteRegistrations } from "./hooks/useAppWriteRegistrations";
import { SettingsProvider, useSettingsContext } from "./contexts/SettingsContext";
import { normalizeQuestionNumber } from "./utils/questionMeta";
import { confirmAssessmentAnswer, needsAssessmentConfirmation } from "./utils/studyAssessment";
import type { GeneratedExam, WrongAnswerEntry } from "./types";
import { renderStructuredQuestionsCompatibilityText } from "./utils/entryQuestions";
import { useUiShellPreferences } from "./hooks/useUiShellPreferences";
import { useAppModalController } from "./hooks/useAppModalController";
import { useNotebookBrowse } from "./hooks/useNotebookBrowse";
import { useLibraryFolderActions } from "./features/library/hooks/useLibraryFolderActions";
import { useReviewSessions } from "./hooks/useReviewSessions";
import { canResumeReviewSession } from "./features/review/storage/reviewSessionIdentity";
import { useNavigationHistory } from "./hooks/useNavigationHistory";
import { useNotebookWorkspace } from "./hooks/useNotebookWorkspace";
import { usePendingDeletionCoordinator } from "./hooks/usePendingDeletionCoordinator";
import Snackbar from "./shared/ui/Snackbar";
import { useRealExamStart } from "./features/exam/hooks/useRealExamStart";
import CommandPalette, { type AppCommand } from "./shared/ui/CommandPalette";
import { NotificationProvider, NotificationRegion, useNotification } from "./shared/ui/NotificationProvider";
import { useKnowledgeGraph } from "./hooks/useKnowledgeGraph";
import { canReconcileKnowledgeGraph } from "./utils/knowledgeGraphReconciliationGate";

const RealExamStartDialog = deferDialog(() => import("./features/exam/components/RealExamStartDialog"), "실전 모의고사 시작");
const OnboardingTour = lazy(() => import("./shared/ui/OnboardingTour"));
const AppModals = lazy(() => import("./components/AppModals"));
const ExamHistoryDialog = deferDialog(() => import("./features/exam/components/ExamHistoryDialog"), "모의고사 결과 이력");
const LearningCandidateReviewModal = deferDialog(() => import("./features/learning/components/LearningCandidateReviewModal"), "학습 카드 검토");
const LibraryExplorer = lazy(() => import("./features/library/components/LibraryExplorer"));
const StudyStatisticsDialog = deferDialog(() => import("./features/learning/components/StudyStatisticsDialog"), "학습 통계", { size: "lg" });
const SettingsModal = deferDialog(() => import("./components/SettingsModal"), "설정", {
  className: "settings-modal settings-modal--loading",
  size: "xl",
  scrollMode: "custom",
});
const ExamSessionOverlay = lazy(() => import("./components/ExamSessionOverlay"));
const GeneratedExamsDialog = deferDialog(() => import("./features/exam-builder/components/GeneratedExamsDialog"), "생성한 모의고사");
const NotebookKnowledgeWorkspace = lazy(() => import("./components/NotebookKnowledgeWorkspace"));
const NotebookSqlQuestionBank = lazy(() => import("./features/question-bank/components/NotebookSqlReader"));
const NotebookEntryReader = lazy(() => import("./features/question-bank/components/NotebookSqlReader").then(module => ({ default: module.NotebookEntryReader })));
const EntryDetail = lazy(() => import("./features/entries/components/EntryDetail"));
const ExamBuilderWizard = deferDialog(() => import("./features/exam-builder/components/ExamBuilderWizard"), "문제 모음 구성");

export function appendUniqueLearningBlocks(existingBlocks: LearningBlock[], newBlocks: LearningBlock[]): LearningBlock[] {
  return [...existingBlocks, ...newBlocks.filter((block) => !existingBlocks.some((existing) => (
    normalizeQuestionNumber(existing.sourceQuestionNumber) === normalizeQuestionNumber(block.sourceQuestionNumber)
      && existing.type === block.type
      && existing.title.trim().toLocaleLowerCase("ko-KR") === block.title.trim().toLocaleLowerCase("ko-KR")
  )))];
}

type WorkspaceIntent = "new" | "import" | "lecture" | "builder" | "generated"
  | { review: "today" | "random" | "difficult" | "important" };

function AppContent() {
  const { notify } = useNotification();
  useEffect(() => {
    const prune = () => discardExpiredFileUrls();
    document.addEventListener("visibilitychange", prune);
    return () => document.removeEventListener("visibilitychange", prune);
  }, []);
  const {
    storageBackendKind, destination, changeDestination, readerEntryId, setReaderEntryId,
    workspaceRequested, examDataRequested, setExamDataRequested,
  } = useNotebookWorkspace();
  const showLearningHub = destination === "learning_hub";
  const showQuestionBank = destination === "question_bank";
  const showLibraryExplorer = destination === "library";
  const [generatedSessionScope, setGeneratedSessionScope] = useState<string | null>(null);
  const [generatedStart, setGeneratedStart] = useState<{
    exam: GeneratedExam;
    resolve(): void;
    reject(error: Error): void;
  } | null>(null);
  const [scopedReviewRequested, setScopedReviewRequested] = useState(false);
  const [resumeScopeId, setResumeScopeId] = useState<string | null>(null);
  const scopedWork = useScopedNotebookWork();
  const [sqlQuestionCounts, setSqlQuestionCounts] = useState<Record<string, number>>({});
  const sqlQuestionBank = showQuestionBank && storageBackendKind === "tauri";
  const [workspaceIntent, setWorkspaceIntent] = useState<WorkspaceIntent | null>(null);
  const browsing = !workspaceRequested && destination === "section";
  const knowledgeGraph = useKnowledgeGraph(workspaceRequested || showLearningHub);
  const { confirm, prompt } = useAppDialog();
  const {
    entries: bulkEntries,
    loading,
    initialLoadStatus: entriesInitialLoadStatus,
    error,
    clearError,
    refresh: refreshEntries,
    addEntry,
    addEntries,
    cancelUncommittedImport,
    commitExamSubmission: commitBulkExamSubmission,
    addEntriesWithImportAssetSession,
    updateEntry: updateBulkEntry,
    deleteEntry,
    deleteEntryWithUndo,
    restorePendingDeletion,
    toggleMastered: toggleBulkMastered,
    toggleDifficult: toggleBulkDifficult,
    patchEntry: patchBulkEntry,
    patchEntries: patchBulkEntries,
    patchEntryWithImportAssetSession,
    flushEntries: flushBulkEntries,
    setEntriesMaintenanceBlocked: blockBulkEntries,
  } = useEntries(workspaceRequested);
  const entries = workspaceRequested ? bulkEntries : scopedWork.entries;
  const scopedId = workspaceRequested ? null : scopedWork.entry?.id ?? null;
  const sessionScope = workspaceRequested ? null : generatedSessionScope ?? scopedId ?? resumeScopeId;
  const loadScopedSessions = useCallback(() => sessionScope ? loadEntryExamSessions(sessionScope) : Promise.resolve([]), [sessionScope]);
  const patchEntry = (id: string, patch: EntryPatch) => workspaceRequested ? patchBulkEntry(id, patch) : scopedWork.patch(id, patch);
  const patchEntries = (ids: string[], patch: EntryPatch) => {
    assertRealExamSourcesAllowed(ids);
    return workspaceRequested ? patchBulkEntries(ids, patch) : scopedWork.patchMany(ids, patch);
  };
  const updateEntry = (id: string, form: EntryFormData, removedImages: string[]) => workspaceRequested ? updateBulkEntry(id, form, removedImages) : scopedWork.patch(id, form);
  const toggleDifficult = (id: string) => workspaceRequested ? toggleBulkDifficult(id) : scopedWork.patch(id, entry => ({ difficulty: entry.difficult ? "none" : "high", difficult: !entry.difficult }));
  const toggleMastered = (id: string) => workspaceRequested ? toggleBulkMastered(id) : scopedWork.patch(id, entry => ({
    mastered: !entry.mastered,
    review: { intervalDays: 0, streak: 0, history: [], ...entry.review, phase: entry.mastered ? "learning" : "archived", dueAt: entry.mastered ? new Date().toISOString() : null },
  }));
  const { flush: flushScopedEntries, setMaintenanceBlocked: blockScopedEntries } = scopedWork;
  const flushEntries = useCallback(async () => { await flushScopedEntries(); await flushBulkEntries(); }, [flushBulkEntries, flushScopedEntries]);
  const setEntriesMaintenanceBlocked = useCallback((blocked: boolean) => { blockScopedEntries(blocked); blockBulkEntries(blocked); }, [blockBulkEntries, blockScopedEntries]);
  const invalidateScoped = scopedWork.invalidate;
  const refresh = useCallback(async () => {
    if (workspaceRequested || storageBackendKind !== "tauri") return refreshEntries();
    const browse = getStorageBackend().browseNotebookEntries;
    if (!browse) return false;
    await browse("wrong_answer", null, 0, 1);
    invalidateScoped();
    return true;
  }, [invalidateScoped, refreshEntries, storageBackendKind, workspaceRequested]);
  const settingsCtx = useSettingsContext();
  const {
    settings,
    patchSettings,
    refreshSettings,
    flushSettings,
    setSettingsMaintenanceBlocked,
    setSettingsMessage: setContextSettingsMessage,
    retrySettingsSave,
    aiProvider,
    mcpBridge,
    viewPreferences,
    examPreferences,
    chatGptMcpPreferences,
    questionBank,
    templates,
    promptTemplates,
    memoTemplates,
  } = settingsCtx;
  const reportPreferenceSaveFailure = useCallback(() => {
    notify({
      message: "화면 설정을 저장하지 못했습니다.",
      tone: "error",
      actionLabel: "다시 저장",
      onAction: () => retrySettingsSave().catch(() => {
        notify({ message: "설정을 다시 저장하지 못했습니다. 설정 화면에서 다시 시도해 주세요.", tone: "error" });
      }),
    });
  }, [notify, retrySettingsSave]);
  const patchViewPreferences = viewPreferences.patch;
  const patchChatGptMcpPreferences = chatGptMcpPreferences.patch;
  const patchQuestionBankPreferences = questionBank.patch;
  const reportQuestionBankPreferenceExitError = useCallback(() => {
    notify({ message: "문제 은행 설정을 저장하지 못했습니다.", tone: "error" });
  }, [notify]);
  const patchExamPrintPreferences = examPreferences.patchPrint;
  const upsertTemplate = templates.save;
  const removeTemplate = templates.delete;
  const upsertPromptTemplate = promptTemplates.save;
  const removePromptTemplate = promptTemplates.delete;
  const upsertMemoTemplate = memoTemplates.save;
  const removeMemoTemplate = memoTemplates.delete;
  const setLastImportTemplate = promptTemplates.setLastUsed;
  const { status: aiProviderStatus } = aiProvider;
  const { subjectOrder, moveSubject } = useSubjectOrder();
  const {
    showSettings, setShowSettings,
    learningHubTarget, setLearningHubTarget,
    examHistoryOpen, setExamHistoryOpen,
    learningCandidateEntryId, setLearningCandidateEntryId,
    settingsInitialTab, setSettingsInitialTab,
    questionTarget, setQuestionTarget,
    dismissedUpdateVersion, setDismissedUpdateVersion,
    controller: modalController,
  } = useAppModalController();
  const shell = useUiShellPreferences();
  const [autoCompactEntryPane, setAutoCompactEntryPane] = useState(false);
  const { setEntryPaneCollapsed, setEntryPaneOverride } = shell;
  const {
    registerWorkspaceDraftFlush,
    registerQuestionBankPreferenceFlush,
    flushTransientWrites,
    setTransientWritesMaintenanceBlocked,
  } = useAppWriteRegistrations();
  const examWorkspace = useExamWorkspaceController({
    autoLoad: examDataRequested,
    sessionScope: sessionScope ?? undefined,
    loadSessions: sessionScope ? loadScopedSessions : undefined,
    existingEntries: entries,
    commitExamSubmission: workspaceRequested ? commitBulkExamSubmission : scopedWork.submit,
    examPrintPreferences: settings.examPrintPreferences,
  });
  const {
    session: examSession,
    setSession: setExamSession,
    sessionRef: examSessionRef,
    saveTimerRef: examSaveTimerRef,
    submitting: examSubmitting,
    setSubmitting: setExamSubmitting,
    saving: examSaving,
    saveError: examSaveError,
    setSaveError: setExamSaveError,
    startError: examStartError,
    setStartError: setExamStartError,
    loading: examSessionsLoading,
    loadError: examSessionsLoadError,
    reload: reloadExamSessions,
    updateSession: updateExamSession,
    savedSessions: originalExamSessions,
    activeGeneratedExam,
    open: openExamSession,
    close: closeExamSession,
    discardActiveSessionAfterRestore,
    flush: flushExamSessionSave,
    submit: handleExamSubmit,
  } = examWorkspace;

  const [examCorrections, setExamCorrections] = useState<ExamCorrection[]>([]);
  const savedExamSessions = useMemo(() => applyExamCorrectionsToSessions(originalExamSessions, examCorrections), [originalExamSessions, examCorrections]);
  const [examCorrectionError, setExamCorrectionError] = useState("");
  const refreshExamCorrections = useCallback(async () => {
    try {
      setExamCorrections(await loadExamCorrections());
      setExamCorrectionError("");
      return true;
    } catch (error) {
      setExamCorrectionError(error instanceof Error ? error.message : String(error));
      return false;
    }
  }, []);
  useEffect(() => {
    void refreshExamCorrections();
    const refreshOnFocus = () => { void refreshExamCorrections(); };
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [refreshExamCorrections]);
  const realProtection = useRealExamProtection();
  useEffect(() => {
    if (realProtection.sourceIds.size || realProtection.unavailable) void clearMcpSharedContexts().catch(() => setExamSaveError("실전 자료의 이전 MCP 공유를 해제하지 못했습니다. 연결을 확인해 주세요."));
  }, [realProtection, setExamSaveError]);

  const generatedExamController = examWorkspace.generated;
  const { openExam: openGeneratedExam } = generatedExamController;
  const scopedBuilder = storageBackendKind === "tauri" && !workspaceRequested;
  const persistBuilderExam = scopedBuilder ? scopedWork.saveGenerated : generatedExamController.persist;
  const startBuilderExam = async (exam: GeneratedExam) => {
    if (!scopedBuilder) {
      const result = generatedExamController.openExam(exam);
      if (!result.ok) throw new Error(result.message);
      changeDestination("section");
      return;
    }
    if (examSession && !(await closeExamSession())) throw new Error("현재 시험을 저장한 뒤 시작해 주세요.");
    await new Promise<void>((resolve, reject) => {
      setGeneratedSessionScope(`generated:${exam.id}`);
      setGeneratedStart({ exam, resolve, reject });
    });
  };
  useEffect(() => {
    if (!generatedStart || examWorkspace.sessionLoadScope !== generatedSessionScope || examWorkspace.loading) return;
    const timer = window.setTimeout(() => {
      setGeneratedStart(null);
      if (examWorkspace.loadError) {
        setGeneratedSessionScope(null);
        generatedStart.reject(new Error(examWorkspace.loadError));
        return;
      }
      const result = openGeneratedExam(generatedStart.exam);
      if (result.ok) {
        changeDestination("section");
        generatedStart.resolve();
      }
      else {
        setGeneratedSessionScope(null);
        generatedStart.reject(new Error(result.message));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [generatedStart, generatedSessionScope, examWorkspace.sessionLoadScope, examWorkspace.loading, examWorkspace.loadError, openGeneratedExam, changeDestination]);
  useEffect(() => {
    if (!generatedSessionScope || generatedStart || examSession) return;
    const timer = window.setTimeout(() => setGeneratedSessionScope(null), 0);
    return () => window.clearTimeout(timer);
  }, [generatedSessionScope, generatedStart, examSession]);
  const {
    flush: flushGeneratedExams,
    reload: reloadGeneratedExams,
    setGeneratedExamsMaintenanceBlocked,
    builderOpen: showExamBuilder,
    setBuilderOpen: setShowExamBuilder,
    listOpen: showGeneratedExams,
    setListOpen: setShowGeneratedExams,
  } = generatedExamController;
  const library = useLibraryFolders(workspaceRequested || showLibraryExplorer);
  const libraryMetadata = useLibraryMetadata(showLibraryExplorer && !workspaceRequested, scopedWork.writeRevision);
  const libraryEntries = workspaceRequested ? entries : libraryMetadata.entries;
  const gptSolutionDrafts = useGptSolutionRoundtripDrafts(workspaceRequested);
  const reviewSessions = useReviewSessions(workspaceRequested || scopedReviewRequested);
  const reviewSessionGenerationRef = useRef(0);
  const reviewCallbackGeneration = reviewSessionGenerationRef.current;
  const saveReviewSession = (session: import("./types").ReviewSession) => {
    if (reviewCallbackGeneration !== reviewSessionGenerationRef.current) {
      return Promise.reject(new Error("복원 후 이전 복습 화면의 저장 요청은 취소되었습니다."));
    }
    return reviewSessions.save(session);
  };
  const discardActiveReviewAfterRestore = useCallback(() => {
    reviewSessionGenerationRef.current += 1;
  }, []);
  const pendingDeletionFlushRef = useRef<() => Promise<void>>(async () => undefined);
  const persistence = usePersistenceCoordinator({
    activeExam: examSession,
    examSaveTimerRef,
    examSessionRef,
    flushExamSession: flushExamSessionSave,
    flushEntries,
    flushSettings,
    flushAiProviderConfig: aiProvider.flushConfig,
    flushGeneratedExams,
    flushImportWorkspaceDraft: flushTransientWrites,
    flushLibraryFolders: library.flush,
    flushGptSolutionDrafts: gptSolutionDrafts.flush,
    flushReviewSessions: reviewSessions.flush,
    flushPendingDeletions: () => pendingDeletionFlushRef.current(),
    flushKnowledgeGraph: knowledgeGraph.flush,
    flushTransientWrites,
    setTransientWritesMaintenanceBlocked,
    setEntriesMaintenanceBlocked,
    setSettingsMaintenanceBlocked,
    setGeneratedExamsMaintenanceBlocked,
    setLibraryMaintenanceBlocked: library.setMaintenanceBlocked,
    setGptSolutionDraftsMaintenanceBlocked: gptSolutionDrafts.setMaintenanceBlocked,
    setKnowledgeGraphMaintenanceBlocked: knowledgeGraph.setMaintenanceBlocked,
    setReviewSessionsMaintenanceBlocked: reviewSessions.setMaintenanceBlocked,
    confirmCloseWithoutSaving: () => confirm({
      title: "저장하지 않고 종료",
      message: "저장되지 않은 변경 내용이 사라질 수 있습니다. 정말 저장하지 않고 종료하시겠습니까?",
      confirmLabel: "저장하지 않고 종료",
      cancelLabel: "종료 취소",
    }),
  });
  const { runMaintenanceOperation } = persistence;
  const protectionExams = useMemo(() => activeGeneratedExam
    ? [activeGeneratedExam, ...generatedExamController.exams.filter(exam => exam.id !== activeGeneratedExam.id)]
    : generatedExamController.exams, [activeGeneratedExam, generatedExamController.exams]);
  const protectionRecovery = useSavedRealExamProtection({
    sessions: savedExamSessions,
    sessionLoading: Boolean(examDataRequested || sessionScope) && examSessionsLoading,
    sessionLoadError: examDataRequested || sessionScope ? examSessionsLoadError : null,
    entries,
    exams: protectionExams,
    generatedLoading: examDataRequested && generatedExamController.loading,
    generatedLoadError: generatedExamController.loadError,
    reloadSessions: reloadExamSessions,
    reloadGenerated: reloadGeneratedExams,
    runMaintenanceOperation,
  });

  const navigation = useAppNavigationState({ entries, subjectOrder });
  const {
    activeSection,
    setActiveSection,
    selectedId,
    setSelectedId,
    search,
    setSearch,
    subjectFilter,
    setSubjectFilter,
    listFilter,
    setListFilter,
    sortKey,
    setSortKey,
    difficultyScoreFilter,
    setDifficultyScoreFilter,
    filtered,
    selected,
    stats,
    todayReviewCount,
    learningStats,
    subjectCounts,
    linkableTargets,
    sectionEntryCount,
  } = navigation;
  const [sqlReviewCount, setSqlReviewCount] = useState<{ subject: string | null; version: number; count: number | null; failed?: boolean }>();
  const reviewCountRequest = useRef(0);
  const browse = useNotebookBrowse(browsing, activeSection, subjectFilter, selectedId, scopedWork.writeRevision, {
    search,
    status: listFilter,
    sort: sortKey,
    difficulty: difficultyScoreFilter,
  });
  const catalogCount = Object.values(browse.page?.counts ?? {}).reduce((sum, count) => sum + count, 0);
  const selectWorkspaceEntry: typeof setSelectedId = useCallback((next) => {
    if (next !== null && workspaceRequested) setExamDataRequested(true);
    setSelectedId(next);
  }, [setExamDataRequested, setSelectedId, workspaceRequested]);
  const questionRenderPersistence = useQuestionRenderPersistence(selected, entries, patchEntry);
  const selectedIsVisible = selected ? filtered.some((entry) => entry.id === selected.id) : false;
  const sqlLearningHub = showLearningHub && storageBackendKind === "tauri";
  const [learningCounts, setLearningCounts] = useState<Record<string, number>>({});
  const [learningWrites, setLearningWrites] = useState(0);
  const patchLearningEntry = async (id: string, patch: EntryPatch) => {
    await patchEntry(id, patch);
    setLearningWrites(value => value + 1);
  };
  const [scopedLearningCandidate, setScopedLearningCandidate] = useState<WrongAnswerEntry | null>(null);
  const showKnowledgeWorkspace = (showQuestionBank && !sqlQuestionBank) || showLearningHub;
  const {
    studyEntries, accessibleStudyEntries, studySelected, notebookQuestionItems,
    workspaceQuestionItems, studyQuestionItems, studyExamSession,
  } = useNotebookStudyData({
    entries, savedExamSessions, examSession, selectedId: selected?.id ?? null,
    showEntryWorkspace: destination === "section",
    showKnowledgeWorkspace: showKnowledgeWorkspace && !sqlLearningHub,
    needsNotebookQuestionItems: (!sqlLearningHub && knowledgeGraph.graph.questionLinks.length > 0) || (showQuestionBank && !sqlQuestionBank && realProtection.sourceIds.size > 0),
    protection: realProtection,
  });
  const hasActiveSectionEntries = entries.some((entry) => entry.entryKind === activeSection);
  const selectedEntryPaneOverride = selectedId ? shell.entryPaneOverrides[selectedId] : undefined;

  useEffect(() => {
    const compact = window.matchMedia("(max-width: 1100px)");
    const updateCompactMode = () => setAutoCompactEntryPane(Boolean(selectedId) && compact.matches);
    updateCompactMode();
    compact.addEventListener("change", updateCompactMode);
    return () => compact.removeEventListener("change", updateCompactMode);
  }, [selected?.entryKind, selectedId]);

  const entryPaneCollapsed = activeSection === "problem_sheet" && selectedId
    ? selectedEntryPaneOverride ?? autoCompactEntryPane
    : autoCompactEntryPane || shell.entryPaneCollapsed;

  const handleEntryPaneCollapsedChange = useCallback((collapsed: boolean) => {
    if (activeSection === "problem_sheet" && selectedId) setEntryPaneOverride(selectedId, collapsed);
    else { setAutoCompactEntryPane(false); setEntryPaneCollapsed(collapsed); }
  }, [activeSection, selectedId, setEntryPaneCollapsed, setEntryPaneOverride]);

  const { removeEntryLinks, reload: reloadGraph, ready: graphReady } = knowledgeGraph;
  const handleFinalizedKnowledgeGraphEntry = useCallback(
    async (entryId: string) => {
      if (!graphReady && !(await reloadGraph())) throw new Error("지식 그래프를 불러오지 못했습니다.");
      await removeEntryLinks(entryId);
    },
    [graphReady, reloadGraph, removeEntryLinks],
  );
  const pendingDeletions = usePendingDeletionCoordinator({
    autoLoad: !workspaceRequested || entriesInitialLoadStatus === "ready",
    entries,
    readLiveEntry: workspaceRequested ? undefined : readScopedEntry,
    restore: workspaceRequested ? restorePendingDeletion : scopedWork.restoreDeleted,
    setSelectedId: selectWorkspaceEntry,
    onFinalizeEntry: handleFinalizedKnowledgeGraphEntry,
  });
  useEffect(() => {
    pendingDeletionFlushRef.current = pendingDeletions.flush;
  }, [pendingDeletions.flush]);
  const {
    ready: knowledgeGraphReady,
    loadStatus: knowledgeGraphLoadStatus,
    maintenanceBlocked: knowledgeGraphMaintenanceBlocked,
    reconcileQuestionLinks,
  } = knowledgeGraph;
  useEffect(() => {
    if (!knowledgeGraphReady || !canReconcileKnowledgeGraph({
      graph: knowledgeGraphLoadStatus,
      entries: entriesInitialLoadStatus,
      pendingDeletions: pendingDeletions.initialLoadStatus,
      maintenanceBlocked: knowledgeGraphMaintenanceBlocked,
    })) return;
    const protectedEntryIds = new Set(pendingDeletions.pending.map((record) => record.entry.id));
    void reconcileQuestionLinks(notebookQuestionItems, protectedEntryIds).catch(() => {
      notify({ message: "문제와 개념의 연결을 정리하지 못했습니다.", tone: "error" });
    });
  }, [notebookQuestionItems, entriesInitialLoadStatus, knowledgeGraphLoadStatus, knowledgeGraphMaintenanceBlocked, knowledgeGraphReady, pendingDeletions.initialLoadStatus, pendingDeletions.pending, reconcileQuestionLinks, notify]);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingSeen, setOnboardingSeen] = useState(false);
  const showFirstRunTour = isTauri() && settingsCtx.settingsLoaded && !settingsCtx.settingsError
    && !onboardingSeen && !settings.viewPreferences.onboarding?.dismissed
    && browsing && Boolean(browse.page) && catalogCount === 0 && !showSettings;
  const dismissOnboarding = useCallback((dontShowAgain: boolean) => {
    setOnboardingSeen(true);
    setOnboardingOpen(false);
    if (dontShowAgain) void patchViewPreferences({ onboarding: { dismissed: true } }).catch(reportPreferenceSaveFailure);
  }, [patchViewPreferences, reportPreferenceSaveFailure]);

  useEffect(() => {
    setExamStartError((current) => current?.entryId === selectedId ? current : null);
  }, [selectedId, setExamStartError]);

  const appNavigationController = useAppNavigationController({
    activeSection,
    selectedId,
    examSubmitting,
    examSession,
    closeExamSession,
    setActiveSection,
    setSelectedId: selectWorkspaceEntry,
    setDestination: changeDestination,
    setQuestionTarget,
    setExamSaveError,
  });

  const {
    closeError: closeFlushError,
    saving: closeFlushSaving,
    clearCloseError: clearCloseFlushError,
    retryClose,
    closeWithoutSaving,
  } = persistence;

  useEffect(() => {
    if (!examSession) return;
    const entry = entries.find((item) => item.id === examSession.entryId);
    if (examSession.entryId.startsWith("generated:") || (resumeScopeId === selectedId && examSession.entryId === resumeScopeId)) return;
    const overlayIsStale =
      !selected ||
      selected.id !== examSession.entryId ||
      !entry;
    if (overlayIsStale) void closeExamSession();
  }, [examSession, selected, selectedId, resumeScopeId, activeSection, entries, closeExamSession]);

  useEffect(() => {
    if (!questionTarget) return;
    if (selectedId !== questionTarget.entryId) {
      setQuestionTarget(null);
    }
  }, [selectedId, questionTarget, setQuestionTarget]);

  const handleQuestionTargetConsumed = useCallback((requestId: number) => {
    setQuestionTarget((current) => current?.requestId === requestId ? null : current);
  }, [setQuestionTarget]);

  const scopedWrites = storageBackendKind === "tauri" && !workspaceRequested;
  const actions = useAppActions({
    entries,
    readFormCandidates: scopedWrites ? readScopedFormCandidates : undefined,
    settings,
    selected,
    activeSection,
    subjectFilter,
    addEntry: scopedWrites ? async form => (await scopedWork.addEntries([form]))[0] : addEntry,
    addEntries: scopedWrites ? scopedWork.addEntries : addEntries,
    addEntriesWithImportAssetSession: scopedWrites
      ? (sessionId, forms, ids, allowCreate, createdAt) => scopedWork.addEntries(forms, ids, allowCreate, createdAt, sessionId)
      : addEntriesWithImportAssetSession,
    updateEntry,
    deleteEntry,
    deleteEntryWithUndo: (id, wasSelected, onPersisted) =>
      pendingDeletions.runExclusively(() => {
        const remove = scopedWrites ? scopedWork.deleteWithUndo : deleteEntryWithUndo;
        return remove(id, wasSelected, onPersisted);
      }),
    onPendingDeletion: pendingDeletions.record,
    patchEntry,
    patchEntryWithImportAssetSession: scopedWrites ? scopedWork.patchWithAssets : patchEntryWithImportAssetSession,
    refresh,
    patchSettings,
    upsertTemplate,
    removeTemplate,
    upsertPromptTemplate,
    removePromptTemplate,
    upsertMemoTemplate,
    removeMemoTemplate,
    refreshSettings,
    refreshExamSessions: async () => {
      const [sessions, corrections] = await Promise.all([reloadExamSessions(), refreshExamCorrections()]);
      return sessions && corrections;
    },
    refreshReviewSessions: reviewSessions.refresh,
    setReviewSessionsRestoreReloadBlocked: reviewSessions.setRestoreReloadBlocked,
    discardActiveSessionAfterRestore,
    discardActiveReviewAfterRestore,
    refreshGeneratedExams: reloadGeneratedExams,
    refreshLibraryFolders: library.refresh,
    refreshGptSolutionDrafts: gptSolutionDrafts.reload,
    refreshKnowledgeGraph: knowledgeGraph.reload,
    setKnowledgeGraphRestoreReloadBlocked: knowledgeGraph.setRestoreReloadBlocked,
    runMaintenanceOperation,
    setActiveSection,
    setSelectedId: selectWorkspaceEntry,
  });
  const startScopedReview = useCallback(async (rows: { entryId: string; number: string }[]) => {
    if (!rows.length) {
      await confirm({ title: "복습할 문항이 없습니다", message: "선택한 조건에 맞는 복습 문항이 없습니다." });
      return;
    }
    setScopedReviewRequested(true);
    const sources = await Promise.all([...new Set(rows.map(row => row.entryId))].map(async id => [id, await readScopedEntry(id)] as const));
    const byId = new Map(sources);
    if (sources.some(([, entry]) => !entry)) throw new Error("복습할 자료가 변경되었습니다. 목록을 다시 확인해 주세요.");
    actions.startSelectionReview(rows.flatMap<ReviewItem>(row => {
      const entry = byId.get(row.entryId);
      if (!entry) return [];
      return entry.entryKind === "problem_sheet" ? [{ kind: "sheet-question", entry, questionNumber: row.number }] : [{ kind: "entry", entry }];
    }));
  }, [actions, confirm]);
  const runWorkspaceIntent = useCallback((intent: WorkspaceIntent) => {
    if (typeof intent !== "string") actions.startReview(intent.review);
    else if (intent === "new") actions.openNew();
    else if (intent === "import") actions.openImport();
    else if (intent === "lecture") actions.setShowLearningImportModal(true);
    else if (intent === "builder") setShowExamBuilder(true);
    else setShowGeneratedExams(true);
  }, [actions, setShowExamBuilder, setShowGeneratedExams]);
  const requestWorkspaceIntent = useCallback((intent: WorkspaceIntent) => {
    if (!workspaceRequested && typeof intent === "string") {
      runWorkspaceIntent(intent);
      return;
    }
    if (!workspaceRequested && typeof intent !== "string") {
      void loadScopedReview(intent.review, subjectFilter).then(startScopedReview).catch(error =>
        confirm({ title: "복습을 열지 못했습니다", message: "복습할 문항을 불러오지 못했습니다. 목록을 새로 고친 뒤 다시 시도해 주세요.", errorDetails: String(error) }));
      return;
    }
    if (selectedId || intent === "builder" || intent === "generated" || typeof intent !== "string") setExamDataRequested(true);
    if (workspaceRequested && entriesInitialLoadStatus === "ready") {
      runWorkspaceIntent(intent);
      return;
    }
    setWorkspaceIntent(intent);
  }, [confirm, entriesInitialLoadStatus, runWorkspaceIntent, selectedId, setExamDataRequested, startScopedReview, subjectFilter, workspaceRequested]);
  useEffect(() => {
    if (!workspaceIntent || entriesInitialLoadStatus !== "ready") return;
    const timer = window.setTimeout(() => {
      setWorkspaceIntent(null);
      runWorkspaceIntent(workspaceIntent);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [entriesInitialLoadStatus, runWorkspaceIntent, workspaceIntent]);
  const resumableReviewSession = actions.reviewMode
    ? reviewSessions.sessions.find((candidate) => canResumeReviewSession(candidate, actions.reviewMode!, actions.reviewSeed))
    : undefined;
  const studyReviewSeed = useMemo(() => actions.reviewSeed.map(item => ({ ...item,
    entry: studyEntries.find(entry => entry.id === item.entry.id) ?? item.entry })), [actions.reviewSeed, studyEntries]);

  useEffect(() => {
    setContextSettingsMessage(actions.settingsMessage);
  }, [actions.settingsMessage, setContextSettingsMessage]);
  const setSettingsMessage = (message: string | null) => {
    actions.setSettingsMessage(message);
    setContextSettingsMessage(message);
  };

  const updater = useAppUpdater(settings, patchSettings, async (update) => {
    if (examSubmitting || examSaving || actions.showForm || actions.showImportModal || showExamBuilder) {
      actions.setSettingsMessage("시험 또는 저장 중에는 업데이트를 설치할 수 없습니다. 작업을 마친 뒤 다시 시도해 주세요.");
      return false;
    }
    if (settings.updatePreferences.backupBeforeInstall && isTauri()) {
      try {
        const { getVersion } = await import("@tauri-apps/api/app");
        const currentVersion = await getVersion();
        const { createPreUpdateBackup } = await import("./services/api/backup");
        await runMaintenanceOperation(() => createPreUpdateBackup(currentVersion, update.latestVersion));
      } catch {
        actions.setSettingsMessage("업데이트 전 백업에 실패했습니다. 데이터를 보호하기 위해 설치를 중단했습니다.");
        return false;
      }
    }
    return true;
  }, showSettings);

  const syncExamChatGptContext = useCallback(async (sharing: Pick<
    ChatGptMcpPreferences,
    "shareUserResponse" | "shareScratchNote" | "shareQuestionImages" | "shareSourcePageImages"
  >) => {
    const session = examSessionRef.current;
    if (!session) throw new Error("현재 응시 중인 모의고사 세션이 없습니다.");
    const current = session.questions[session.currentQuestionIndex];
    assertRealExamSourcesAllowed([current?.sourceReference?.sourceEntryId ?? current?.sourceEntryId ?? session.entryId]);
    const response = current
      ? session.responses.find((item) => item.questionNumber === current.questionNumber)
      : undefined;
    await syncMcpBridgeActiveExamContext({
      sessionId: session.id,
      questionId: current?.id ?? null,
      questionIndex: session.currentQuestionIndex,
      userResponse: response?.response ?? "",
      scratchNote: response?.scratchNote ?? "",
      markedForReview: response?.markedForReview ?? false,
      submitted: session.status === "submitted",
      updatedAt: session.updatedAt,
      ...sharing,
      contextUpdatedAt: new Date().toISOString(),
    });
  }, [examSessionRef]);

  useAppMaintenance({
    settings,
    patchSettings,
    report: setSettingsMessage,
    runMaintenanceOperation,
  });

  const settingsOpener = useRef<HTMLElement | null>(null);
  const getSettingsReturnTarget = useCallback(() => {
    return settingsOpener.current?.isConnected
      ? settingsOpener.current
      : document.querySelector<HTMLElement>(".sidebar-settings");
  }, []);
  const openSettings = useCallback((tab?: SettingsTab) => {
    const target = document.activeElement;
    if (target instanceof HTMLElement && !target.closest(".settings-modal")) {
      settingsOpener.current = target === document.body ? null : target;
    }
    setSettingsInitialTab(tab);
    setShowSettings(true);
  }, [setSettingsInitialTab, setShowSettings]);

  const selectEntry = (entryId: string, section?: EntryKind) => {
    void requestNavigation({ entryId, section });
  };

  const openImportantQuestion = (entryId: string, questionNumber: string) => {
    const found = entries.find((entry) => entry.id === entryId);
    if (!found) return;
    void requestNavigation({
      section: found.entryKind,
      entryId,
      question: { entryId, questionNumber },
    });
  };

  const handleWikiLinkClick = async (target: string) => {
    const targetLower = target.toLowerCase();
    const found = entries.find(
      (entry) =>
        entry.id.toLowerCase() === targetLower ||
        entry.title.trim().toLowerCase() === targetLower,
    );

    if (found) {
      selectEntry(found.id, found.entryKind);
      return;
    }

    const confirmCreate = await confirm({
      title: "새 항목 만들기",
      message: `"${target}" 항목을 찾을 수 없습니다. 이 제목으로 새 항목을 생성할까요?`,
    });
    if (confirmCreate) {
      actions.openNewWithTitle(target);
    }
  };

  const openEntryById = (entryId: string) => {
    const found = entries.find((entry) => entry.id === entryId);
    if (found) selectEntry(entryId, found.entryKind);
  };

  const openLibraryEntry = async (entryId: string) => {
    if (workspaceRequested) {
      openEntryById(entryId);
      return;
    }
    try {
      const entry = await readScopedEntry(entryId);
      if (!entry) throw new Error("선택한 자료가 이동했거나 삭제되었습니다.");
      if (await requestNavigation({ entryId, section: entry.entryKind, destination: "section" })) {
        scopedWork.setEntry(entry);
      }
    } catch (cause) {
      await confirm({ title: "자료를 열지 못했습니다", message: "자료가 목록에 남아 있는지 확인하고 다시 시도해 주세요.", errorDetails: String(cause) });
    }
  };

  const scopedExamHistory = useScopedExamHistory(scopedId && selected?.id === scopedId ? scopedId : null, scopedWork.writeRevision);
  const selectedExamHistory = selected
    ? savedExamSessions
      .filter((item) => item.entryId === selected.id && item.status === "submitted")
      .sort((a, b) => (b.submittedAt ?? b.updatedAt).localeCompare(a.submittedAt ?? a.updatedAt))
    : [];
  const selectedPracticeSession = selected
    ? savedExamSessions.find((item) => item.entryId === selected.id && item.status === "in_progress" && (item.mode ?? "practice") === "practice")
    : undefined;
  const selectedRealSession = selected
    ? savedExamSessions.find((item) => item.entryId === selected.id && item.status === "in_progress" && item.mode === "real")
    : undefined;
  const realExamStart = useRealExamStart(settings.examPreferences, selectedRealSession, examStartError, openExamSession);
  const availableUpdate = updater.state.status === "available" ? updater.state : null;
  const openConceptLearningBlock = (entryId: string, blockId: string) => {
    void (async () => {
      if (await requestNavigation({ entryId: null, destination: "learning_hub" })) {
        setLearningHubTarget({ entryId, blockId });
      }
    })();
  };
  const libraryActions = useLibraryFolderActions({
    entries: libraryEntries,
    library,
    patchEntries,
    confirm,
    prompt,
  });
  const { canNavigate, requestNavigation } = appNavigationController;
  const [readingResume, setReadingResume] = useState<{ position: RecentStudyPosition; requestId: number }>();
  useEffect(() => {
    if (readingResume && (destination !== "section" || (selectedId && selectedId !== readingResume.position.entryId))) {
      setReadingResume(undefined);
    }
  }, [destination, readingResume, selectedId]);
  const [statisticsOpen, setStatisticsOpen] = useState(false);
  const openStatistics = () => {
    if (realProtection.unavailable || realProtection.sessions.length) {
      void confirm({ title: "학습 통계", message: "실전 시험을 제출한 뒤 학습 통계를 열 수 있습니다." });
      return;
    }
    setStatisticsOpen(true);
  };
  const resumeRecentStudy = async () => {
    const position = readRecentStudyPosition();
    if (!position) {
      await confirm({ title: "최근 학습", message: "아직 이어볼 자료가 없습니다." });
      return;
    }
    try {
      assertRealExamSourcesAllowed([position.entryId]);
      const entry = workspaceRequested ? entries.find(item => item.id === position.entryId) : await readScopedEntry(position.entryId);
      if (!entry) throw new Error("이전에 열었던 자료가 삭제되었거나 현재 저장소에 없습니다.");
      if (await requestNavigation({ entryId: entry.id, section: entry.entryKind, destination: "section" })) {
        if (!workspaceRequested) scopedWork.setEntry(entry);
        setReadingResume(current => ({ position, requestId: (current?.requestId ?? 0) + 1 }));
      }
    } catch (error) {
      await confirm({ title: "최근 학습을 열지 못했습니다", message: "저장된 위치로 이동할 수 없습니다. 자료 목록에서 해당 문제지를 다시 열어 주세요.", errorDetails: String(error) });
    }
  };
  const questionBankSidebar = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of workspaceQuestionItems) counts[item.subject] = (counts[item.subject] ?? 0) + 1;
    return { total: workspaceQuestionItems.length, counts };
  }, [workspaceQuestionItems]);
  const questionBankRestriction = showQuestionBank && realProtection.unavailable
    ? "시험 기록을 확인할 수 없어 문항을 표시할 수 없습니다. 시험 기록을 다시 불러온 뒤 확인해 주세요."
    : showQuestionBank && realProtection.sourceIds.size > 0 && notebookQuestionItems.some(item => realProtection.sourceIds.has(item.entryId))
      ? "진행 중인 실전 모의고사에 포함된 문항은 시험을 마친 뒤 다시 볼 수 있습니다."
      : undefined;
  const learningHubSidebar = useMemo(() => {
    if (sqlLearningHub) return { total: Object.values(learningCounts).reduce((sum, count) => sum + count, 0), counts: learningCounts };
    const counts: Record<string, number> = {};
    for (const item of projectLearningBlocks(entries)) {
      counts[item.sourceSubject] = (counts[item.sourceSubject] ?? 0) + 1;
    }
    return { total: Object.values(counts).reduce((sum, count) => sum + count, 0), counts };
  }, [entries, sqlLearningHub, learningCounts]);
  const sidebarDestination: SidebarDestination = destination === "section"
    ? { type: "section", section: activeSection }
    : { type: destination };
  const navigationSnapshot = useMemo(() => ({
      destination,
      section: activeSection,
      selectedId,
      search,
      subjectFilter,
      listFilter,
      sortKey,
      difficultyScoreFilter,
  }), [activeSection, difficultyScoreFilter, listFilter, search, destination, selectedId, sortKey, subjectFilter]);
  const canRestoreNavigationSnapshot = useCallback((snapshot: typeof navigationSnapshot) => canNavigate({
    destination: snapshot.destination,
    section: snapshot.section,
    entryId: snapshot.selectedId,
  }), [canNavigate]);
  const restoreNavigationSnapshot = useCallback((snapshot: typeof navigationSnapshot) => {
      setActiveSection(snapshot.section as EntryKind);
      if (workspaceRequested) selectWorkspaceEntry(snapshot.selectedId);
      else setSelectedId(snapshot.selectedId);
      setSearch(snapshot.search);
      setSubjectFilter(snapshot.subjectFilter);
      setListFilter(snapshot.listFilter as typeof listFilter);
      setSortKey(snapshot.sortKey as typeof sortKey);
      setDifficultyScoreFilter(snapshot.difficultyScoreFilter as typeof difficultyScoreFilter);
      changeDestination(snapshot.destination);
  }, [changeDestination, selectWorkspaceEntry, setActiveSection, setDifficultyScoreFilter, setListFilter, setSearch, setSelectedId, setSortKey, setSubjectFilter, workspaceRequested]);
  const navigationHistory = useNavigationHistory({
    snapshot: navigationSnapshot,
    restore: restoreNavigationSnapshot,
    canRestore: canRestoreNavigationSnapshot,
  });
  const entryTransition = useRef<((proceed: () => void) => void) | null>(null);
  const appCommands = useMemo<AppCommand[]>(() => [
    { id: "new-entry", label: newEntryLabel(activeSection), hint: "Ctrl/Cmd+N", onExecute: () => requestWorkspaceIntent("new") },
    { id: "import", label: "시험지 가져오기", hint: "Ctrl/Cmd+I", onExecute: () => requestWorkspaceIntent("import") },
    { id: "question-bank", label: "문제 은행", onExecute: () => void appNavigationController.openQuestionBank() },
    { id: "learning-hub", label: "학습 허브", onExecute: () => void appNavigationController.openLearningHub() },
    { id: "today-review", label: "오늘 복습", hint: "R", onExecute: () => requestWorkspaceIntent({ review: "today" }) },
    { id: "settings", label: "설정", onExecute: () => openSettings() },
  ], [requestWorkspaceIntent, activeSection, appNavigationController, openSettings]);
  const executeCommand = (command: AppCommand) => {
    const requestTransition = entryTransition.current;
    if (!requestTransition) return command.onExecute();
    requestTransition(() => {
      flushSync(actions.closeForm);
      command.onExecute();
    });
  };

  const [workspaceModalWasOpened, setWorkspaceModalWasOpened] = useState(false);
  const workspaceModalRequested = Boolean(actions.showForm || actions.showImportModal || actions.showLearningImportModal
    || actions.reviewMode || actions.supplementalTarget || actions.supplementalManagerEntryId || actions.supplementalLinkEntryId);
  const hasOpenedWorkspaceModal = workspaceModalWasOpened || workspaceModalRequested;
  if (workspaceModalRequested && !workspaceModalWasOpened) setWorkspaceModalWasOpened(true);

  return (
    <SourceNavigationContext.Provider value={async source => {
      let entry = entries.find(item => item.id === source.sourceEntryId);
      if (!entry && storageBackendKind === "tauri" && !workspaceRequested) {
        try { entry = await readScopedEntry(source.sourceEntryId) ?? undefined; }
        catch (error) {
          await confirm({ title: "원본을 열 수 없습니다", message: "연결된 원본 파일이 있는지 확인하고 다시 시도해 주세요.", errorDetails: String(error) });
          return;
        }
      }
      if (!entry) {
        await confirm({ title: "원본 이동 불가", message: "원본 항목이 삭제되었거나 찾을 수 없습니다. 생성 당시 출처는 보존되어 있습니다." });
        return;
      }
      let hasSource: boolean;
      try {
        const { hasUniqueStudyAiSource } = await import("./features/study-ai/resolveStudyAiSource");
        hasSource = hasUniqueStudyAiSource(entry, source.sourceQuestionNumber);
      } catch {
        await confirm({ title: "원본을 열 수 없습니다", message: "문항 출처를 확인하는 도구를 불러오지 못했습니다. 다시 시도해 주세요." });
        return;
      }
      if (!hasSource) {
        await confirm({ title: "원문 문항 확인 필요", message: "원문 문항이 없거나 번호가 중복되어 안전하게 이동할 수 없습니다." });
        return;
      }
      if (examSession && !(await closeExamSession())) return;
      const navigated = await appNavigationController.requestNavigation({
        section: entry.entryKind ?? "wrong_answer", entryId: entry.id,
        question: { entryId: entry.id, questionNumber: source.sourceQuestionNumber },
      });
      if (navigated && !workspaceRequested) scopedWork.setEntry(entry);
    }}>
    <ConceptLinkProvider entries={accessibleStudyEntries} preferences={settings.viewPreferences} onOpenEntry={openEntryById} onOpenLearningBlock={openConceptLearningBlock}>
    <StudyAiLauncher scopedCatalog={storageBackendKind === "tauri"} catalogRevision={scopedWork.writeRevision}
        catalogSubjects={subjectOrder} entries={entries} selectedEntryId={selectedId} session={examSession ? hydrateSessionSourceReferences(studyExamSession ?? examSession, generatedExamController.exams) : null} onSaveExam={persistBuilderExam} onStartExam={startBuilderExam} onSettings={() => openSettings("ai")} connection={{ unsupported: !isTauri(), available: isTauri() && Boolean(aiProviderStatus?.available) && !aiProvider.statusLoading && !aiProvider.operationPending, pending: isTauri() && (aiProvider.statusLoading || aiProvider.operationPending), reason: !isTauri() ? "AI 대화는 Windows 설치 앱에서 사용할 수 있습니다. 작성한 내용은 전송되지 않습니다." : aiProvider.statusLoading || aiProvider.operationPending ? "AI 연결 설정을 확인하는 중입니다…" : aiProvider.statusError || aiProviderStatus?.message || "제공자·모델·API 키를 설정한 뒤 대화할 수 있습니다." }} />
    <a className="skip-to-content" href="#app-content" onClick={(event) => { event.preventDefault(); document.getElementById("app-content")?.focus(); }}>본문으로 이동</a>
    <CommandPalette commands={appCommands} execute={executeCommand} />
    {statisticsOpen && !realProtection.unavailable && !realProtection.sessions.length
      && <StudyStatisticsDialog onClose={() => setStatisticsOpen(false)} />}
    <div className={`app app-shell${shell.appSidebarCollapsed ? " app-shell--sidebar-collapsed" : ""}${entryPaneCollapsed ? " app-shell--entry-collapsed" : ""}`}>
      <AppSidebar
        navigationController={appNavigationController}
        activeSection={activeSection}
        entries={entries}
        stats={stats}
        catalogTotal={browsing ? catalogCount : undefined}
        learningStats={learningStats}
        subjects={{ order: subjectOrder, filter: subjectFilter, counts: browsing ? browse.page?.counts ?? {} : subjectCounts, sectionEntryCount: browsing ? catalogCount : sectionEntryCount, move: moveSubject, select: setSubjectFilter }}
        questionBank={{ active: showQuestionBank, total: sqlQuestionBank ? Object.values(sqlQuestionCounts).reduce((sum, count) => sum + count, 0) : questionBankSidebar.total, subjectCounts: sqlQuestionBank ? sqlQuestionCounts : questionBankSidebar.counts }}
        learningHub={{ active: showLearningHub, total: learningHubSidebar.total, subjectCounts: learningHubSidebar.counts }}
        actions={{ openNew: () => requestWorkspaceIntent("new"), openImport: () => requestWorkspaceIntent("import"), openLearningImport: () => requestWorkspaceIntent("lecture"), openExamBuilder: () => requestWorkspaceIntent("builder"), openSettings: () => openSettings(), resumeStudy: () => void resumeRecentStudy(), openStatistics }}
        destination={sidebarDestination}
        shell={{ collapsed: shell.appSidebarCollapsed, overlay: shell.appSidebarOverlay, onCollapsedChange: shell.setAppSidebarCollapsed }}
      />

      <main className="main">
        {storageBackendKind === "isolated-browser" && (
          <div className="storage-mode-notice" role="status">
            브라우저 격리 모드 · 이 창의 데이터는 데스크톱 앱 데이터와 분리됩니다.
          </div>
        )}
        {error && <ErrorNotice message={error} onRetry={() => void refresh()} onDismiss={clearError} />}
        {examCorrectionError && <div role="alert">
          <p>정답 수정 기록을 불러오지 못해 채점 결과가 다를 수 있습니다.</p>
          <button type="button" onClick={() => void refreshExamCorrections()}>다시 시도</button>
          <details><summary>오류 상세 보기</summary><p>{examCorrectionError}</p></details>
        </div>}
        {examSessionsLoadError && (
          <ErrorNotice
            message={examSessionsLoadError}
            onRetry={() => void reloadExamSessions()}
            busy={examSessionsLoading}
          />
        )}
        {examDataRequested && examSessionsLoading && <p className="status-message" role="status">시험 기록을 불러오는 중입니다. 시험 시작과 저장은 잠시 차단됩니다.</p>}
        {availableUpdate && settings.updatePreferences.notificationsEnabled && availableUpdate.latestVersion !== settings.updatePreferences.skippedVersion && availableUpdate.latestVersion !== dismissedUpdateVersion && !examSession && (
          <div className="app-update-banner" role="status">
            <span>새 버전 {availableUpdate.latestVersion}을 사용할 수 있습니다.</span>
            <button type="button" onClick={() => openSettings("updates")}>변경사항</button>
            <button type="button" onClick={() => void updater.installUpdate()}>업데이트</button>
            <button type="button" onClick={() => setDismissedUpdateVersion(availableUpdate.latestVersion)}>나중에</button>
            <button type="button" onClick={() => void patchSettings({ updatePreferences: { ...settings.updatePreferences, skippedVersion: availableUpdate.latestVersion } }).catch(reportPreferenceSaveFailure)}>이번 버전 건너뛰기</button>
          </div>
        )}
        {destination === "section" && <AppToolbar
          activeSection={activeSection}
          search={search}
          setSearch={setSearch}
          sortKey={sortKey}
          setSortKey={setSortKey}
          difficultyScoreFilter={difficultyScoreFilter}
          setDifficultyScoreFilter={setDifficultyScoreFilter}
          listFilter={listFilter}
          setListFilter={setListFilter}
          todayReviewCount={browsing ? (sqlReviewCount?.subject === subjectFilter && sqlReviewCount.version === scopedWork.writeRevision ? sqlReviewCount.count : null) : todayReviewCount}
          todayReviewCountFailed={browsing && sqlReviewCount?.subject === subjectFilter && sqlReviewCount.version === scopedWork.writeRevision && sqlReviewCount.failed}
          onOpenReviewMenu={browsing ? () => {
            const version = scopedWork.writeRevision;
            const request = ++reviewCountRequest.current;
            const update = (count: number | null, failed = false) => {
              if (request === reviewCountRequest.current) {
                setSqlReviewCount({ subject: subjectFilter, version, count, failed });
              }
            };
            void countTodayScopedReview(subjectFilter)
              .then(count => update(count))
              .catch(() => update(null, true));
          } : undefined}
          startReview={(review) => requestWorkspaceIntent({ review })}
          examHistoryCount={selectedIsVisible && selected?.entryKind === "problem_sheet" && !examSession ? (scopedId ? scopedExamHistory.page?.total ?? 0 : selectedExamHistory.length) : 0}
          onOpenExamHistory={() => setExamHistoryOpen(true)}
        />}

        {destination === "section" && activeSection === "problem_sheet" && (
          <div className="problem-sheet-library-actions">
            <strong>시험지</strong>
            <Button type="button" onClick={() => requestWorkspaceIntent("generated")}>생성한 모의고사 열기</Button>
          </div>
        )}

        <div id="app-content" tabIndex={-1} className="content" ref={navigationHistory.scrollRef("main")}>
          {sqlQuestionBank ? (
            <Suspense fallback={<LoadingPlaceholder layout="detail" className="detail-panel" message="문제 은행을 여는 중…" />}>
              <NotebookSqlQuestionBank key={subjectFilter ?? ""} subject={subjectFilter} hideAnswers={settings.viewPreferences.hideAnswers} onCounts={setSqlQuestionCounts} writeRevision={scopedWork.writeRevision} preferences={settings.questionBankPreferences} onPreferencesChange={patchQuestionBankPreferences}
                onOpenImport={() => requestWorkspaceIntent("import")}
                onReview={startScopedReview}
                onOpenWorkspace={(entry, number) => {
                  setResumeScopeId(null);
                  scopedWork.setEntry(entry);
                  void requestNavigation({ section: entry.entryKind, entryId: entry.id, question: { entryId: entry.id, questionNumber: number } });
                }} />
            </Suspense>
          ) : destination !== "section" && loading && !sqlLearningHub && !showLibraryExplorer ? (
            <LoadingPlaceholder layout="detail" className="detail-panel" message="학습 자료를 불러오는 중…" />
          ) : showLibraryExplorer && !workspaceRequested && libraryMetadata.error ? (
            <ErrorNotice message={libraryMetadata.error} onRetry={libraryMetadata.retry} />
          ) : showLibraryExplorer && !workspaceRequested && libraryMetadata.loading ? (
            <LoadingPlaceholder layout="detail" className="detail-panel" message="보관함을 불러오는 중…" />
          ) : showLibraryExplorer ? (
            <Suspense fallback={<LoadingPlaceholder layout="detail" className="detail-panel" message="보관함을 불러오는 중…" />}>
              <LibraryExplorer
                folders={library.folders}
                entries={libraryEntries}
                preferences={settings.libraryPreferences}
                navigation={settings.viewPreferences.libraryNavigation}
                onNavigationChange={(libraryNavigation) => void patchViewPreferences({ libraryNavigation }).catch(reportPreferenceSaveFailure)}
                onOpenEntry={id => void openLibraryEntry(id)}
                onCreateFolder={(parentId) => void libraryActions.createFolder(parentId)}
                onRenameFolder={(folder) => void libraryActions.renameFolder(folder)}
                onMoveFolder={(folder, parentId) => void libraryActions.moveFolder(folder, parentId)}
                onMoveEntries={libraryActions.moveEntries}
                onUpdateEntries={patchEntries}
                onDeleteFolder={(folder) => void libraryActions.deleteFolder(folder)}
              />
            </Suspense>
          ) : showKnowledgeWorkspace ? (
            <Suspense fallback={<LoadingPlaceholder layout="detail" className="detail-panel" message="학습 자료를 불러오는 중…" />}>
            <NotebookKnowledgeWorkspace
              mode={showQuestionBank ? "question-bank" : "learning-hub"}
              entries={accessibleStudyEntries}
              questionBankItems={workspaceQuestionItems}
              questionBankRestriction={questionBankRestriction}
              learningHubTarget={learningHubTarget}
              questionBankPreferences={settings.questionBankPreferences}
              patchQuestionBankPreferences={patchQuestionBankPreferences}
              onQuestionBankPreferenceExitError={reportQuestionBankPreferenceExitError}
              registerQuestionBankPreferenceFlush={registerQuestionBankPreferenceFlush}
              patchEntry={sqlLearningHub ? patchLearningEntry : patchEntry}
              learningCatalog={sqlLearningHub ? { subject: subjectFilter, revision: scopedWork.writeRevision + learningWrites, onCounts: setLearningCounts } : undefined}
              onScopedReview={startScopedReview}
              openCandidateReview={(id) => {
                if (!sqlLearningHub) { setLearningCandidateEntryId(id); return; }
                void readScopedEntry(id).then(entry => {
                  if (!entry) throw new Error("학습 후보 시험지를 찾을 수 없습니다.");
                  setScopedLearningCandidate(entry);
                  setLearningCandidateEntryId(id);
                }).catch(error => confirm({ title: "학습 후보를 열지 못했습니다", message: "학습 후보 목록을 새로 고친 뒤 문항을 다시 선택해 주세요.", errorDetails: String(error) }));
              }}
              aiProviderStatus={aiProviderStatus}
              onOpenAiSettings={() => openSettings("gpt-mcp")}
              onOpenImport={sqlLearningHub ? () => requestWorkspaceIntent("import") : actions.openImport}
              onRegisterScrollContainer={navigationHistory.registerScrollRestoration}
              onStartReview={(items) => actions.startSelectionReview(items.map((item) => {
                const itemEntry = entries.find((entry) => entry.id === item.entryId);
                return itemEntry?.entryKind === "problem_sheet"
                  ? { kind: "sheet-question" as const, entry: itemEntry, questionNumber: item.questionNumber }
                  : itemEntry ? { kind: "entry" as const, entry: itemEntry } : null;
              }).filter((item): item is { kind: "entry"; entry: typeof entries[number] } | { kind: "sheet-question"; entry: typeof entries[number]; questionNumber: string } => Boolean(item)))}
              knowledgeGraph={{ ...knowledgeGraph, refresh: actions.retryRestoreReload }}
              subjectFilter={subjectFilter}
              openEntry={(entry, questionNumber) => void requestNavigation({
                  section: entry.entryKind,
                  entryId: entry.id,
                  question: questionNumber ? { entryId: entry.id, questionNumber } : undefined,
                }).then(allowed => { if (allowed && sqlLearningHub && !workspaceRequested) scopedWork.setEntry(entry); })}
            />
            </Suspense>
          ) : <>
          {(browsing || loading || hasActiveSectionEntries || activeSection === "concept") && <EntryListPane
            activeSection={activeSection}
            loading={loading}
            catalog={browsing ? { page: browse.page, error: browse.error, loadingMore: browse.loadingMore, onMore: () => void browse.loadMore(), retry: browse.retry } : undefined}
            entries={entries}
            filtered={filtered}
            viewKey={JSON.stringify([search, subjectFilter, listFilter, sortKey, difficultyScoreFilter])}
            selectedId={selectedId}
            setSelectedId={setSelectedId}
            onSelectEntry={(entryId) => void requestNavigation({ entryId })}
            quickConceptSubject={actions.quickConceptSubject}
            onQuickConceptCreate={actions.handleQuickConceptCreate}
            onOpenImportantQuestion={openImportantQuestion}
            onStartImportantReview={() => actions.startReview("important")}
            onAddSupplemental={actions.openSupplementalImport}
            onManageSupplemental={actions.openSupplementalManager}
            onEditEntry={actions.openEditEntry}
            onDeleteEntry={(entryId) => void actions.deleteEntryById(entryId)}
            onLinkLearningEntry={actions.openLearningEntryLink}
            collapsed={entryPaneCollapsed}
            width={shell.entryPaneWidth}
            onCollapsedChange={handleEntryPaneCollapsedChange}
            onWidthChange={shell.setEntryPaneWidth}
            libraryPreferences={settings.libraryPreferences}
            onUpdateEntry={(entryId, patch) => patchEntry(entryId, patch)}
          />}

          {examSession ? (
            <Suspense fallback={<LoadingPlaceholder layout="detail" className="detail-panel" message="시험을 여는 중…" />}>
            <ExamSessionOverlay
              session={applyExamCorrections(hydrateSessionSourceReferences(studyExamSession ?? examSession, generatedExamController.exams), examCorrections)}
              generated={Boolean(activeGeneratedExam)}
              hideAnswers={settings.viewPreferences.hideAnswers}
              examPreferences={settings.examPreferences}
              onOpenSettings={(tab) => openSettings(tab ?? "exam")}
              chatGptPreferences={settings.chatGptMcpPreferences}
              onChatGptPreferencesChange={(patch) => patchChatGptMcpPreferences(patch)}
              onSyncChatGptContext={syncExamChatGptContext}
              onOpenChatGptSettings={() => openSettings("chatgpt")}
              onCheckLocalMcp={async () => {
                const status = await mcpBridge.testConnection();
                if (status.status !== "listening" && status.status !== "connected") {
                  throw new Error("로컬 MCP 브리지 연결 테스트에 실패했습니다.");
                }
              }}
              remoteMcpConfigured={Boolean(settings.chatGptMcpPreferences.remoteBaseUrl)}
              onChange={setExamSession}
              onUpdateSession={updateExamSession}
              onSubmittingChange={setExamSubmitting}
              onSubmit={handleExamSubmit}
              onClose={closeExamSession}
              onStartReview={(questionNumbers) => { if (selected) { setScopedReviewRequested(true); actions.startSelectionReview(questionNumbers.map((questionNumber) => ({ kind: "sheet-question" as const, entry: selected, questionNumber }))); } }}
              submitting={examSubmitting}
              saving={examSaving}
              saveError={examSaveError}
              onRetrySave={() => {
                const current = examSessionRef.current;
                if (current) void flushExamSessionSave(current);
              }}
            />
            </Suspense>
          ) : browsing && selectedId && readerEntryId === selectedId && scopedId !== selectedId ? (
            <Suspense fallback={<LoadingPlaceholder layout="detail" className="detail-panel" message="자료를 여는 중…" />}>
              <NotebookEntryReader key={selectedId} entryId={selectedId} hideAnswers={settings.viewPreferences.hideAnswers} onOpenWorkspace={entry => { if (entry) { setResumeScopeId(null); scopedWork.setEntry(entry); } }} />
            </Suspense>
          ) : browsing && selectedId && resumeScopeId === selectedId ? (
            <section className="detail-panel empty-state" aria-label="실전 시험 기록">
              {examSessionsLoading ? <p role="status">이 시험지의 풀이 기록을 불러오는 중…</p> : examSessionsLoadError ? <p role="alert">{examSessionsLoadError}</p> : (
                savedExamSessions.find(item => item.entryId === selectedId && item.mode === "real" && item.status === "in_progress")
                  ? <Button type="button" variant="primary" onClick={() => {
                    const session = savedExamSessions.find(item => item.entryId === selectedId && item.mode === "real" && item.status === "in_progress");
                    if (session) setExamSession(session);
                  }}>실전 이어서</Button>
                  : <p role="status">이 시험지에 이어 풀 실전 시험이 없습니다.</p>
              )}
              <Button type="button" onClick={() => setResumeScopeId(null)}>자료 미리보기로 돌아가기</Button>
            </section>
          ) : browsing && (!selectedId || scopedId !== selectedId) ? (
            <section className="detail-panel empty-state catalog-preview">
              {browse.preview && <h2>{browse.preview.title}</h2>}
              {browse.preview?.question != null
                ? <p className="catalog-question-preview">{browse.preview.question}</p>
                : <p>{browse.preview ? "실전 시험이 진행 중인 동안에는 문제 미리보기가 제한됩니다. 자료를 열어 이용 가능 여부를 확인할 수 있습니다."
                  : selectedId ? (browse.preview === undefined ? "선택한 자료를 불러오는 중…" : "미리보기를 불러오지 못했습니다. 자세히 열어 자료를 확인하세요.")
                  : catalogCount ? "왼쪽 목록에서 자료를 선택하세요." : "목록에 자료가 표시됩니다."}</p>}
              {(selectedId || browse.error) && <Button type="button" variant="primary" onClick={() => {
                if (selectedId && browse.preview?.question != null) setReaderEntryId(selectedId);
                else if (selectedId) { scopedWork.setEntry(null); setResumeScopeId(selectedId); }
                else browse.retry();
              }}>{selectedId ? "자세히 열기" : "다시 불러오기"}</Button>}
              {!selectedId && !browse.error && browse.page?.total === 0 && !search.trim() && listFilter === "all" && difficultyScoreFilter === "all" && (catalogCount > 0
                ? <Button type="button" onClick={() => setSubjectFilter(null)}>전체 과목 보기</Button>
                : <Button type="button" variant="primary" onClick={() => requestWorkspaceIntent(
                    activeSection === "problem_sheet" ? "import" : activeSection === "lecture" ? "lecture" : "new"
                  )}>{activeSection === "problem_sheet" ? "시험지 가져오기" : newEntryLabel(activeSection)}</Button>)}
            </section>
          ) : selected && selectedIsVisible ? (
            <>
              {examHistoryOpen && <ExamHistoryDialog
                key={selected.id}
                scopedEntryId={scopedId}
                history={scopedExamHistory}
                sessions={selectedExamHistory}
                onClose={() => setExamHistoryOpen(false)}
                onSelect={result => { setExamHistoryOpen(false); setExamSession(result); }}
              />}
              {realProtection.unavailable || realProtection.sourceIds.has(selected.id) ? <section className="empty-state" role="status">
                <h2>{selected.title}</h2>
                <p>{realProtection.unavailable ? "시험 기록 또는 원본 출처를 확인하지 못해 학습·해설·공유를 잠시 차단했습니다. 다시 불러온 뒤에도 안내가 남으면 미제출 실전 시험의 원본 연결을 확인해 주세요." : "진행 중 실전 시험의 자료입니다. 제출 후 학습·해설·공유를 사용할 수 있습니다. 시험을 닫아도 보호는 유지됩니다."}</p>
                {realProtection.unavailable ? <>
                  <button type="button" disabled={protectionRecovery.loading || protectionRecovery.retrying} onClick={() => void protectionRecovery.retry()}>{protectionRecovery.loading || protectionRecovery.retrying ? "시험 기록·출처 확인 중…" : "시험 기록·출처 다시 불러오기"}</button>
                  {protectionRecovery.retryError && <p role="alert">{protectionRecovery.retryError}</p>}
                </> : null}
                {realProtection.sessions.filter(item => realProtection.unavailable || item.entryId === selected.id || item.questions.some(question => question.sourceEntryId === selected.id || question.sourceReference?.sourceEntryId === selected.id)).map(item => <button key={item.id} type="button" onClick={() => { const latest = savedExamSessions.find(saved => saved.id === item.id); if (latest) setExamSession(latest); }}>실전 이어서 · {item.title}</button>)}
              </section> : <Suspense fallback={<LoadingPlaceholder layout="detail" className="detail-panel" message="자료를 여는 중…" />}><EntryDetail
              key={readingResume?.position.entryId === selected.id ? `resume-${readingResume.requestId}` : "entry"}
              resumeReading={readingResume?.position.entryId === selected.id ? readingResume.position : undefined}
              entry={selected}
              examStartError={examStartError?.entryId === selected.id ? examStartError.message : undefined}
              presentationEntry={studySelected}
              onStartExam={selected.entryKind === "problem_sheet" ? () => {
                openExamSession(selected, { mode: "practice", resumable: selectedPracticeSession });
              } : undefined}
              onStartRealExam={selected.entryKind === "problem_sheet" ? () => {
                realExamStart.open(selected);
              } : undefined}
              onStartReview={() => { setScopedReviewRequested(true); actions.startSelectionReview([{ kind: "entry", entry: selected }]); }}
              startExamLabel={selectedPracticeSession ? "이어서 풀기" : "문제 풀기"}
              startRealExamLabel={selectedRealSession ? "실전 이어서" : "실전 모드"}
              onEdit={actions.openEdit}
              onQuickGptSolution={
                selected.entryKind !== "concept"
                  ? actions.openQuickGptSolution
                  : undefined
              }
              onDelete={actions.handleDelete}
              onToggleMastered={() => toggleMastered(selected.id)}
              onToggleDifficult={() => toggleDifficult(selected.id)}
              onAnnotationsChange={(annotations) =>
                patchEntry(selected.id, { annotations })
              }
              onChecklistChange={(checklist) =>
                patchEntry(selected.id, { checklist })
              }
              onWikiLinkClick={handleWikiLinkClick}
              existingTargets={linkableTargets}
              allEntries={entries}
              onOpenEntry={openEntryById}
              onOpenQuestionTarget={openImportantQuestion}
              examSession={savedExamSessions.find((item) => item.entryId === selected.id) ?? null}
              examPrintPreferences={settings.examPrintPreferences}
              examPreferences={settings.examPreferences}
              onExamPrintPreferencesChange={(patch) => void patchExamPrintPreferences(patch).catch(reportPreferenceSaveFailure)}
              onSyncExportContext={async (payload) => {
                assertRealExamSourcesAllowed([selected.id]);
                const context: McpExportContext = {
                  entryId: selected.id,
                  sessionId: savedExamSessions.find((item) => item.entryId === selected.id)?.id ?? null,
                  scope: payload.scope,
                  questionNumbers: payload.questionNumbers,
                  submitted: payload.submitted,
                  shareOptions: payload.shareOptions,
                  updatedAt: new Date().toISOString(),
                  generatedExamId: activeGeneratedExam?.id ?? null,
                  includeSourceReferences: false,
                };
                await syncMcpBridgeExportContext(context);
              }}
              onReview={actions.handleReview}
              onQuickMemo={actions.handleQuickMemo}
              onLearningBlocksChange={actions.handleLearningBlocksChange}
              onImportLecture={() => actions.setShowLearningImportModal(true)}
              onSaveSolutionHotspots={hotspots => patchEntry(selected.id, { questionSolutionHotspots: hotspots })}
              onQuestionTextChange={(entry, text) =>
                patchEntry(entry.id, { question: text })
              }
              onStructuredQuestionsChange={(entry, questions) =>
                patchEntry(entry.id, {
                  structuredQuestions: questions,
                  question: renderStructuredQuestionsCompatibilityText(questions),
                  questionContentSegments: Object.fromEntries(
                    questions.map((question) => [question.questionNumber, question.contentSegments]),
                  ),
                })
              }
              onTitleChange={(entry, title) =>
                patchEntry(entry.id, { title })
              }
              onSaveAssessmentRecovery={patch => patchEntry(selected.id, patch)}
              onExamRegraded={refreshExamCorrections}
              onQuestionMetaChange={(entry, nextQuestionMeta) =>
                patchEntry(entry.id, (current) => ({
                  questionMeta: typeof nextQuestionMeta === "function"
                    ? nextQuestionMeta(current.questionMeta ?? [])
                    : nextQuestionMeta,
                }))
              }
              {...questionRenderPersistence}
              initialQuestionTarget={
                questionTarget?.entryId === selected.id ? questionTarget : null
              }
              onInitialQuestionTargetConsumed={handleQuestionTargetConsumed}
              viewPreferences={settings.viewPreferences}
              onViewPreferencesChange={(patch) => void patchViewPreferences(patch).catch(reportPreferenceSaveFailure)}
              onOpenSettings={(tab) => openSettings(tab ?? "view")}
              aiProviderStatus={aiProviderStatus}
              chatGptPreferences={settings.chatGptMcpPreferences}
              onChatGptPreferencesChange={(patch) => patchChatGptMcpPreferences(patch)}
              onOpenChatGptSettings={() => openSettings("chatgpt")}
              onCheckLocalMcp={async () => {
                const status = await mcpBridge.testConnection();
                if (status.status !== "listening" && status.status !== "connected") {
                  throw new Error("로컬 MCP 브리지 연결 테스트에 실패했습니다.");
                }
              }}
              remoteMcpConfigured={Boolean(settings.chatGptMcpPreferences.remoteBaseUrl)}
              questionBankItems={studyQuestionItems}
              onSimilarQuestionLinksChange={(entry, links) => patchEntry(entry.id, { similarQuestionLinks: links })}
               onApplyGptSolutionRoundtrip={(entry, patch) => patchEntry(entry.id, patch)}
               gptSolutionDraftStore={gptSolutionDrafts}
             /></Suspense>}
            </>
          ) : (
            <div className="detail-panel empty-state">
              <span className="icon" aria-hidden="true">
                {activeSection === "concept" ? <BookOpen /> : activeSection === "problem_sheet" ? <FileText />
                  : activeSection === "lecture" ? <GraduationCap /> : <NotebookPen />}
              </span>
              <p>
                {selected
                  ? "선택한 항목이 현재 검색 또는 필터에 포함되지 않습니다. 검색어나 필터를 조정하면 다시 표시됩니다."
                  : hasActiveSectionEntries ? `왼쪽 목록에서 ${entryKindWithParticle(activeSection, "object")} 선택하세요.` : `아직 등록된 ${entryKindWithParticle(activeSection, "subject")} 없습니다.`}
                {!selected && !hasActiveSectionEntries && <><br />{activeSection === "problem_sheet" ? "파일·ZIP을 가져오거나 직접 입력해 시작하세요." : "첫 자료를 추가해 학습을 시작하세요."}</>}
              </p>
              {hasActiveSectionEntries && filtered.length === 0 && <Button type="button" variant="primary" onClick={() => { setSearch(""); setSubjectFilter(null); setListFilter("all"); setDifficultyScoreFilter("all"); }}>검색·필터 초기화</Button>}
              {!selected && !(hasActiveSectionEntries && filtered.length === 0) && (activeSection === "problem_sheet" ? (
                <Button type="button" variant="primary" onClick={() => actions.openImport()}>{hasActiveSectionEntries ? "새 시험지 가져오기" : "첫 시험지 가져오기"}</Button>
              ) : activeSection === "lecture" ? (
                <Button type="button" variant="primary" onClick={() => actions.setShowLearningImportModal(true)}>{hasActiveSectionEntries ? "새 특강 가져오기" : "첫 특강 가져오기"}</Button>
              ) : activeSection === "concept" ? (
                <Button type="button" variant="primary" onClick={() => actions.openNew()}>{hasActiveSectionEntries ? "새 개념 만들기" : "첫 개념 만들기"}</Button>
              ) : (
                <Button type="button" variant="primary" onClick={() => actions.openNew()}>{hasActiveSectionEntries ? "새 오답 추가" : "첫 오답 추가"}</Button>
              ))}
            </div>
          )}
          </>}
        </div>
      </main>

      {learningCandidateEntryId && (() => {
        const candidateEntry = scopedLearningCandidate?.id === learningCandidateEntryId ? scopedLearningCandidate : entries.find((entry) => entry.id === learningCandidateEntryId);
        if (!candidateEntry) return null;
        return <LearningCandidateReviewModal
          entry={candidateEntry}
          onClose={() => { setScopedLearningCandidate(null); setLearningCandidateEntryId(null); }}
          onSave={(blocks) => patchLearningEntry(candidateEntry.id, (current) => ({
            learningBlocks: appendUniqueLearningBlocks(current.learningBlocks ?? [], blocks),
          }))}
        />;
      })()}

      {hasOpenedWorkspaceModal && (
        <Suspense fallback={<LoadingPlaceholder layout="detail" message="작업 화면을 불러오는 중…" />}>
          <AppModals
            modalController={modalController}
            workspaceActions={{ registerDraftFlush: registerWorkspaceDraftFlush }}
            form={{ transitionRef: entryTransition, show: actions.showForm, editingEntry: actions.editingEntry, handleSave: async (data, removedImages) => {
              await actions.handleSave(data, removedImages);
              notify({ message: "자료를 저장했습니다.", tone: "success" });
            }, close: actions.closeForm, activeSection, prefilledTitle: actions.prefilledTitle, importedInitialData: actions.importedInitialData }}
            settings={{ value: settings, saveTemplate: actions.saveTemplate, aiProviderStatus, setLastImportTemplate, savePromptTemplate: actions.savePromptTemplate, open: openSettings }}
            importFlow={{ show: actions.showImportModal, mode: actions.importMode, solutionSourceEntry: actions.solutionSourceEntry, fallbackSubject: actions.importFallbackSubject, close: actions.closeImportModal, apply: actions.handleImportApply, applyEntries: actions.handleImportedEntriesApply, cancelPending: scopedWrites ? scopedWork.cancelUncommittedImport : cancelUncommittedImport }}
            learningImport={{ show: actions.showLearningImportModal, setShow: actions.setShowLearningImportModal, apply: actions.handleLearningImportApply }}
            review={{
              mode: actions.reviewMode,
              seed: studyReviewSeed,
              setMode: actions.setReviewMode,
              handle: actions.handleReview,
              session: resumableReviewSession,
              saveSession: saveReviewSession,
            }}
            navigation={{ setActiveSection, setSelectedId, handleWikiLinkClick, existingTargets: linkableTargets }}
            supplemental={{ target: (() => {
              if (!actions.supplementalTarget) return null;
              const entry = entries.find((item) => item.id === actions.supplementalTarget?.entryId);
              return entry ? { entry, mode: actions.supplementalTarget.mode } : null;
            })(), closeImport: actions.closeSupplementalImport, applyMerge: actions.applySupplementalMerge, managerEntry: actions.supplementalManagerEntryId ? entries.find((entry) => entry.id === actions.supplementalManagerEntryId) ?? null : null, closeManager: actions.closeSupplementalManager, rename: actions.renameSupplementalResource, remove: actions.deleteSupplementalResource, linkTarget: actions.supplementalLinkEntryId ? entries.find((entry) => entry.id === actions.supplementalLinkEntryId) ?? null : null, linkCandidates: entries.filter((entry) => entry.entryKind === "lecture" || entry.entryKind === "concept"), closeLink: actions.closeLearningEntryLink, link: actions.linkLearningEntry }}
          />
        </Suspense>
      )}
      <NotificationRegion>{pendingDeletions.latestUndoable && (
        <Snackbar actionLabel="실행 취소" onAction={() => pendingDeletions.undo(pendingDeletions.latestUndoable!)}>
          {`"${pendingDeletions.latestUndoable.entry.title || "항목"}"을(를) 삭제했습니다.`}
        </Snackbar>
      )}
      {pendingDeletions.error && (
        <Snackbar actionLabel="다시 시도" onAction={() => pendingDeletions.finalizeExpired()}>
          삭제 항목 정리를 완료하지 못했습니다.
        </Snackbar>
      )}
      </NotificationRegion>
      {showExamBuilder && (
        <ExamBuilderWizard
          entries={entries}
          scopedCatalog={scopedBuilder}
          catalogSubjects={storageBackendKind === "tauri" ? subjectOrder : undefined}
          onClose={() => setShowExamBuilder(false)}
          onSave={persistBuilderExam}
          onStart={async (exam) => {
            await startBuilderExam(exam);
            setShowExamBuilder(false);
          }}
        />
      )}
      {showGeneratedExams && <GeneratedExamsDialog
        onCreate={() => setShowExamBuilder(true)}
        open={showGeneratedExams}
        closing={generatedExamController.closing}
        closeError={generatedExamController.closeError}
        loading={generatedExamController.loading}
        loadError={generatedExamController.loadError}
        saving={generatedExamController.saving}
        saveError={generatedExamController.error}
        retryableError={generatedExamController.retryableError}
        hasRetryableChange={generatedExamController.hasRetryableChange}
        exams={generatedExamController.exams}
        onClose={generatedExamController.closeList}
        onReload={async () => { await generatedExamController.reload(); }}
        onRetry={generatedExamController.retry}
        onDiscardFailure={generatedExamController.discardFailedChange}
        onOpen={generatedExamController.openExam}
        protectedExamIds={realProtection.sourceIds}
        protectionUnavailable={realProtection.unavailable}
        onConfirmAnswer={async (exam, position) => {
          assertRealExamSourcesAllowed([`generated:${exam.id}`, ...exam.questions.map(question => question.source.sourceEntryId)]);
          const matches = exam.questions.filter(question => question.position === position);
          if (matches.length !== 1) throw new Error("확인할 문항을 고유하게 찾지 못했습니다.");
          const target = matches[0];
          const answer = target.snapshot.solutionAnswer;
          if (!answer || !needsAssessmentConfirmation(answer)) throw new Error("이 문항은 정답 확인이 필요하지 않거나 저장된 답을 찾을 수 없습니다.");
          const confirmed = confirmAssessmentAnswer(answer);
          const updated: GeneratedExam = {
            ...exam,
            updatedAt: new Date().toISOString(),
            questions: exam.questions.map(question => question.position === position
              ? { ...question, snapshot: { ...question.snapshot, solutionAnswer: confirmed, correctAnswer: confirmed.answer } }
              : question),
          };
          await generatedExamController.persist(updated);
        }}
        onDelete={async (id) => {
          const exam = generatedExamController.exams.find((item) => item.id === id);
          if (!exam) return;
          const confirmed = await confirm({
            title: "모의고사 삭제",
            message: `"${exam.title}"을(를) 삭제할까요? 저장된 문제 세트가 제거됩니다.`,
            confirmLabel: "삭제",
            variant: "destructive",
          });
          if (confirmed) await generatedExamController.remove(id);
        }}
        onPrint={async exam => { assertRealExamSourcesAllowed([`generated:${exam.id}`, ...exam.questions.map(question => question.source.sourceEntryId)]); await generatedExamController.print(exam); }}
      />}
      {showSettings && (
        <SettingsModal
          initialTab={settingsInitialTab}
          returnFocusFallback={getSettingsReturnTarget}
          dataActions={{
            integrityReport: actions.integrityReport,
            backup: actions.handleBackup,
            restore: actions.handleRestore,
            restoreReloadPending: actions.restoreReloadPending,
            retryRestoreReload: actions.retryRestoreReload,
            runIntegrity: actions.runIntegrity,
            cleanupOrphans: actions.handleCleanupOrphans,
          }}
          updateActions={{
            state: updater.state,
            check: async () => { await updater.checkForUpdate({ ignoreSkipped: true }); },
            install: async () => { await updater.installUpdate(); },
            restart: async () => { await updater.restart(); },
            openReleasePage: () => openExternalUrl(GITHUB_RELEASES_URL),
          }}
          onReplayOnboarding={() => { setShowSettings(false); setOnboardingOpen(true); }}
          onClose={() => {
            setShowSettings(false);
            setSettingsInitialTab(undefined);
          }}
        />
      )}
      {realExamStart.dialogProps.entry && <RealExamStartDialog {...realExamStart.dialogProps} />}
      <Dialog open={Boolean(closeFlushError)} onClose={clearCloseFlushError} title="일부 변경을 저장하지 못했습니다" closeDisabled={closeFlushSaving} busy={closeFlushSaving} footer={
        <div className="dialog-actions">
          <Button type="button" onClick={clearCloseFlushError} disabled={closeFlushSaving}>종료 취소</Button>
          <Button type="button" variant="danger" onClick={() => void closeWithoutSaving(true)} disabled={closeFlushSaving}>저장하지 않고 종료</Button>
          <Button type="button" variant="primary" onClick={() => void retryClose.current?.()} disabled={closeFlushSaving}>다시 저장 후 종료</Button>
        </div>
      }>
        <p>{closeFlushError}</p>
        <p className="form-hint">아직 종료하지 않았습니다. 다시 저장하거나 앱으로 돌아갈 수 있습니다. ‘저장하지 않고 종료’를 선택하면 미저장 변경이 사라질 수 있으며, 추가 확인 없이 종료합니다.</p>
      </Dialog>
      {(onboardingOpen || showFirstRunTour) && (
        <Suspense fallback={null}>
          <OnboardingTour
            open={onboardingOpen || showFirstRunTour}
            onDismiss={dismissOnboarding}
            onStartNew={(dontShowAgain) => {
              dismissOnboarding(dontShowAgain);
              requestWorkspaceIntent("new");
            }}
            onImport={(dontShowAgain) => {
              dismissOnboarding(dontShowAgain);
              requestWorkspaceIntent("import");
            }}
            onOpenQuestionBank={(dontShowAgain) => {
              dismissOnboarding(dontShowAgain);
              void appNavigationController.openQuestionBank();
            }}
          />
        </Suspense>
      )}
    </div>
    </ConceptLinkProvider>
    </SourceNavigationContext.Provider>
  );
}

/**
 * App component wrapped with SettingsProvider for context-based settings management
 */
export default function App() {
  return (
    <NotificationProvider>
      <SettingsProvider>
        <AppContent />
      </SettingsProvider>
    </NotificationProvider>
  );
}
