import { AssessmentRecovery } from "./AssessmentRecovery";
import type { EntryPatch } from "../../../hooks/useEntries";
import { saveRecentStudyPosition, type RecentStudyPosition } from "../../../utils/recentStudyPosition";
import { entryQuestionNavigation } from "../hooks/entryQuestionNavigation";
import type { PersistQuestionRenderInput, UpdateQuestionRenderInput } from "../hooks/useQuestionRenderPersistence";
import { useEntryDetailSearch } from "../hooks/useEntryDetailSearch";
import { useEntryDetailReview, type EntryDetailReviewQueue } from "../hooks/useEntryDetailReview";
import EntryDetailExportDialogs from "./EntryDetailExportDialogs";
import { useEntryDetailEdits } from "../hooks/useEntryDetailEdits";
import { useEntryAssessmentConfirmation } from "./useEntryAssessmentConfirmation";
import { useEntryDetailViewPreferences } from "../hooks/useEntryDetailViewPreferences";
import { EntryAnswerKey, EntryAnswerToolbar } from "./EntryAnswerKey";
import { getScrollBehavior } from "../../../shared/ui/motion";
import { Button } from "../../../shared/ui/Button";
import QuestionMoveStatus from "../../../components/QuestionMoveStatus";
import { getEntryTitle } from "../../../utils/entry";
import { publishStudySelection } from "../../study-ai/activeSelection";
import { getEntryCanonicalAnnotationContext } from "../../../utils/canonicalAnnotations";
import { solutionQuestionKey } from "../../solutions/solutionModel";
import OriginalDocumentControls from "../../solutions/OriginalDocumentControls";
import OriginalPageStudyView from "../../solutions/OriginalPageStudyView";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { ChevronDown, ChevronUp, Search, X, Highlighter, Underline, Eraser } from "lucide-react";
import type {
  AiProviderStatus,
  Annotation,
  AnnotationTool,
  ChatGptMcpPreferences,
  ChecklistItem,
  ExamPreferences,
  ExamPrintPreferences,
  ExamSession,
  ExportScopeMode,
  ProblemSheetDisplayMode,
  QuestionMeta,
  ReviewResult,
  ViewPreferences,
  WrongAnswerEntry,
} from "../../../types";
import type { ExportHubView } from "../../../features/export/types";
import type { SettingsTab } from "../../../components/SettingsModal";
import { hasExplanationContent } from "../../../utils/entry";
import { getRelatedEntries } from "../../../utils/concepts";
import { buildConceptAnalytics } from "../../../utils/conceptAnalytics";
import { buildLearningBlocksFromEntry } from "../../../utils/learningContent";
import { recommendedStrategyForAnalysis } from "../../../utils/mistakeAnalysis";
import { getNextStudyAction, type NextStudyActionId } from "../../../utils/nextStudyAction";
import { parseQuestionText, type QuestionBlock } from "../../../utils/textLayout";
import { getEntryQuestions, resolvedQuestionToBlock } from "../../../utils/entryQuestions";
import { resolveGeneratedWrongAnswerContent } from "../../../utils/generatedWrongAnswerContent";
import { detectSuspiciousTextSegments } from "../../../utils/suspiciousText";
import { getQuestionMetaForBlock, normalizeQuestionNumber } from "../../../utils/questionMeta";
import AnnotatableQuestion from "../../../components/AnnotatableQuestion";
import FocusedQuestionView from "../../../components/FocusedQuestionView";
import CollapsibleSection from "../../../components/CollapsibleSection";
import ContentBlock from "../../../components/ContentBlock";
import ScrollToTopButton from "../../../components/ScrollToTopButton";
import { LinkifiedText } from "../../../utils/wikiLinks";
import LearningContentPanel from "../../../components/LearningContentPanel";
import SolutionBookView from "../../../components/SolutionBookView";
import StudyAnalysisView from "../../../components/StudyAnalysisView";
import StudyPaperView from "../../../components/StudyPaperView";
import StudyFlowStrip from "../../../components/StudyFlowStrip";
import StudyZoomViewport, { getQuestionZoomStorageKey } from "../../../components/StudyZoomViewport";
import QuestionTheaterView from "../../../components/QuestionTheaterView";
import { resolveQuestionFigures } from "../../../utils/questionAssets";
import LectureReaderView from "../../../components/LectureReaderView";
import EntryQuestionGptHelp, { type SyncEntryExportContext } from "./EntryQuestionGptHelp";
import type { GptSolutionRoundtripDraftStore } from "../../../hooks/useGptSolutionRoundtripDrafts";
import Tabs from "../../../shared/ui/Tabs";
import QuickViewSettingsMenu from "../../../components/QuickViewSettingsMenu";
import Toast from "../../../shared/ui/Toast";
import Menu from "../../../shared/ui/Menu";
import SimilarQuestionLinksPanel from "../../../features/question-bank/components/SimilarQuestionLinksPanel";
import type { QuestionBankItem } from "../../../features/question-bank/model/questionBankTypes";
import {
  ConceptChecklistSection,
  ConceptConnectionsSection,
  EntryImportAuditSection,
  EntryMistakeAnalysisSection,
} from "../../../components/EntryDetailSections";
import FocusedAnswerPanel from "./FocusedAnswerPanel";
import FocusedNotesPanel from "./FocusedNotesPanel";
import FocusedStudyHints from "./FocusedStudyHints";
import { EntryDetailProvider } from "./EntryDetailContext";
import {
  ProblemSheetHeader,
  QuestionWorkspace,
  ReviewExportDialogs,
  SecondaryStudyViews,
} from "./EntryDetailAreas";
import EntryDetailReviewDialogs from "./EntryDetailReviewDialogs";
import EntryDetailStudyControls from "./EntryDetailStudyControls";
import EntryDetailViewHelpDialog from "./EntryDetailViewHelpDialog";

interface EntryDetailProps {
  entry: WrongAnswerEntry;
  /** Read-only legacy passage recovery; editing and persistence still use entry. */
  presentationEntry?: WrongAnswerEntry;
  onSaveSolutionHotspots?: (hotspots: NonNullable<WrongAnswerEntry["questionSolutionHotspots"]>) => Promise<void>;
  onEdit: () => void;
  onDelete?: () => void;
  onToggleMastered: () => Promise<void>;
  onToggleDifficult: () => Promise<void>;
  onAnnotationsChange: (annotations: Annotation[]) => Promise<void>;
  onChecklistChange?: (checklist: ChecklistItem[]) => Promise<void>;
  onWikiLinkClick: (target: string) => void;
  existingTargets: Set<string>;
  allEntries?: WrongAnswerEntry[];
  onOpenEntry?: (entryId: string) => void;
  onOpenQuestionTarget?: (entryId: string, questionNumber: string) => void;
  onQuickGptSolution?: () => void;
  onOpenPrint?: () => void;
  examStartError?: string;
  onStartExam?: () => void;
  onStartRealExam?: () => void;
  onStartReview?: (entry: WrongAnswerEntry) => void;
  startExamLabel?: string;
  startRealExamLabel?: string;
  examSession?: ExamSession | null;
  examPrintPreferences?: ExamPrintPreferences;
  onExamPrintPreferencesChange?: (patch: Partial<ExamPrintPreferences>) => Promise<void> | void;
  onSyncExportContext?: SyncEntryExportContext;
  onReview?: (entry: WrongAnswerEntry, result: ReviewResult) => Promise<void>;
  onQuickMemo?: (entry: WrongAnswerEntry, text: string) => Promise<void>;
  onLearningBlocksChange?: (entry: WrongAnswerEntry, blocks: WrongAnswerEntry["learningBlocks"]) => Promise<void>;
  onImportLecture?: () => void;
  onQuestionTextChange?: (entry: WrongAnswerEntry, text: string) => Promise<void>;
  onStructuredQuestionsChange?: (entry: WrongAnswerEntry, questions: NonNullable<WrongAnswerEntry["structuredQuestions"]>) => Promise<void>;
  onTitleChange?: (entry: WrongAnswerEntry, title: string) => Promise<void>;
  onSaveAssessmentRecovery?: (patch: EntryPatch) => Promise<void>;
  onExamRegraded?: () => void;
  onQuestionMetaChange?: (
    entry: WrongAnswerEntry,
    questionMeta: QuestionMeta[] | ((current: QuestionMeta[]) => QuestionMeta[]),
  ) => Promise<void>;
  resumeReading?: RecentStudyPosition;
  initialQuestionTarget?: { questionNumber: string; requestId: number } | null;
  onInitialQuestionTargetConsumed?: (
    requestId: number,
    result: "opened" | "not-found",
  ) => void;
  viewPreferences?: ViewPreferences;
  examPreferences?: ExamPreferences;
  onViewPreferencesChange?: (patch: Partial<ViewPreferences>) => void;
  onOpenSettings?: (tab?: SettingsTab) => void;
  aiProviderStatus?: AiProviderStatus | null;
  chatGptPreferences?: ChatGptMcpPreferences;
  onChatGptPreferencesChange?: (patch: Partial<ChatGptMcpPreferences>) => Promise<void> | void;
  onOpenChatGptSettings?: () => void;
  onCheckLocalMcp?: () => Promise<void>;
  remoteMcpConfigured?: boolean;
  questionBankItems?: QuestionBankItem[];
  onSimilarQuestionLinksChange?: (entry: WrongAnswerEntry, links: WrongAnswerEntry["similarQuestionLinks"]) => Promise<void>;
  onApplyGptSolutionRoundtrip?: (entry: WrongAnswerEntry, patch: Pick<WrongAnswerEntry, "answerKey" | "learningBlocks">) => Promise<void>;
  onPersistQuestionRender?: (input: PersistQuestionRenderInput) => Promise<void>;
  onUpdateQuestionRenderVerification?: (input: UpdateQuestionRenderInput) => Promise<void>;
  gptSolutionDraftStore?: GptSolutionRoundtripDraftStore;
}

type DetailViewMode = "paper" | "solution" | "learning" | "analysis";
type FocusMode = "closed" | "expanded" | "mini";
type FocusTextSize = "normal" | "large" | "xlarge";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function shouldIgnoreStudyShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return true;
  const target = event.target as HTMLElement | null;
  if (!target) return false;
  const tagName = target.tagName?.toLowerCase();
  if (!tagName) return false;
  return (
    tagName === "input" ||
    tagName === "textarea" ||
    tagName === "select" ||
    target.isContentEditable ||
    Boolean(target.closest("button, a, summary, [role='button'], [role='checkbox'], [role='radio'], [role='switch'], [role='tab'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='slider'], [role='combobox'], [role='listbox'], [role='option'], [role='dialog'], .form-modal, .import-modal, .review-panel, .study-quick-memo"))
  );
}

const readingPositions = new WeakMap<WrongAnswerEntry, { original: boolean; index: number }>();

export default function EntryDetail({
  entry,
  presentationEntry = entry,
  onSaveSolutionHotspots,
  onEdit,
  onDelete,
  onToggleMastered,
  onToggleDifficult,
  onAnnotationsChange,
  onChecklistChange,
  onWikiLinkClick,
  existingTargets,
  allEntries = [],
  onOpenEntry,
  onOpenQuestionTarget,
  onQuickGptSolution,
  onOpenPrint,
  onStartExam,
  examStartError,
  onStartRealExam,
  onStartReview,
  startExamLabel = "문제 풀기",
  startRealExamLabel = "실전 모드",
  examSession,
  examPreferences,
  examPrintPreferences,
  onExamPrintPreferencesChange,
  onSyncExportContext,
  onReview,
  onQuickMemo,
  onLearningBlocksChange,
  onImportLecture,
  onQuestionTextChange,
  onStructuredQuestionsChange,
  onTitleChange,
  onSaveAssessmentRecovery,
  onExamRegraded,
  onQuestionMetaChange,
  initialQuestionTarget,
  onInitialQuestionTargetConsumed,
  resumeReading,
  viewPreferences,
  onViewPreferencesChange,
  onOpenSettings,
  aiProviderStatus,
  chatGptPreferences,
  onChatGptPreferencesChange,
  onOpenChatGptSettings,
  onCheckLocalMcp,
  remoteMcpConfigured,
  questionBankItems = [],
  onSimilarQuestionLinksChange,
  onApplyGptSolutionRoundtrip,
  onPersistQuestionRender,
  onUpdateQuestionRenderVerification,
  gptSolutionDraftStore,
}: EntryDetailProps) {
  const detailScrollRef = useRef<HTMLDivElement>(null);
  const {
    focusTextSize, activeStudyPanel, setActiveStudyPanel, sheetLayout, answerView, setAnswerView,
    problemSheetDisplayMode, hideAnswers, setHideAnswers, studyControlCompact, updateViewPreference,
  } = useEntryDetailViewPreferences(viewPreferences, onViewPreferencesChange);
  const [focusMode, setFocusMode] = useState<FocusMode>("closed");
  const [gptQuestionOpen, setGptQuestionOpen] = useState(false);
  const gptQuestionReturnFocusRef = useRef<HTMLElement | null>(null);
  const [memoMode, setMemoMode] = useState(false);
  const [showStudyFlow, setShowStudyFlow] = useState(false);
  const [sheetTocOpen, setSheetTocOpen] = useState(false);
  const [quickViewSettingsOpen, setQuickViewSettingsOpen] = useState(false);
  const problemSheetMoreRef = useRef<HTMLButtonElement>(null);
  const [detailViewMode, setDetailViewMode] = useState<DetailViewMode>("paper");
  const [originalStudyChoice, setOriginalStudyChoice] = useState<{ entryId: string; original: boolean } | null>(() => { const saved = resumeReading ?? readingPositions.get(entry); return saved ? { entryId: entry.id, original: saved.original } : null; });
  const [originalImmersiveEntryId, setOriginalImmersiveEntryId] = useState<string | null>(null);
  const [originalPage, setOriginalPage] = useState<{ entryId: string; index: number }>();
  const rememberOriginalPage = useCallback((index: number) => setOriginalPage(current =>
    current?.entryId === entry.id && current.index === index ? current : { entryId: entry.id, index }), [entry.id]);
  const originalImmersive = originalImmersiveEntryId === entry.id;
  const showOriginalStudy = originalStudyChoice?.entryId === entry.id ? originalStudyChoice.original : Boolean(entry.sourcePageImages?.length);
  const [revealedAnswerNumbers, setRevealedAnswerNumbers] = useState<Set<string>>(() => new Set());
  const [initialReadingPosition] = useState(() => ({ entryId: entry.id, index: readingPositions.get(entry)?.index ?? 0 }));
  const [focusedQuestionIndex, setFocusedQuestionIndex] = useState(() => readingPositions.get(entry)?.index ?? 0);
  const rememberReading = () => readingPositions.set(entry, { original: showOriginalStudy, index: focusedQuestionIndex });
  const [newChecklistText, setNewChecklistText] = useState("");
  const [showTextReview, setShowTextReview] = useState(false);
  const [showExportHub, setShowExportHub] = useState(false);
  const [exportHubView, setExportHubView] = useState<ExportHubView>("home");
  const [exportHubScope, setExportHubScope] = useState<ExportScopeMode>("current");
  const [exportSelectionOnly, setExportSelectionOnly] = useState(false);
  const [viewHelpOpen, setViewHelpOpen] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedQuestionNumbers, setSelectedQuestionNumbers] = useState<string[]>([]);
  const [theaterQuestionIndex, setTheaterQuestionIndex] = useState<number | null>(null);
  const [selectedReviewQueue, setSelectedReviewQueue] = useState<EntryDetailReviewQueue | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: string; message: string; tone: "success" | "error" | "info" }>>([]);
  const pendingDetailTimers = useRef(new Set<number>());
  const detailGeneration = useRef(0);
  useEffect(() => {
    const generation = ++detailGeneration.current;
    const timers = pendingDetailTimers.current;
    const generationRef = detailGeneration;
    return () => {
      if (generationRef.current === generation) ++generationRef.current;
      timers.forEach(id => window.clearTimeout(id));
      timers.clear();
    };
  }, [entry.id]);
  const scheduleDetailTask = useCallback((task: () => void, delay: number) => {
    const generation = detailGeneration.current;
    const id = window.setTimeout(() => {
      pendingDetailTimers.current.delete(id);
      if (generation === detailGeneration.current) task();
    }, delay);
    pendingDetailTimers.current.add(id);
  }, []);
  const [activeTool, setActiveTool] = useState<AnnotationTool | "erase">(
    "highlight",
  );
  const consumedInitialTargetRef = useRef<number | null>(null);
  const pendingSheetQuestionScrollRef = useRef<string | null>(null);
  useEffect(() => {
    if (!originalImmersive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setOriginalImmersiveEntryId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [originalImmersive]);

  const filledParts = entry.explanationParts
    .map((p, i) => ({ part: p, index: i }))
    .filter(({ part }) => part.text.trim() || part.images.length > 0);

  const explanationBadge =
    filledParts.length > 0
      ? `${filledParts.length}개 · 이미지 ${filledParts.reduce((n, { part }) => n + part.images.length, 0)}`
      : undefined;

  const annCount = entry.annotations?.length ?? 0;
  const isSheet = entry.entryKind === "problem_sheet";
  const isConcept = entry.entryKind === "concept";
  const isLecture = entry.entryKind === "lecture";
  const isWrongAnswer = entry.entryKind === "wrong_answer";
  const generatedWrongAnswerContent = useMemo(
    () => isWrongAnswer && entry.generatedFromExamSessionId
      ? resolveGeneratedWrongAnswerContent({ generatedFromQuestionNumber: entry.generatedFromQuestionNumber, questionContentSegments: presentationEntry.questionContentSegments })
      : { status: "unavailable" as const },
    [isWrongAnswer, entry.generatedFromExamSessionId, entry.generatedFromQuestionNumber, presentationEntry.questionContentSegments],
  );
  const isFocusable = !isConcept && !isLecture;
  const isFocusExpanded = isFocusable && focusMode === "expanded";
  const isFocusMini = isFocusable && focusMode === "mini";
  const compactWrongAnswerView = isWrongAnswer && detailViewMode === "paper" && !isFocusExpanded;
  const embeddedSheetReading = isSheet && detailViewMode === "paper" && !isFocusExpanded && !showOriginalStudy && problemSheetDisplayMode === "questions";
  const sheetAnswerKey = (entry.answerKey ?? []).filter(
    (item) =>
      item.questionNumber.trim() ||
      item.answer.trim() ||
      item.explanation.trim() ||
      item.importantPoints.length,
  );
  const resolvedSheetQuestions = useMemo(
    () => (presentationEntry.structuredQuestions?.length ? getEntryQuestions(presentationEntry) : []),
    [presentationEntry],
  );
  const originalStudyQuestions = useMemo(() => getEntryQuestions(presentationEntry), [presentationEntry]);
  const questionBlocks = useMemo(
    () => entry.structuredQuestions?.length
      ? resolvedSheetQuestions.map(resolvedQuestionToBlock)
      : parseQuestionText(entry.question),
    [entry.question, entry.structuredQuestions?.length, resolvedSheetQuestions],
  );
  const questionAnchors = useMemo(
    () => questionBlocks.filter((block) => block.kind === "question"),
    [questionBlocks],
  );
  useEffect(() => {
    const questionStart = pendingSheetQuestionScrollRef.current;
    if (!questionStart || detailViewMode !== "paper" || problemSheetDisplayMode !== "questions" || showOriginalStudy) return;
    const target = document.getElementById(`sheet-question-${questionStart}`);
    if (!target) return;
    pendingSheetQuestionScrollRef.current = null;
    requestAnimationFrame(() => target.scrollIntoView({ block: "start", behavior: getScrollBehavior() }));
  }, [detailViewMode, focusedQuestionIndex, problemSheetDisplayMode, showOriginalStudy]);
  const restoredPosition = useRef(false);
  useEffect(() => {
    if (restoredPosition.current || resumeReading?.entryId !== entry.id) return;
    const index = questionAnchors.findIndex(block => normalizeQuestionNumber(String(block.numberLabel ?? block.displayNumber)) === resumeReading.questionNumber);
    const frame = window.requestAnimationFrame(() => {
      restoredPosition.current = true;
      setFocusedQuestionIndex(index >= 0 ? index : Math.min(resumeReading.index, Math.max(0, questionAnchors.length - 1)));
      if (detailScrollRef.current && resumeReading.updatedAt === entry.updatedAt) {
        detailScrollRef.current.scrollTop = resumeReading.scrollTop;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [entry.id, entry.updatedAt, questionAnchors, resumeReading]);
  const focusedQuestion = questionAnchors[focusedQuestionIndex] as QuestionBlock | undefined;
  const questionIdentifier = useCallback((question?: QuestionBlock) => {
    if (!question) return null;
    if (entry.structuredQuestions?.length) {
      return question.numberLabel ? normalizeQuestionNumber(String(question.numberLabel)) : null;
    }
    return question.displayNumber ? String(question.displayNumber) : null;
  }, [entry.structuredQuestions?.length]);
  const changeProblemSheetDisplayMode = (mode: ProblemSheetDisplayMode) => {
    const current = questionAnchors[focusedQuestionIndex];
    updateViewPreference("problemSheetDisplayMode", mode);
    setOriginalStudyChoice({ entryId: entry.id, original: mode === "exam" && Boolean(entry.sourcePageImages?.length) });
    if (mode === "questions" && current) {
      pendingSheetQuestionScrollRef.current = entry.structuredQuestions?.length
        ? `canonical-${normalizeQuestionNumber(String(current.numberLabel ?? current.displayNumber))}`
        : String(current.start);
    }
  };
  const recentPosition = useRef<RecentStudyPosition | null>(null);
  useEffect(() => {
    const scroller = detailScrollRef.current;
    const value = {
      entryId: entry.id, updatedAt: entry.updatedAt, index: focusedQuestionIndex,
      questionNumber: isSheet ? questionIdentifier(focusedQuestion) ?? undefined : undefined,
      original: showOriginalStudy,
      originalPage: originalPage?.entryId === entry.id ? originalPage.index : undefined,
      scrollTop: scroller?.scrollTop ?? 0,
    };
    recentPosition.current = value;
    saveRecentStudyPosition(value);
  }, [entry.id, entry.updatedAt, focusedQuestionIndex, focusedQuestion, isSheet, questionIdentifier, showOriginalStudy, originalPage]);

  useEffect(() => {
    const scroller = detailScrollRef.current;
    let timer: number | undefined;
    const saveScroll = () => {
      if (!scroller || recentPosition.current?.entryId !== entry.id) return;
      saveRecentStudyPosition({ ...recentPosition.current, scrollTop: scroller.scrollTop });
    };
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(saveScroll, 160);
    };
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", saveScroll);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      saveScroll();
      scroller?.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", saveScroll);
    };
  }, [entry.id]);
  const focusedCanonicalMatches = focusedQuestion ? originalStudyQuestions.filter(question => question.questionNumber === (questionIdentifier(focusedQuestion) ?? String(focusedQuestion.displayNumber))) : [];
  const focusedCanonicalQuestion = focusedCanonicalMatches.length === 1 ? focusedCanonicalMatches[0] : undefined;
  const generatedContentReviewRequired = Boolean(entry.generatedFromExamSessionId && Object.keys(presentationEntry.questionContentSegments ?? {}).length && generatedWrongAnswerContent.status !== "matched");
  const wrongAnswerCanonicalQuestion = isWrongAnswer && (presentationEntry.structuredQuestions?.length || !entry.generatedFromExamSessionId || generatedWrongAnswerContent.status === "matched")
    ? focusedCanonicalQuestion ?? (originalStudyQuestions.length === 1 ? originalStudyQuestions[0] : undefined)
    : undefined;
  const focusedPassage = (() => {
    if (focusedCanonicalQuestion?.passage) return { kind: "passage" as const, ...focusedCanonicalQuestion.passage };
    if (!focusedQuestion) return undefined;
    const currentIndex = questionBlocks.findIndex((block) => block === focusedQuestion);
    for (let index = currentIndex - 1; index >= 0; index -= 1) {
      const block = questionBlocks[index];
      if (block.kind === "passage" || block.kind === "paragraph") return block;
      if (block.kind === "question") break;
    }
    return undefined;
  })();
  const relatedEntries = useMemo(
    () => (isConcept ? getRelatedEntries(entry, allEntries) : []),
    [allEntries, entry, isConcept],
  );
  const conceptAnalytics = useMemo(() => {
    if (!isConcept || !entry.title.trim()) return undefined;
    return buildConceptAnalytics(allEntries).find(
      (item) => item.concept.trim().toLowerCase() === entry.title.trim().toLowerCase(),
    );
  }, [allEntries, entry.title, isConcept]);
  const diagnosisStrategy = recommendedStrategyForAnalysis(entry.mistakeAnalysis);
  const hasMistakeAnalysis =
    (entry.mistakeAnalysis?.causes.length ?? 0) > 0 ||
    Boolean(entry.mistakeAnalysis?.preventionNote?.trim());
  const originalReading = showOriginalStudy && Boolean(entry.sourcePageImages?.length) && !isFocusExpanded && !isConcept && !isLecture && detailViewMode === "paper";
  const showPaperSupplementSections = !isFocusExpanded && detailViewMode === "paper";
  const hasNextQuestion = isSheet && focusedQuestionIndex < questionAnchors.length - 1;
  const suspiciousSegments = useMemo(
    () => (isFocusable ? detectSuspiciousTextSegments(entry.question) : []),
    [entry.question, isFocusable],
  );
  const hasSuspiciousText = suspiciousSegments.length > 0;

  useEffect(() => { consumedInitialTargetRef.current = null; }, [entry.id]);
  useEffect(() => { readingPositions.delete(entry); }, [entry]);
  const pushToast = useCallback((message: string, tone: "success" | "error" | "info" = "info") => {
    const id = uuidv4();
    setToasts((items) => [...items, { id, message, tone }].slice(-3));
    scheduleDetailTask(() => {
      setToasts((items) => items.filter((item) => item.id !== id));
    }, 2400);
  }, [scheduleDetailTask]);

  const {
    quickMemoOpen, setQuickMemoOpen, quickMemoText, setQuickMemoText, handleQuickMemoSubmit,
    titleEditing, setTitleEditing, titleDraft, setTitleDraft, handleTitleSave, updateChecklist,
    handleToggleDifficultWithToast, handleToggleQuestionImportant, handleQuestionDifficultyScoreChange, markQuestionsImportant,
  } = useEntryDetailEdits({
    entry, onQuickMemo, onTitleChange, onChecklistChange, onToggleDifficult, onQuestionMetaChange, pushToast,
  });

  const renderAssessmentAnswerConfirmation = useEntryAssessmentConfirmation({
    entry, hideAnswers, onApplyGptSolutionRoundtrip, pushToast,
  });

  const [previousEntryId, setPreviousEntryId] = useState(entry.id);
  if (previousEntryId !== entry.id) {
    setPreviousEntryId(entry.id);
    setFocusedQuestionIndex(initialReadingPosition.entryId === entry.id ? initialReadingPosition.index : 0);
    setFocusMode("closed");
    setTheaterQuestionIndex(null);
    setShowTextReview(false);
    setSelectionMode(false);
    setSelectedQuestionNumbers([]);
    setRevealedAnswerNumbers(new Set());
    setTitleEditing(false);
  }

  if (focusedQuestionIndex > Math.max(0, questionAnchors.length - 1)) setFocusedQuestionIndex(Math.max(0, questionAnchors.length - 1));

  const scrollToQuestion = useCallback((start: number) => {
    const index = questionAnchors.findIndex(question => question.start === start);
    if (index >= 0) setFocusedQuestionIndex(index);
    const questionNumber = questionIdentifier(questionAnchors[index] as QuestionBlock | undefined);
    const target = entry.structuredQuestions?.length
      ? document.getElementById(`sheet-question-canonical-${questionNumber}`)
      : document.getElementById(`sheet-question-${start}`);
    target?.scrollIntoView({
      block: "start",
      behavior: getScrollBehavior(),
    });
  }, [entry.structuredQuestions?.length, questionAnchors, questionIdentifier]);

  const {
    sheetSearch, setSheetSearch, sheetSearchOpen, setSheetSearchOpen,
    sheetSearchTriggerRef, sheetSearchInputRef, sheetMatches, activeSearchIndex, moveSearch,
  } = useEntryDetailSearch({
    entryId: entry.id,
    structured: Boolean(entry.structuredQuestions?.length),
    canOpenWithShortcut: isSheet && detailViewMode === "paper",
    questionAnchors,
    resolvedSheetQuestions,
    scrollToQuestion,
  });

  const openExportHub = useCallback((view: ExportHubView = "home", scope?: ExportScopeMode, selectionOnly = false) => {
    setExportHubView(view);
    setExportHubScope(scope ?? (selectionMode && selectedQuestionNumbers.length > 0 ? "selected" : "current"));
    setExportSelectionOnly(selectionOnly);
    setShowExportHub(true);
  }, [selectedQuestionNumbers.length, selectionMode]);

  const moveTheaterQuestion = useCallback((delta: number) => {
    if (selectedReviewQueue && selectedReviewQueue.entryId === entry.id) {
      const nextQueueIndex = Math.max(
        0,
        Math.min(selectedReviewQueue.questionNumbers.length - 1, selectedReviewQueue.currentIndex + delta),
      );
      const nextQuestionNumber = selectedReviewQueue.questionNumbers[nextQueueIndex];
      const nextQuestionIndex = questionAnchors.findIndex(
        (block) => questionIdentifier(block) === normalizeQuestionNumber(nextQuestionNumber),
      );
      if (nextQuestionIndex >= 0) {
        setSelectedReviewQueue({ ...selectedReviewQueue, currentIndex: nextQueueIndex });
        setTheaterQuestionIndex(nextQuestionIndex);
        setFocusedQuestionIndex(nextQuestionIndex);
      }
      return;
    }
    setTheaterQuestionIndex((current) => {
      const currentIndex = current ?? 0;
      const next = Math.max(0, Math.min(questionAnchors.length - 1, currentIndex + delta));
      setFocusedQuestionIndex(next);
      return next;
    });
  }, [entry.id, questionAnchors, questionIdentifier, selectedReviewQueue]);

  const moveFocusedQuestion = useCallback((delta: number) => {
    if (!isSheet || questionAnchors.length === 0) return;
    // Keep theater and focused indices in lockstep while the overlay is open.
    if (theaterQuestionIndex !== null) {
      moveTheaterQuestion(delta);
      return;
    }
    setFocusedQuestionIndex((index) => {
      const next = Math.max(0, Math.min(questionAnchors.length - 1, index + delta));
      const target = questionAnchors[next] as QuestionBlock | undefined;
      if (focusMode === "closed" && target) {
        scheduleDetailTask(() => scrollToQuestion(target.start), 0);
      }
      return next;
    });
  }, [focusMode, isSheet, moveTheaterQuestion, questionAnchors, scrollToQuestion, scheduleDetailTask, theaterQuestionIndex]);

  const closeFocusView = useCallback(() => {
    setFocusMode("closed");
    window.requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>('.detail-panel button[title="오답 집중 보기"], .detail-panel button[title="문제 집중 보기"]')
        ?? document.querySelector<HTMLElement>('#app-content');
      target?.focus();
    });
  }, []);

  const { reviewSaving, handleReviewResult } = useEntryDetailReview({
    entry, isSheet, focusMode, focusedQuestion, theaterQuestionIndex, questionAnchors,
    questionIdentifier, selectedReviewQueue, setSelectedReviewQueue, setTheaterQuestionIndex,
    setFocusedQuestionIndex, onQuestionMetaChange, onReview, pushToast,
  });

  const handleStudyModeChange = useCallback((mode: DetailViewMode) => {
    setDetailViewMode(mode);
    pushToast(
      mode === "paper"
        ? "문제지 모드"
        : mode === "solution"
          ? "해설지 모드"
          : mode === "learning"
            ? "특강 모드"
            : "분석 모드",
      "info",
    );
  }, [pushToast]);

  const handleAutoCreateLecture = useCallback(async () => {
    if (!onLearningBlocksChange) return;
    const generated = buildLearningBlocksFromEntry(entry);
    if (!generated.length) {
      pushToast("해설이나 메모가 부족해 자동 생성할 특강이 없습니다.", "info");
      return;
    }
    try {
      await onLearningBlocksChange(entry, generated);
      setDetailViewMode("learning");
      pushToast("해설에서 특강 카드를 만들었습니다.", "success");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "특강 생성에 실패했습니다.", "error");
    }
  }, [entry, onLearningBlocksChange, pushToast]);

  const toggleQuestionSelected = (questionNumber: string) => {
    const normalized = normalizeQuestionNumber(questionNumber);
    setSelectedQuestionNumbers((current) =>
      current.includes(normalized)
        ? current.filter((item) => item !== normalized)
        : [...current, normalized],
    );
  };

  const toggleQuestionAnswerReveal = useCallback((questionNumber: string) => {
    const normalized = normalizeQuestionNumber(questionNumber);
    setRevealedAnswerNumbers((current) => {
      const next = new Set(current);
      if (next.has(normalized)) next.delete(normalized);
      else next.add(normalized);
      return next;
    });
  }, []);

  const openSolutionForQuestion = useCallback((questionNumber: string) => {
    const normalized = normalizeQuestionNumber(questionNumber);
    setDetailViewMode("solution");
    scheduleDetailTask(() => {
      document.getElementById(`solution-question-${normalized}`)?.scrollIntoView({
        behavior: getScrollBehavior(),
        block: "start",
      });
    }, 0);
  }, [scheduleDetailTask]);

  const cycleFocusTextSize = (delta: number) => {
    const sizes: FocusTextSize[] = ["normal", "large", "xlarge"];
    const index = sizes.indexOf(focusTextSize);
    updateViewPreference("fontSize", sizes[Math.max(0, Math.min(sizes.length - 1, index + delta))]);
  };

  const openFocusMode = useCallback(() => {
    if (isFocusable) {
      setTheaterQuestionIndex(null);
      setSelectedReviewQueue(null);
      setFocusMode("expanded");
    }
  }, [isFocusable]);

  const openTheaterMode = useCallback((index = focusedQuestionIndex) => {
    if (!isSheet || !questionAnchors.length) return;
    setFocusMode("closed");
    setFocusedQuestionIndex(Math.max(0, Math.min(questionAnchors.length - 1, index)));
    setTheaterQuestionIndex(Math.max(0, Math.min(questionAnchors.length - 1, index)));
  }, [focusedQuestionIndex, isSheet, questionAnchors.length]);

  const startSelectedReviewQueue = useCallback(() => {
    if (!isSheet || selectedQuestionNumbers.length === 0 || questionAnchors.length === 0) return;
    const selected = new Set(selectedQuestionNumbers.map(normalizeQuestionNumber));
    const ordered = questionAnchors
      .filter((block) => {
        const id = questionIdentifier(block);
        return id ? selected.has(id) : false;
      })
      .map((block) => questionIdentifier(block))
      .filter((id): id is string => Boolean(id));
    if (!ordered.length) return;
    const firstIndex = questionAnchors.findIndex(
      (block) => questionIdentifier(block) === ordered[0],
    );
    setSelectedReviewQueue({
      entryId: entry.id,
      questionNumbers: ordered,
      currentIndex: 0,
      mode: "selected",
    });
    setSelectionMode(false);
    setSelectedQuestionNumbers([]);
    openTheaterMode(firstIndex >= 0 ? firstIndex : 0);
    pushToast("선택한 문제 복습 큐를 시작합니다.", "success");
  }, [entry.id, isSheet, openTheaterMode, pushToast, questionAnchors, questionIdentifier, selectedQuestionNumbers]);

  const [renderedTarget, setRenderedTarget] = useState<string | null>(null);
  const requestedTarget = initialQuestionTarget ? JSON.stringify([entry.id, initialQuestionTarget.requestId]) : null;
  if (isSheet && initialQuestionTarget && questionAnchors.length && renderedTarget !== requestedTarget) {
    setRenderedTarget(requestedTarget);
    const index = questionAnchors.findIndex(block => questionIdentifier(block) === normalizeQuestionNumber(initialQuestionTarget.questionNumber));
    if (index >= 0) openTheaterMode(index);
  }

  useEffect(() => {
    if (!initialQuestionTarget || !isSheet || questionAnchors.length === 0) return;
    if (consumedInitialTargetRef.current === initialQuestionTarget.requestId) return;
    const normalized = normalizeQuestionNumber(initialQuestionTarget.questionNumber);
    const index = questionAnchors.findIndex(
      (block) => questionIdentifier(block) === normalized,
    );
    consumedInitialTargetRef.current = initialQuestionTarget.requestId;
    if (index >= 0) {
      onInitialQuestionTargetConsumed?.(initialQuestionTarget.requestId, "opened");
    } else {
      onInitialQuestionTargetConsumed?.(initialQuestionTarget.requestId, "not-found");
    }
  }, [initialQuestionTarget, isSheet, onInitialQuestionTargetConsumed, questionAnchors, questionIdentifier]);

  const closeTheaterMode = useCallback(() => {
    const target = theaterQuestionIndex !== null ? questionAnchors[theaterQuestionIndex] : undefined;
    if (theaterQuestionIndex !== null) setFocusedQuestionIndex(theaterQuestionIndex);
    setTheaterQuestionIndex(null);
    setSelectedReviewQueue(null);
    if (target?.kind === "question") {
      scheduleDetailTask(() => scrollToQuestion(target.start), 0);
    }
  }, [questionAnchors, scrollToQuestion, scheduleDetailTask, theaterQuestionIndex]);

  const executeStudyAction = useCallback((id: NextStudyActionId) => {
    if (id === "review-text") {
      setShowTextReview(true);
      return;
    }
    if (id === "review-missing" || id === "review-rejected-notes") {
      handleStudyModeChange("analysis");
      return;
    }
    if (id === "generate-solution") {
      onQuickGptSolution?.();
      return;
    }
    if (id === "generate-learning" || id === "make-visualization") {
      void handleAutoCreateLecture();
      return;
    }
    if (id === "start-focus") {
      if (isSheet) openTheaterMode(focusedQuestionIndex);
      else openFocusMode();
      return;
    }
    if (id === "show-answer") {
      setHideAnswers(false);
      return;
    }
    if (id === "next-question") {
      moveFocusedQuestion(1);
      return;
    }
    void handleReviewResult("good");
  }, [focusedQuestionIndex, handleAutoCreateLecture, handleReviewResult, handleStudyModeChange, isSheet, moveFocusedQuestion, onQuickGptSolution, openFocusMode, openTheaterMode, setHideAnswers]);

  const { findQuestionTarget, findAnswer } = entryQuestionNavigation(
    questionAnchors, sheetAnswerKey, questionIdentifier, Boolean(entry.structuredQuestions?.length),
  );
  const focusedAnswer = findAnswer(focusedQuestion);
  const theaterQuestion = theaterQuestionIndex !== null
    ? questionAnchors[theaterQuestionIndex] as QuestionBlock | undefined
    : undefined;
  const theaterCanonicalMatches = theaterQuestion ? originalStudyQuestions.filter((question) => question.questionNumber === (questionIdentifier(theaterQuestion) ?? String(theaterQuestion.displayNumber))) : [];
  const theaterCanonicalQuestion = theaterCanonicalMatches.length === 1 ? theaterCanonicalMatches[0] : undefined;
  const theaterPassage = (() => {
    if (theaterCanonicalQuestion?.passage) return { kind: "passage" as const, ...theaterCanonicalQuestion.passage };
    if (!theaterQuestion) return undefined;
    const currentIndex = questionBlocks.findIndex((block) => block === theaterQuestion);
    for (let index = currentIndex - 1; index >= 0; index -= 1) {
      const block = questionBlocks[index];
      if (block.kind === "passage" || block.kind === "paragraph") return block;
      if (block.kind === "question") break;
    }
    return undefined;
  })();
  const theaterAnswer = findAnswer(theaterQuestion);
  const theaterQuestionMeta = theaterQuestion
    ? getQuestionMetaForBlock(entry, theaterQuestion)
    : undefined;
  const isFocusedQuestionShort = focusedQuestion
    ? `${focusedQuestion.body} ${focusedQuestion.choices.map((choice) => choice.text).join(" ")}`.trim().length < 360
    : entry.question.trim().length < 360;
  const focusedFigureImageFilenames = focusedQuestion
    && questionAnchors.filter(block => questionIdentifier(block) === questionIdentifier(focusedQuestion)).length === 1
    ? (entry.figures ?? [])
      .filter((figure) => {
        const normalized = normalizeQuestionNumber(figure.questionNumber);
        return normalized === questionIdentifier(focusedQuestion);
      })
      .flatMap((figure) => figure.image ? [figure.image] : [])
    : [];
  const focusedImageFilenames = [
    ...focusedFigureImageFilenames,
    ...entry.questionImages,
  ].filter((filename, index, values) => values.indexOf(filename) === index);

  const focusedHasNotes = Boolean(
    entry.memo.trim() ||
      focusedAnswer?.notes?.trim() ||
      focusedAnswer?.importantPoints.length ||
      focusedAnswer?.sourceNote?.trim() ||
      focusedAnswer?.needsReview,
  );
  const hasWrongAnswerText = Boolean(entry.myAnswer.trim() || entry.correctAnswer.trim());
  const wrongAnswerHasNotes = Boolean(entry.memo.trim());
  const canShowActiveStudyPanel =
    activeStudyPanel === "question" ||
    (activeStudyPanel === "answer" && (isSheet ? sheetAnswerKey.length > 0 : hasWrongAnswerText)) ||
    (activeStudyPanel === "explanation" && !isSheet && hasExplanationContent(entry)) ||
    (activeStudyPanel === "notes" && (isSheet ? focusedHasNotes : wrongAnswerHasNotes)) ||
    (activeStudyPanel === "images" && (isSheet ? focusedImageFilenames.length > 0 : entry.questionImages.length > 0));

  const focusedStudyHints = (() => {
    if (!isFocusExpanded || !isFocusedQuestionShort) return [];
    const hints: Array<{ label: string; text: string }> = [];
    if (focusedAnswer?.reviewPoint?.trim()) hints.push({ label: "다음 복습", text: focusedAnswer.reviewPoint.trim() });
    if (focusedAnswer?.wrongPoint?.trim()) hints.push({ label: "오답 포인트", text: focusedAnswer.wrongPoint.trim() });
    if (focusedAnswer?.notes?.trim()) hints.push({ label: "문제 메모", text: focusedAnswer.notes.trim() });
    for (const point of focusedAnswer?.importantPoints ?? []) {
      if (point.trim()) hints.push({ label: "핵심", text: point.trim() });
      if (hints.length >= 4) break;
    }
    if (!hints.length && entry.memo.trim()) {
      hints.push({ label: "최근 메모", text: entry.memo.trim().slice(0, 160) });
    }
    return hints.slice(0, 4);
  })();

  const nextActionHint = hideAnswers
    ? "정답을 먼저 확인하세요."
    : isSheet && focusedQuestionIndex < questionAnchors.length - 1
      ? "다음 문제로 넘어갈 차례입니다."
      : "정답을 확인한 뒤 복습 결과를 기록하세요.";

  const nextStudyAction = isFocusable
    ? getNextStudyAction(entry, {
      isSheet,
      hasNextQuestion,
      hideAnswers,
      focusModeClosed: focusMode === "closed",
      theaterModeClosed: theaterQuestionIndex === null,
      canGenerateSolution: Boolean(onQuickGptSolution),
      canGenerateLearning: Boolean(onLearningBlocksChange),
      hasSuspiciousText,
    })
    : undefined;

  if (isFocusable && focusMode !== "closed" && !canShowActiveStudyPanel) setActiveStudyPanel("question");

  useEffect(() => {
    if (!isFocusable) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldIgnoreStudyShortcut(event)) return;
      const key = event.key.toLowerCase();
      if (key === "escape" && focusMode !== "closed" && !event.defaultPrevented && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
        event.preventDefault();
        closeFocusView();
        return;
      }

      if (["1", "2", "3"].includes(key) && focusMode === "closed" && theaterQuestionIndex === null) return;

      if (event.code === "Space" || key === " ") {
        event.preventDefault();
        updateViewPreference("hideAnswers", !hideAnswers);
        pushToast(hideAnswers ? "정답을 표시했습니다." : "정답을 가렸습니다.", "info");
        return;
      }

      if (key === "arrowleft" || key === "j") {
        if (isSheet) {
          event.preventDefault();
          moveFocusedQuestion(-1);
        }
        return;
      }

      if (key === "arrowright" || key === "k") {
        if (isSheet) {
          event.preventDefault();
          moveFocusedQuestion(1);
        }
        return;
      }

      if (key === "1") {
        event.preventDefault();
        void handleReviewResult("again");
        return;
      }

      if (key === "2") {
        event.preventDefault();
        void handleReviewResult("hard");
        return;
      }

      if (key === "3") {
        event.preventDefault();
        void handleReviewResult("good");
        return;
      }

      if (key === "p") {
        event.preventDefault();
        handleStudyModeChange("paper");
        return;
      }

      if (key === "s") {
        event.preventDefault();
        handleStudyModeChange("solution");
        return;
      }

      if (key === "l") {
        event.preventDefault();
        handleStudyModeChange("learning");
        return;
      }

      if (key === "a") {
        event.preventDefault();
        handleStudyModeChange("analysis");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    handleReviewResult,
    focusMode,
    theaterQuestionIndex,
    handleStudyModeChange,
    updateViewPreference,
    hideAnswers,
    isFocusable,
    isSheet,
    moveFocusedQuestion,
    closeFocusView,
    pushToast,
    questionAnchors.length,
    reviewSaving,
  ]);

  useEffect(() => {
    publishStudySelection({ entryId: entry.id, questionNumber: resolvedSheetQuestions[focusedQuestionIndex]?.questionNumber, selectedNumbers: selectedQuestionNumbers });
    return () => publishStudySelection(null);
  }, [entry.id, focusedQuestionIndex, resolvedSheetQuestions, selectedQuestionNumbers]);

  const showFocusedGptButton = Boolean(focusedQuestion && chatGptPreferences && onChatGptPreferencesChange && onSyncExportContext);

  return (
    <EntryDetailProvider value={{
      entry,
      data: { entry, allEntries, selectedQuestion: resolvedSheetQuestions[focusedQuestionIndex] ?? null, questions: resolvedSheetQuestions },
      actions: { onEdit, onDelete, onToggleMastered, onToggleDifficult: handleToggleDifficultWithToast },
      workspace: { detailViewMode, focusMode, selectionMode },
    }}>
    <div
      className={`detail-panel detail-panel--review detail-panel--sheet-${sheetLayout} detail-panel--focus-${focusMode} detail-panel--focus-text-${focusTextSize} ${isFocusExpanded ? "detail-panel--zoom" : ""} ${memoMode ? "detail-panel--memo" : ""} ${isFocusable ? "detail-panel--study-controls" : ""} ${studyControlCompact ? "detail-panel--control-compact" : ""} ${originalReading ? "detail-panel--original-reading" : ""} ${originalImmersive && originalReading ? "detail-panel--original-immersive" : ""}`}
    >
      {!isFocusExpanded && (
      <ProblemSheetHeader>
      {examStartError && <p className="form-error" role="alert">{examStartError}</p>}
      <div className={`detail-toolbar ${isSheet && detailViewMode === "paper" ? "detail-toolbar--problem-sheet" : ""}`}>
        {isSheet && detailViewMode === "paper" ? (
          <div className="problem-sheet-primary-toolbar" aria-label="문제지 도구 모음">
            <span className="problem-sheet-primary-title">{getEntryTitle(entry)}</span>
            <div className="problem-sheet-primary-controls">
              {onStartExam && <button type="button" className="ui-button ui-button--primary" onClick={() => { rememberReading(); onStartExam?.(); }}>{startExamLabel}</button>}
              {onStartRealExam && <button type="button" className="ui-button ui-button--secondary" onClick={() => { rememberReading(); onStartRealExam?.(); }}>{startRealExamLabel}</button>}
              <div className="problem-sheet-display-mode" role="group" aria-label="문제지 표시 방식">
                <button type="button" className={(showOriginalStudy ? "exam" : problemSheetDisplayMode) === "questions" ? "active" : ""} aria-pressed={!showOriginalStudy && problemSheetDisplayMode === "questions"} onClick={() => changeProblemSheetDisplayMode("questions")}>문항별</button>
                <button type="button" data-testid="problem-sheet-display-exam" className={(showOriginalStudy ? "exam" : problemSheetDisplayMode) === "exam" ? "active" : ""} aria-pressed={showOriginalStudy || problemSheetDisplayMode === "exam"} onClick={() => changeProblemSheetDisplayMode("exam")}>{entry.sourcePageImages?.length ? "원본 시험지" : "텍스트 시험지"}</button>
              </div>
              {embeddedSheetReading && questionAnchors.length > 0 && <Button type="button" size="compact" aria-expanded={sheetTocOpen} aria-controls="sheet-question-toc" onClick={() => setSheetTocOpen(value => !value)}>문항 목록</Button>}
              <button type="button" className={`btn-icon problem-sheet-select-wide ${selectionMode ? "active" : ""}`} aria-pressed={selectionMode} onClick={() => setSelectionMode((value) => {
                const next = !value;
                if (!next) {
                  setSelectedQuestionNumbers([]);
                  setShowExportHub(false);
                }
                return next;
              })}>선택</button>
              <div className="problem-sheet-aux-controls">
                {sheetSearchOpen ? (
                  <div id="problem-sheet-search" className="sheet-search sheet-search--inline">
                    <input
                      ref={sheetSearchInputRef}
                      type="search"
                      value={sheetSearch}
                      onChange={(event) => setSheetSearch(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          moveSearch(event.shiftKey ? -1 : 1);
                        }
                      }}
                      placeholder="시험지 안에서 검색"
                      aria-label="시험지 안에서 검색"
                    />
                    <span aria-live="polite">{sheetSearch.trim() ? `${sheetMatches.length ? activeSearchIndex + 1 : 0}/${sheetMatches.length}` : "검색"}</span>
                    <button type="button" className="btn-icon" onClick={() => moveSearch(-1)} disabled={sheetMatches.length === 0} aria-label="이전 검색 결과" title="이전 검색 결과"><ChevronUp size={16} aria-hidden="true" /></button>
                    <button type="button" className="btn-icon" onClick={() => moveSearch(1)} disabled={sheetMatches.length === 0} aria-label="다음 검색 결과" title="다음 검색 결과"><ChevronDown size={16} aria-hidden="true" /></button>
                    <button type="button" className="btn-icon" onClick={() => {
                      setSheetSearchOpen(false);
                      requestAnimationFrame(() => sheetSearchTriggerRef.current?.focus());
                    }} aria-label="시험지 검색 닫기" title="시험지 검색 닫기"><X size={16} aria-hidden="true" /></button>
                  </div>
                ) : (
                  <button ref={sheetSearchTriggerRef} type="button" className="btn-icon" aria-label="시험지 검색" title="시험지 검색" aria-expanded={false} aria-controls="problem-sheet-search" onClick={() => setSheetSearchOpen(true)}><Search size={17} aria-hidden="true" /></button>
                )}
                <Menu label="더보기" triggerAriaLabel="문제지 더보기" triggerRef={problemSheetMoreRef} className="detail-more-menu">
                  <button type="button" className="btn-icon" onClick={onEdit}>수정</button>
                  <button type="button" className="btn-icon" onClick={() => setQuickViewSettingsOpen(true)}>보기 설정</button>
                  {isFocusable && <button type="button" className="btn-icon" onClick={openFocusMode}>집중 보기</button>}
                  <hr role="separator" className="detail-menu-separator" />
                  <button type="button" className="btn-icon" onClick={() => openExportHub()}>공유·내보내기</button>
              <button type="button" className={`btn-icon problem-sheet-select-compact ${selectionMode ? "active" : ""}`} aria-pressed={selectionMode} onClick={() => setSelectionMode((value) => {
                const next = !value;
                if (!next) {
                  setSelectedQuestionNumbers([]);
                  setShowExportHub(false);
                }
                return next;
              })}>{selectionMode ? "문항 선택 끝내기" : "문항 선택"}</button>
                  <button type="button" className="btn-icon" onClick={() => onOpenPrint ? onOpenPrint() : openExportHub("exam-pdf")}>인쇄</button>
                  {onQuickGptSolution && <button type="button" className="btn-icon" onClick={onQuickGptSolution}>GPT 해설</button>}
                  {onTitleChange && <button type="button" className="btn-icon" onClick={() => setTitleEditing(true)}>이름 변경</button>}
                  <button type="button" className={`btn-icon ${memoMode ? "active" : ""}`} onClick={() => setMemoMode((value) => !value)}>메모</button>
                  <button type="button" className={`btn-icon ${entry.difficult ? "active-difficult" : ""}`} onClick={handleToggleDifficultWithToast}>어려움 표시</button>
                  <button type="button" className={`btn-icon ${entry.mastered ? "success" : ""}`} onClick={onToggleMastered}>{entry.mastered ? "완료 해제" : "복습 완료"}</button>
                  <hr role="separator" className="detail-menu-separator" />
                  {onDelete && <button type="button" className="btn-icon danger" onClick={onDelete}>삭제</button>}
                </Menu>
                {quickViewSettingsOpen && <QuickViewSettingsMenu
                  externalTriggerRef={problemSheetMoreRef}
                  onDismiss={setQuickViewSettingsOpen}
                  layout={sheetLayout}
                  onLayoutChange={(layout) => updateViewPreference("sheetLayout", layout)}
                  fontSize={focusTextSize}
                  onFontSizeChange={(size) => updateViewPreference("fontSize", size)}
                  hideAnswers={hideAnswers}
                  onHideAnswersChange={(hidden) => updateViewPreference("hideAnswers", hidden)}
                  onOpenHelp={() => setViewHelpOpen(true)}
                  onOpenAllSettings={() => onOpenSettings?.("view")}
                />}
              </div>
            </div>
          </div>
        ) : (
        <>
        <div className="detail-toolbar-left">
          {isSheet && !isFocusExpanded && detailViewMode === "paper" && !originalReading && (
            <div className="problem-sheet-display-mode" role="group" aria-label="문제지 표시 방식">
              <button
                type="button"
                className={(showOriginalStudy ? "exam" : problemSheetDisplayMode) === "questions" ? "active" : ""}
                aria-pressed={!showOriginalStudy && problemSheetDisplayMode === "questions"}
                onClick={() => changeProblemSheetDisplayMode("questions")}
              >
                문항별
              </button>
              <button
                type="button"
                data-testid="problem-sheet-display-exam"
                className={(showOriginalStudy ? "exam" : problemSheetDisplayMode) === "exam" ? "active" : ""}
                aria-pressed={showOriginalStudy || problemSheetDisplayMode === "exam"}
                onClick={() => changeProblemSheetDisplayMode("exam")}
              >
                {entry.sourcePageImages?.length ? "원본 시험지" : "텍스트 시험지"}
              </button>
            </div>
          )}
        </div>
        <div className="detail-actions">
          <div className="detail-actions-primary">
            {!showOriginalStudy && Boolean(entry.originalDocuments?.length) && <OriginalDocumentControls documents={entry.originalDocuments ?? []} />}
            {isFocusable && (
              <button
                type="button"
                className="btn-icon btn-focus-primary"
                onClick={openFocusMode}
                title={isSheet ? "문제 집중 보기" : "오답 집중 보기"}
              >
                집중 보기
              </button>
            )}
            {isSheet && (
              <button type="button" className="btn-icon" onClick={() => openExportHub()}>
                공유·내보내기
              </button>
            )}
            <button type="button" className="btn-icon" onClick={onEdit}>
              수정
            </button>
            <QuickViewSettingsMenu
              layout={isSheet ? sheetLayout : undefined}
              onLayoutChange={isSheet ? ((layout) => updateViewPreference("sheetLayout", layout)) : undefined}
              fontSize={focusTextSize}
              onFontSizeChange={(size) => updateViewPreference("fontSize", size)}
              hideAnswers={(isSheet || entry.entryKind === "wrong_answer") ? hideAnswers : undefined}
              onHideAnswersChange={(isSheet || entry.entryKind === "wrong_answer") ? ((hidden) => updateViewPreference("hideAnswers", hidden)) : undefined}
              onOpenHelp={() => setViewHelpOpen(true)}
              onOpenAllSettings={() => onOpenSettings?.("view")}
            />
          </div>
          <Menu label="더보기" triggerAriaLabel="도구" className="detail-more-menu">
              {!isConcept && <button type="button" onClick={() => setShowStudyFlow(value => !value)} aria-pressed={showStudyFlow}>학습 흐름 {showStudyFlow ? "접기" : "보기"}</button>}
              {isFocusable && <button type="button" className="btn-icon" onClick={openFocusMode}>집중 보기</button>}
              {isSheet && <button type="button" className="btn-icon" onClick={() => openExportHub()}>공유·내보내기</button>}
              {onQuickGptSolution && (
                <button type="button" className="btn-icon" onClick={onQuickGptSolution}>
                  GPT 해설
                </button>
              )}
              <button
                type="button"
                className={`btn-icon ${entry.difficult ? "active-difficult" : ""}`}
                onClick={handleToggleDifficultWithToast}
              >
                어려움 표시
              </button>
              {isSheet && onTitleChange && (
                <button type="button" className="btn-icon" onClick={() => setTitleEditing(true)}>
                  이름 변경
                </button>
              )}
              <button
                type="button"
                className={`btn-icon btn-memo ${memoMode ? "active" : ""}`}
                onClick={() => setMemoMode((m) => !m)}
              >
                메모 {memoMode ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                className={`btn-icon ${entry.mastered ? "success" : ""}`}
                onClick={onToggleMastered}
              >
                {entry.mastered ? "완료 해제" : "복습 완료"}
              </button>
              {onDelete && <button type="button" className="btn-icon danger" onClick={onDelete}>
                삭제
              </button>}
          </Menu>
        </div>
        </>
        )}
      </div>
      {!hideAnswers && !!entry.assessmentAlternatives?.length && onSaveAssessmentRecovery && onExamRegraded &&
        <AssessmentRecovery key={entry.id} entry={entry} save={onSaveAssessmentRecovery} onRegraded={onExamRegraded} />}
      {!isConcept && !isLecture && <Tabs<DetailViewMode>
        items={[{ id: "paper", label: "문제지" }, { id: "solution", label: "해설지" }, { id: "learning", label: "특강" }, { id: "analysis", label: "분석" }]}
        value={detailViewMode}
        onChange={handleStudyModeChange}
        panelId="detail-study-panel"
        ariaLabel="학습 보기 모드"
        className="study-mode-tabs"
      />}
      </ProblemSheetHeader>
      )}

      {entry.structuredQuestionsRecovery && (
        <p className="detail-data-warning" role="alert">
          구조화된 문항 데이터 일부를 읽지 못해 기존 문제 본문으로 표시합니다. 수정 화면에서 내용을 확인해 주세요.
        </p>
      )}

      {memoMode && (
        <div className="memo-toolbar">
          <span className="memo-toolbar-label">도구</span>
          <button
            type="button"
            className={`memo-tool ${activeTool === "highlight" ? "active" : ""}`}
            onClick={() => setActiveTool("highlight")}
          >
            <Highlighter size={16} aria-hidden="true" /> 형광펜
          </button>
          <button
            type="button"
            className={`memo-tool ${activeTool === "underline" ? "active" : ""}`}
            onClick={() => setActiveTool("underline")}
          >
            <Underline size={16} aria-hidden="true" /> 밑줄
          </button>
          <button
            type="button"
            className={`memo-tool ${activeTool === "erase" ? "active" : ""}`}
            onClick={() => setActiveTool("erase")}
          >
            <Eraser size={16} aria-hidden="true" /> 지우기
          </button>
          <span className="memo-toolbar-hint">
            텍스트: 드래그 선택 · 이미지: 영역 드래그 · 지우기: 표시 클릭
            {annCount > 0 && ` (${annCount})`}
          </span>
        </div>
      )}

      <QuestionMoveStatus entryId={entry.id} label={questionIdentifier(focusedQuestion) ?? String(focusedQuestion?.displayNumber ?? "")} index={focusedQuestionIndex} total={questionAnchors.length} active={isSheet && !theaterQuestion} />
      {isFocusExpanded && isSheet && (
        <div className={showFocusedGptButton ? "focused-sheet-nav focused-sheet-nav--with-gpt" : "focused-sheet-nav"} aria-label="문제 집중 보기 이동">
          {showFocusedGptButton && focusedQuestion && (
            <Button type="button" className="focused-sheet-gpt-button" data-testid="question-chatgpt-help" onClick={() => {
              gptQuestionReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
              setGptQuestionOpen(true);
            }}>
              GPT 질문 · {normalizeQuestionNumber(String(focusedQuestion.numberLabel ?? focusedQuestion.displayNumber))}번
            </Button>
          )}
          <Button
            type="button"

            onClick={() => moveFocusedQuestion(-1)}
            disabled={focusedQuestionIndex === 0}
          >
            이전
          </Button>
          <strong>
            문제 {questionIdentifier(focusedQuestion) ?? 0}
            <span>{focusedQuestionIndex + 1} / {questionAnchors.length}</span>
          </strong>
          <Button
            type="button"

            onClick={() => moveFocusedQuestion(1)}
            disabled={focusedQuestionIndex >= questionAnchors.length - 1}
          >
            다음
          </Button>
          <Button type="button" onClick={closeFocusView}>
            나가기
          </Button>
        </div>
      )}
      {isFocusExpanded && isWrongAnswer && (
        <div className="focused-sheet-nav focused-sheet-nav--single" aria-label="오답 집중 보기">
          <strong>{getEntryTitle(entry)}</strong>
          <Button type="button" onClick={closeFocusView}>
            나가기
          </Button>
        </div>
      )}

      <div className="detail-scroll" ref={detailScrollRef}>
        {(!originalReading || titleEditing) && <header className={`detail-title-block ${isSheet && detailViewMode === "paper" && !titleEditing ? "detail-title-block--sheet-compact" : ""} ${embeddedSheetReading && !titleEditing ? "detail-title-block--sheet-reading" : ""}`}>
          {titleEditing ? (
            <div className="detail-title-edit">
              <input
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") void handleTitleSave();
                  if (event.key === "Escape") {
                    setTitleDraft(entry.title);
                    setTitleEditing(false);
                  }
                }}
                aria-label="시험지 이름"
                autoFocus
              />
              <Button type="button" onClick={() => void handleTitleSave()}>
                저장
              </Button>
              <Button
                type="button"

                onClick={() => {
                  setTitleDraft(entry.title);
                  setTitleEditing(false);
                }}
              >
                취소
              </Button>
            </div>
          ) : !embeddedSheetReading ? (
            <div className="detail-title-row">
              <h2 className="detail-title">{getEntryTitle(entry)}</h2>
              {isSheet && onTitleChange && (
                <span className="sheet-group-title-hint">{entry.sheetGroup ? `${entry.sheetGroup.groupTitle} · ${entry.sheetGroup.partTitle}` : ""}</span>
              )}
            </div>
          ) : null}
          <div className="detail-meta-row">
            <span className="subject-badge">{entry.subject}</span>
            {isSheet ? (
              <span className="kind-badge kind-badge--sheet">문제지</span>
            ) : isConcept ? (
              <span className="kind-badge kind-badge--concept">개념</span>
            ) : isLecture ? (
              <span className="kind-badge kind-badge--lecture">특강자료</span>
            ) : (
              <span className="kind-badge kind-badge--wrong">오답</span>
            )}
            {hasSuspiciousText && (
              <button
                type="button"
                className="text-review-badge"
                onClick={() => setShowTextReview(true)}
              >
                텍스트 검수 필요 {suspiciousSegments.length}
              </button>
            )}
            {entry.difficulty && entry.difficulty !== "none" && (
              <span className={`difficulty-badge difficulty-badge--${entry.difficulty}`}>
                난이도: {entry.difficulty === "high" ? "상" : entry.difficulty === "medium" ? "중" : "하"}
              </span>
            )}
            {entry.tags.map((t) => (
              <span key={t} className="tag">
                #{t}
              </span>
            ))}
            <span className="detail-date">{formatDate(entry.updatedAt)}</span>
          </div>
        </header>}

        <QuestionWorkspace>
        <section id="detail-study-panel" className="detail-question-section" role="tabpanel" aria-label={`${detailViewMode} 학습 패널`}>
          {showStudyFlow && !isConcept && !isFocusExpanded && (!isSheet || detailViewMode !== "paper") && (
            <details className="detail-study-flow" open><summary>학습 흐름</summary><StudyFlowStrip
              entry={entry}
              focusAvailable={isFocusable}
              onModeChange={handleStudyModeChange}
              onStartFocus={openFocusMode}
              onStartReview={() => onStartReview?.(entry)}
            /></details>
          )}
          {!originalReading && !compactWrongAnswerView && !embeddedSheetReading && <h3 className="section-heading">
            {isFocusExpanded
              ? isSheet ? "문제 집중 보기" : "오답 집중 보기"
              : isConcept
                ? "개념 설명"
                : isLecture
                  ? "특강자료"
                : detailViewMode === "solution"
                  ? "교재형 해설지"
                  : detailViewMode === "learning"
                    ? "특강 노트"
                  : detailViewMode === "analysis"
                    ? "학습 분석"
                    : isSheet ? "교재형 문제지" : "문제지"}
          </h3>}
          {embeddedSheetReading && sheetTocOpen && <nav id="sheet-question-toc" className="sheet-toc sheet-toc--inline" aria-label="문제 번호 목차">
            {questionAnchors.map((block, index) => <button key={block.start} type="button" onClick={() => { setFocusedQuestionIndex(index); scrollToQuestion(block.start); }}>{questionIdentifier(block) ?? block.displayNumber}</button>)}
          </nav>}
          {isSheet && !isFocusExpanded && detailViewMode === "paper" && !originalReading && !embeddedSheetReading && (
            <div className="sheet-reading-tools">
              <div className="sheet-selection-tools">
                {selectionMode && (
                  <span className="sheet-selection-hint">문항을 선택하세요.</span>
                )}
              </div>
              {questionAnchors.length > 0 && (
                <>
                  <Button type="button" size="compact" aria-expanded={sheetTocOpen} onClick={() => setSheetTocOpen((value) => !value)}>문항 목록</Button>
                  {sheetTocOpen && <nav className="sheet-toc" aria-label="문제 번호 목차">
                    {questionAnchors.map((block, index) => (
                      <button key={block.start} type="button" onClick={() => { setFocusedQuestionIndex(index); scrollToQuestion(block.start); }}>
                        {questionIdentifier(block) ?? block.displayNumber}
                      </button>
                    ))}
                  </nav>}
                </>
              )}
            </div>
          )}
          {(isConcept || isLecture) && onSimilarQuestionLinksChange ? (
            <SimilarQuestionLinksPanel
              sourceEntry={entry}
              links={entry.similarQuestionLinks ?? []}
              items={questionBankItems}
              onOpen={(entryId, questionNumber) => onOpenQuestionTarget?.(entryId, questionNumber)}
              onChange={(links) => onSimilarQuestionLinksChange(entry, links)}
              label="전체 관련 문제"
              aiProviderStatus={aiProviderStatus}
              onOpenAiSettings={() => onOpenSettings?.("gpt-mcp")}
            />
          ) : null}
          {isLecture ? (
            <LectureReaderView
              onImportLecture={onImportLecture}
              onEditLecture={onEdit}
              onChecklistChange={onChecklistChange}
              entry={entry}
              onWikiLinkClick={onWikiLinkClick}
              existingTargets={existingTargets}
              entries={allEntries}
              onOpenLinkedEntry={onOpenEntry}
              layout={viewPreferences?.lectureLayout ?? "document"}
              onLayoutChange={(layout) => onViewPreferencesChange?.({ lectureLayout: layout })}
              blockDefaultState={viewPreferences?.lectureBlockDefaultState ?? "first"}
            />
          ) : !isFocusExpanded && !isConcept ? (
            detailViewMode === "solution" ? (
              <div className="solution-learning-layout">
                <div className="solution-learning-main">
                  <SolutionBookView
                    entry={entry}
                    hideAnswers={hideAnswers}
                    onToggleHideAnswers={() => updateViewPreference("hideAnswers", !hideAnswers)}
                    onWikiLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                  />
                </div>
                <LearningContentPanel
                  onChecklistChange={onChecklistChange}
                  entry={entry}
                  onWikiLinkClick={onWikiLinkClick}
                  existingTargets={existingTargets}
                  onGenerateLecture={onQuickGptSolution}
                  onImportLecture={onImportLecture}
                  onAutoCreateLecture={handleAutoCreateLecture}
                  onEditLecture={onEdit}
                />
              </div>
            ) : detailViewMode === "analysis" ? (
              <StudyAnalysisView entry={entry} />
            ) : detailViewMode === "learning" ? (
              <LearningContentPanel
                  onChecklistChange={onChecklistChange}
                entry={entry}
                variant="main"
                onWikiLinkClick={onWikiLinkClick}
                existingTargets={existingTargets}
                onGenerateLecture={onQuickGptSolution}
                onImportLecture={onImportLecture}
                onAutoCreateLecture={handleAutoCreateLecture}
                onEditLecture={onEdit}
              />
            ) : (
              <>
                {!isSheet && Boolean(entry.sourcePageImages?.length) && <nav className="exam-source-view-switch" aria-label="학습 문제 보기 방식"><button type="button" aria-pressed={showOriginalStudy} onClick={() => setOriginalStudyChoice({ entryId: entry.id, original: true })}>원본 문제지</button><button type="button" aria-pressed={!showOriginalStudy} onClick={() => setOriginalStudyChoice({ entryId: entry.id, original: false })}>문항 텍스트</button></nav>}
                {isSheet && problemSheetDisplayMode === "exam" && !entry.sourcePageImages?.length && <p role="status">원본 PDF 페이지가 연결되지 않아 텍스트를 재배치해 표시합니다. 원본 배치로 넘겨 보려면 PDF의 전체 페이지 이미지를 함께 가져와 주세요.</p>}
                {showOriginalStudy && Boolean(entry.sourcePageImages?.length) ? <OriginalPageStudyView key={entry.id} entry={presentationEntry} hidden={hideAnswers} onSaveHotspots={onSaveSolutionHotspots} onToggleImmersive={() => setOriginalImmersiveEntryId(value => value === entry.id ? null : entry.id)} immersive={originalImmersive}
                  initialPageIndex={resumeReading?.updatedAt === entry.updatedAt ? resumeReading.originalPage : undefined}
                  onPageChange={rememberOriginalPage}
                  currentQuestionKey={originalStudyQuestions[focusedQuestionIndex] ? solutionQuestionKey(originalStudyQuestions[focusedQuestionIndex]) : undefined}
                  onCurrentQuestionChange={key => {
                    const matches = originalStudyQuestions.flatMap((question, index) => solutionQuestionKey(question) === key ? [index] : []);
                    if (matches.length === 1) setFocusedQuestionIndex(matches[0]);
                  }} /> : <StudyZoomViewport storageKey={getQuestionZoomStorageKey(entry.id, "paper")}>
                  <StudyPaperView
                    entry={presentationEntry}
                    compact={compactWrongAnswerView}
                    showCover={!embeddedSheetReading}
                    memoMode={memoMode}
                    activeTool={activeTool}
                    onAnnotationsChange={onAnnotationsChange}
                    onWikiLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                    sheetLayout={isSheet ? sheetLayout : "single"}
                    searchQuery={isSheet ? sheetSearch : ""}
                    suspiciousSegments={suspiciousSegments}
                    onOpenQuestionTheater={isSheet ? openTheaterMode : undefined}
                    onToggleQuestionImportant={isSheet ? handleToggleQuestionImportant : undefined}
                    onQuestionDifficultyScoreChange={
                      isSheet ? handleQuestionDifficultyScoreChange : undefined
                    }
                    selectionMode={selectionMode}
                    selectedQuestionNumbers={selectedQuestionNumbers}
                    onToggleQuestionSelected={toggleQuestionSelected}
                    displayMode={isSheet ? problemSheetDisplayMode : "questions"}
                    revealedAnswerNumbers={revealedAnswerNumbers}
                    onToggleAnswerReveal={toggleQuestionAnswerReveal}
                    onOpenQuestionSolution={openSolutionForQuestion}
                    paperNavigation={isSheet ? examPreferences?.paperNavigation : "vertical-pages"}
                    paperPresentation={isSheet ? examPreferences?.paperPresentation : "a4"}
                    currentQuestionNumber={questionIdentifier(focusedQuestion) ?? undefined}
                    onCurrentQuestionChange={number => {
                      const index = questionAnchors.findIndex(question => questionIdentifier(question) === number);
                      if (index >= 0) setFocusedQuestionIndex(index);
                    }}
                  />
                </StudyZoomViewport>}
                {!originalReading && <CollapsibleSection title="학습 내용" defaultOpen={false}>
                  <LearningContentPanel
                  onChecklistChange={onChecklistChange}
                    entry={entry}
                    onWikiLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                    onGenerateLecture={onQuickGptSolution}
                    onImportLecture={onImportLecture}
                    onAutoCreateLecture={handleAutoCreateLecture}
                    onEditLecture={onEdit}
                  />
                </CollapsibleSection>}
              </>
            )
          ) : isSheet && isFocusExpanded ? (
            focusedQuestion ? (
              <>
                <StudyZoomViewport storageKey={getQuestionZoomStorageKey(entry.id, "focus")}>
                  <FocusedQuestionView
                    canonicalQuestion={focusedCanonicalQuestion}
                    canonicalAnnotationContext={getEntryCanonicalAnnotationContext(entry, focusedCanonicalQuestion?.questionNumber, focusedCanonicalQuestion?.section)}
                    legacyQuestion={entry.question}
                    passage={focusedPassage}
                    questionBlock={focusedQuestion}
                    questionImages={entry.questionImages}
                    figures={entry.figures ?? []}
                    annotations={entry.annotations ?? []}
                    memoMode={memoMode}
                    activeTool={activeTool}
                    onAnnotationsChange={onAnnotationsChange}
                    onWikiLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                    showImages={activeStudyPanel === "images"}
                    suspiciousSegments={suspiciousSegments}
                  />
                </StudyZoomViewport>
                {isFocusedQuestionShort && (
                  <FocusedStudyHints
                    nextActionHint={nextActionHint}
                    hints={focusedStudyHints}
                    onRecordCorrect={onReview || onQuestionMetaChange ? () => void handleReviewResult("good") : undefined}
                    saving={reviewSaving !== null}
                  />
                )}
                <div className="focus-panel-tabs" aria-label="집중 보기 패널">
                  <button
                    type="button"
                    className={activeStudyPanel === "question" ? "active" : ""}
                    onClick={() => setActiveStudyPanel("question")}
                  >
                    문제
                  </button>
                  <button
                    type="button"
                    className={activeStudyPanel === "answer" ? "active" : ""}
                    onClick={() => setActiveStudyPanel("answer")}
                    disabled={sheetAnswerKey.length === 0}
                  >
                    답지
                  </button>
                  <button
                    type="button"
                    className={activeStudyPanel === "notes" ? "active" : ""}
                    onClick={() => setActiveStudyPanel("notes")}
                    disabled={!focusedHasNotes}
                  >
                    필기
                  </button>
                  <button
                    type="button"
                    className={activeStudyPanel === "images" ? "active" : ""}
                    onClick={() => setActiveStudyPanel("images")}
                    disabled={focusedImageFilenames.length === 0}
                  >
                    이미지
                  </button>
                </div>
              </>
            ) : (
              <div className="focused-empty-panel">
                표시할 문제를 찾지 못했습니다.
              </div>
            )
          ) : isWrongAnswer && isFocusExpanded ? (
            <>
              <div className="wrong-focus-question">
                <StudyZoomViewport storageKey={getQuestionZoomStorageKey(entry.id, "focus")}>
                  <AnnotatableQuestion
                    key={entry.id}
                    question={entry.question}
                    canonicalAnnotationContext={getEntryCanonicalAnnotationContext(presentationEntry, wrongAnswerCanonicalQuestion?.questionNumber ?? entry.generatedFromQuestionNumber, wrongAnswerCanonicalQuestion?.section)}
                    canonicalSegments={wrongAnswerCanonicalQuestion?.contentSegments ?? (generatedWrongAnswerContent.status === "matched" ? generatedWrongAnswerContent.segments : undefined)}
                    canonicalChoices={wrongAnswerCanonicalQuestion?.choices}
                    canonicalPassage={wrongAnswerCanonicalQuestion?.passage?.text}
                    canonicalReviewRequired={generatedContentReviewRequired || Boolean(originalStudyQuestions.some(question => question.warning?.includes("공통 지문")))}
                    canonicalReviewMessage={originalStudyQuestions.find(question => question.warning?.includes("공통 지문"))?.warning}
                    questionImages={activeStudyPanel === "images" ? entry.questionImages : []}
                    figures={presentationEntry.figures ?? []}
                    annotations={entry.annotations ?? []}
                    memoMode={memoMode}
                    activeTool={activeTool}
                    onAnnotationsChange={onAnnotationsChange}
                    onWikiLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                    sheetLayout="single"
                    searchQuery=""
                    zoomableImages={activeStudyPanel === "images"}
                    suspiciousSegments={suspiciousSegments}
                  />
                </StudyZoomViewport>
              </div>
              {isFocusedQuestionShort && (
                <FocusedStudyHints
                  nextActionHint={nextActionHint}
                  hints={focusedStudyHints}
                    onRecordCorrect={onReview || onQuestionMetaChange ? () => void handleReviewResult("good") : undefined}
                    saving={reviewSaving !== null}
                />
              )}
              <div className="focus-panel-tabs" aria-label="오답 집중 보기 패널">
                <button
                  type="button"
                  className={activeStudyPanel === "question" ? "active" : ""}
                  onClick={() => setActiveStudyPanel("question")}
                >
                  문제
                </button>
                <button
                  type="button"
                  className={activeStudyPanel === "answer" ? "active" : ""}
                  onClick={() => setActiveStudyPanel("answer")}
                  disabled={!hasWrongAnswerText}
                >
                  정답
                </button>
                <button
                  type="button"
                  className={activeStudyPanel === "explanation" ? "active" : ""}
                  onClick={() => setActiveStudyPanel("explanation")}
                  disabled={!hasExplanationContent(entry)}
                >
                  해설
                </button>
                <button
                  type="button"
                  className={activeStudyPanel === "notes" ? "active" : ""}
                  onClick={() => setActiveStudyPanel("notes")}
                  disabled={!wrongAnswerHasNotes}
                >
                  메모
                </button>
                <button
                  type="button"
                  className={activeStudyPanel === "images" ? "active" : ""}
                  onClick={() => setActiveStudyPanel("images")}
                  disabled={entry.questionImages.length === 0}
                >
                  이미지
                </button>
              </div>
            </>
          ) : (
            <AnnotatableQuestion
              key={entry.id}
              question={entry.question}
              canonicalAnnotationContext={getEntryCanonicalAnnotationContext(presentationEntry, wrongAnswerCanonicalQuestion?.questionNumber ?? entry.generatedFromQuestionNumber, wrongAnswerCanonicalQuestion?.section)}
              canonicalSegments={wrongAnswerCanonicalQuestion?.contentSegments ?? (generatedWrongAnswerContent.status === "matched" ? generatedWrongAnswerContent.segments : undefined)}
              canonicalChoices={wrongAnswerCanonicalQuestion?.choices}
              canonicalPassage={wrongAnswerCanonicalQuestion?.passage?.text}
              canonicalReviewRequired={generatedContentReviewRequired || Boolean(originalStudyQuestions.some(question => question.warning?.includes("공통 지문")))}
              canonicalReviewMessage={originalStudyQuestions.find(question => question.warning?.includes("공통 지문"))?.warning}
              questionImages={entry.questionImages}
              figures={presentationEntry.figures ?? []}
              annotations={entry.annotations ?? []}
              memoMode={memoMode}
              activeTool={activeTool}
              onAnnotationsChange={onAnnotationsChange}
              onWikiLinkClick={onWikiLinkClick}
              existingTargets={existingTargets}
              sheetLayout={isSheet && sheetLayout === "columns" ? "columns" : "single"}
              searchQuery={isSheet ? sheetSearch : ""}
              suspiciousSegments={suspiciousSegments}
              sourceEntry={entry}
            />
          )}
        </section>
        </QuestionWorkspace>

        {!originalReading && <SecondaryStudyViews>

        {showPaperSupplementSections && <EntryImportAuditSection entry={entry} onOpenReview={() => handleStudyModeChange("analysis")} />}

        {isFocusExpanded && isSheet && activeStudyPanel === "answer" && sheetAnswerKey.length > 0 && (
          <section className="sheet-study-panel sheet-study-panel--answers">
            <div className="sheet-study-panel-head">
              <h3 className="section-heading">답지</h3>
              <EntryAnswerToolbar
              answerView={answerView}
              hideAnswers={hideAnswers}
              onAnswerViewChange={setAnswerView}
              onHideAnswersChange={value => updateViewPreference("hideAnswers", value)}
            />
            </div>
            <FocusedAnswerPanel
              entry={entry}
              answer={focusedAnswer}
              hideAnswers={hideAnswers}
              existingTargets={existingTargets}
              onWikiLinkClick={onWikiLinkClick}
            />
          </section>
        )}

        {isFocusExpanded && isSheet && activeStudyPanel === "notes" && focusedHasNotes && (
          <section className="sheet-study-panel sheet-study-panel--notes">
            <h3 className="section-heading">필기</h3>
            <FocusedNotesPanel
              entry={entry}
              focusedAnswer={focusedAnswer}
              hasNotes={focusedHasNotes}
              existingTargets={existingTargets}
              onWikiLinkClick={onWikiLinkClick}
            />
          </section>
        )}

        {isFocusExpanded && isWrongAnswer && activeStudyPanel === "answer" && hasWrongAnswerText && (
          <section className="sheet-study-panel sheet-study-panel--answers">
            <h3 className="section-heading">정답</h3>
            <div className="detail-answers-row">
              {entry.myAnswer.trim() && (
                <div className="answer-card answer-card--wrong">
                  <label>내 답</label>
                  <p>
                    <LinkifiedText
                      text={entry.myAnswer}
                      onLinkClick={onWikiLinkClick}
                      existingTargets={existingTargets}
                    />
                  </p>
                </div>
              )}
              {entry.correctAnswer.trim() && (
                <div className="answer-card answer-card--correct">
                  <label>정답</label>
                  <p>
                    <LinkifiedText
                      text={entry.correctAnswer}
                      onLinkClick={onWikiLinkClick}
                      existingTargets={existingTargets}
                    />
                  </p>
                </div>
              )}
            </div>
          </section>
        )}

        {isFocusExpanded && isWrongAnswer && activeStudyPanel === "explanation" && hasExplanationContent(entry) && (
          <section className="sheet-study-panel sheet-study-panel--answers">
            <h3 className="section-heading">해설</h3>
            <div className="explanation-parts-detail">
              {filledParts.map(({ part, index }) => (
                <div key={part.id} className="explanation-part-detail">
                  <h4 className="explanation-part-detail-title">해설 {index + 1}</h4>
                  <ContentBlock
                    text={part.text}
                    images={part.images}
                    variant="fill"
                    onWikiLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {isFocusExpanded && isWrongAnswer && activeStudyPanel === "notes" && wrongAnswerHasNotes && (
          <section className="sheet-study-panel sheet-study-panel--notes">
            <h3 className="section-heading">메모</h3>
            <div className="memo-content">
              <LinkifiedText
                text={entry.memo}
                onLinkClick={onWikiLinkClick}
                existingTargets={existingTargets}
              />
            </div>
          </section>
        )}

        {isConcept && (
          <ConceptChecklistSection
            checklist={entry.checklist ?? []}
            newItemText={newChecklistText}
            onNewItemTextChange={setNewChecklistText}
            onChange={updateChecklist}
            createId={uuidv4}
          />
        )}

        {isSheet && showPaperSupplementSections && sheetAnswerKey.length > 0 && (
          <CollapsibleSection
            title="답안지"
            badge={`${sheetAnswerKey.length}개`}
            defaultOpen={false}
          >
            <EntryAnswerToolbar
              answerView={answerView}
              hideAnswers={hideAnswers}
              onAnswerViewChange={setAnswerView}
              onHideAnswersChange={value => updateViewPreference("hideAnswers", value)}
            />
            <EntryAnswerKey
              entry={entry}
              sheetAnswerKey={sheetAnswerKey}
              answerView={answerView}
              hideAnswers={hideAnswers}
              existingTargets={existingTargets}
              onWikiLinkClick={onWikiLinkClick}
              findQuestionTarget={findQuestionTarget}
              scrollToQuestion={scrollToQuestion}
              renderAssessmentAnswerConfirmation={renderAssessmentAnswerConfirmation}
            />
          </CollapsibleSection>
        )}

        {showPaperSupplementSections && !isSheet && !isConcept && (entry.myAnswer || entry.correctAnswer) && (
          <section className="detail-answers-row">
            {entry.myAnswer && (
              <div className="answer-card answer-card--wrong">
                <label>내 답</label>
                <p>
                  <LinkifiedText
                    text={entry.myAnswer}
                    onLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                  />
                </p>
              </div>
            )}
            {entry.correctAnswer && (
              <div className="answer-card answer-card--correct">
                <label>정답</label>
                <p>
                  <LinkifiedText
                    text={entry.correctAnswer}
                    onLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                  />
                </p>
              </div>
            )}
          </section>
        )}

        {showPaperSupplementSections && !isConcept && (
          <EntryMistakeAnalysisSection
            entry={entry}
            diagnosisStrategy={diagnosisStrategy}
            hasMistakeAnalysis={hasMistakeAnalysis}
          />
        )}

        {showPaperSupplementSections && hasExplanationContent(entry) && (
          <CollapsibleSection
            title="해설"
            badge={explanationBadge}
            defaultOpen={false}
          >
            <div className="explanation-parts-detail">
              {filledParts.map(({ part, index }) => (
                <div key={part.id} className="explanation-part-detail">
                  <h4 className="explanation-part-detail-title">
                    해설 {index + 1}
                  </h4>
                  <ContentBlock
                    text={part.text}
                    images={part.images}
                    variant="fill"
                    onWikiLinkClick={onWikiLinkClick}
                    existingTargets={existingTargets}
                  />
                </div>
              ))}
            </div>
          </CollapsibleSection>
        )}

        {showPaperSupplementSections && entry.memo.trim() && (
          <CollapsibleSection title="텍스트 메모" defaultOpen={false}>
            <div className="memo-content">
              <LinkifiedText
                text={entry.memo}
                onLinkClick={onWikiLinkClick}
                existingTargets={existingTargets}
              />
            </div>
          </CollapsibleSection>
        )}

        {isConcept && (
          <ConceptConnectionsSection
            entry={entry}
            allEntries={allEntries}
            relatedEntries={relatedEntries}
            analytics={conceptAnalytics}
            onOpenEntry={onOpenEntry}
          />
        )}
        </SecondaryStudyViews>}
      </div>
      <ScrollToTopButton containerRef={detailScrollRef} className="scroll-to-top-button--detail" />
      <ReviewExportDialogs>
      <EntryDetailReviewDialogs open={showTextReview} entry={entry} segments={suspiciousSegments} onClose={() => setShowTextReview(false)} onQuestionTextChange={onQuestionTextChange} onStructuredQuestionsChange={onStructuredQuestionsChange} onToast={(message) => pushToast(message, "success")} />
      </ReviewExportDialogs>
      {theaterQuestion && theaterQuestionIndex !== null && (
        <QuestionTheaterView
          canonicalQuestion={theaterCanonicalQuestion}
          passage={theaterPassage}
          questionBlock={theaterQuestion}
          questionIndex={
            selectedReviewQueue?.entryId === entry.id
              ? selectedReviewQueue.currentIndex
              : theaterQuestionIndex
          }
          questionCount={
            selectedReviewQueue?.entryId === entry.id
              ? selectedReviewQueue.questionNumbers.length
              : questionAnchors.length
          }
          answer={theaterAnswer}
          questionMeta={theaterQuestionMeta}
          sourceEntry={entry}
          questionImages={entry.questionImages}
          figures={theaterCanonicalQuestion ? resolveQuestionFigures(entry, theaterCanonicalQuestion) : entry.figures ?? []}
          annotations={entry.annotations ?? []}
          memoMode={memoMode}
          activeTool={activeTool}
          hideAnswers={hideAnswers}
          memo={entry.memo}
          onAnnotationsChange={onAnnotationsChange}
          onWikiLinkClick={onWikiLinkClick}
          existingTargets={existingTargets}
          onPrevious={() => moveTheaterQuestion(-1)}
          onNext={() => moveTheaterQuestion(1)}
          onToggleAnswers={() => updateViewPreference("hideAnswers", !hideAnswers)}
          onToggleImportant={() => handleToggleQuestionImportant(questionIdentifier(theaterQuestion) ?? String(theaterQuestion.displayNumber))}
          onDifficultyScoreChange={(score) =>
            void handleQuestionDifficultyScoreChange(questionIdentifier(theaterQuestion) ?? String(theaterQuestion.displayNumber), score)
          }
          onOpenGptExport={() => {
            gptQuestionReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setGptQuestionOpen(true);
          }}
          onReview={(result) => void handleReviewResult(result, theaterQuestion)}
          reviewSaving={reviewSaving !== null}
          solutionPresentation={viewPreferences?.questionSolutionPresentation ?? "split"}
          onClose={closeTheaterMode}
        />
      )}
      {isSheet && selectionMode && selectedQuestionNumbers.length > 0 && (
        <div className="sheet-selection-action-bar" role="region" aria-label="선택 문항 작업">
          <strong>{selectedQuestionNumbers.length}문제 선택됨</strong>
          <Button type="button" variant="primary" size="compact" onClick={() => openExportHub("chatgpt-share", "selected", true)}>
            MCP 보내기
          </Button>
          <Button type="button" size="compact" onClick={() => void markQuestionsImportant(selectedQuestionNumbers)}>
            중요 표시
          </Button>
          <Button type="button" size="compact" onClick={startSelectedReviewQueue}>
            복습 큐
          </Button>
          <Button type="button" size="compact" onClick={() => setSelectedQuestionNumbers([])}>
            선택 해제
          </Button>
        </div>
      )}
      {isFocusable && focusMode === "closed" && (
        <EntryDetailStudyControls
          questionLabel={isSheet && detailViewMode === "paper" ? questionIdentifier(focusedQuestion) ?? undefined : undefined}
          isSheet={isSheet}
          isConcept={isConcept}
          questionIndex={focusedQuestionIndex}
          questionCount={questionAnchors.length}
          hideAnswers={hideAnswers}
          detailViewMode={detailViewMode}
          difficult={entry.difficult}
          reviewSaving={reviewSaving}
          nextStudyAction={
            nextStudyAction
              ? {
                label: nextStudyAction.label,
                onExecute: () => executeStudyAction(nextStudyAction.id),
              }
              : undefined
          }
          compact={studyControlCompact}
          showModeControls={focusMode !== "closed"}
          quickMemoOpen={quickMemoOpen}
          quickMemoText={quickMemoText}
          onPrevious={() => moveFocusedQuestion(-1)}
          onNext={() => moveFocusedQuestion(1)}
          onToggleAnswers={() => updateViewPreference("hideAnswers", !hideAnswers)}
          onReview={(result) => void handleReviewResult(
            result,
            isSheet && (focusMode !== "closed" || originalReading) ? focusedQuestion : undefined,
          )}
          onToggleDifficult={handleToggleDifficultWithToast}
          onModeChange={handleStudyModeChange}
          onCompactChange={(compact) => updateViewPreference("compactToolbar", compact)}
          onQuickMemoOpenChange={setQuickMemoOpen}
          onQuickMemoTextChange={setQuickMemoText}
          onQuickMemoSubmit={() => void handleQuickMemoSubmit()}
          onOpenGptExport={isSheet && focusedQuestion ? () => {
            gptQuestionReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setGptQuestionOpen(true);
          } : undefined}
        />
      )}
      <EntryDetailViewHelpDialog open={viewHelpOpen} onClose={() => setViewHelpOpen(false)} />

      {chatGptPreferences && onChatGptPreferencesChange && onSyncExportContext && (theaterQuestion || focusedQuestion) && (
        <EntryQuestionGptHelp
          entry={presentationEntry}
          entryId={entry.id}
          question={theaterQuestion ?? focusedQuestion}
          scratchNote={entry.memo}
          open={gptQuestionOpen}
          onOpenChange={setGptQuestionOpen}
          returnFocusRef={gptQuestionReturnFocusRef}
          preferences={chatGptPreferences}
          onPreferencesChange={onChatGptPreferencesChange}
          onSyncExportContext={onSyncExportContext}
          onCheckLocalMcp={onCheckLocalMcp}
          remoteMcpConfigured={remoteMcpConfigured}
          onOpenSettings={onOpenChatGptSettings}
        />
      )}

      <EntryDetailExportDialogs
        entry={entry}
        draftStore={gptSolutionDraftStore}
        onApplyRoundtrip={onApplyGptSolutionRoundtrip}
        onCloseHub={() => setShowExportHub(false)}
        hub={showExportHub && examPrintPreferences && onExamPrintPreferencesChange && onSyncExportContext && chatGptPreferences && onChatGptPreferencesChange ? {
          key: `${entry.id}:${examSession?.id ?? "detail"}:${theaterQuestion ? questionIdentifier(theaterQuestion) : questionIdentifier(focusedQuestion) ?? "none"}:${selectedQuestionNumbers.join(",")}`,
          props: {
            entry: presentationEntry,
            allEntries,
            examSession,
            currentQuestionNumber: theaterQuestion
              ? questionIdentifier(theaterQuestion) ?? String(theaterQuestion.displayNumber)
              : focusedQuestion ? questionIdentifier(focusedQuestion) ?? String(focusedQuestion.displayNumber) : "1",
            selectedQuestionNumbers,
            examPrintPreferences,
            onExamPrintPreferencesChange,
            chatGptPreferences,
            onChatGptPreferencesChange,
            onSyncExportContext,
            onCheckLocalMcp,
            remoteMcpConfigured,
            onOpenSettings: () => onOpenChatGptSettings?.(),
            initialView: exportHubView,
            initialScope: exportHubScope,
            selectionOnly: exportSelectionOnly,
            onToast: message => pushToast(message, "success"),
            onPersistQuestionRender,
            onUpdateQuestionRenderVerification,
          },
        } : undefined}
      />

      {toasts.length > 0 && (
        <div className="study-toast-stack" aria-live="polite">
          {toasts.map((toast) => <Toast key={toast.id} tone={toast.tone}>{toast.message}</Toast>)}
        </div>
      )}
      {isFocusExpanded && (
        <div className="focus-floating-controls" aria-label="집중 보기 빠른 조작">
          <button type="button" onClick={() => setFocusMode("mini")}>
            축소
          </button>
          <button
            type="button"
            onClick={() => cycleFocusTextSize(-1)}
            disabled={focusTextSize === "normal"}
          >
            글자 -
          </button>
          <button
            type="button"
            onClick={() => cycleFocusTextSize(1)}
            disabled={focusTextSize === "xlarge"}
          >
            글자 +
          </button>
          <button type="button" onClick={closeFocusView}>
            나가기
          </button>
        </div>
      )}
      {isFocusMini && (isSheet ? focusedQuestion : isWrongAnswer) && (
        <aside className="focus-mini-player" aria-label="축소된 문제 집중 보기">
          <button type="button" className="focus-mini-main" onClick={() => setFocusMode("expanded")}>
            <strong>{isSheet && focusedQuestion ? `문제 ${questionIdentifier(focusedQuestion) ?? focusedQuestion.displayNumber}` : getEntryTitle(entry)}</strong>
            <span>{isSheet && focusedQuestion ? focusedQuestion.body.trim() || entry.title || "현재 문제" : entry.question.trim() || "현재 오답"}</span>
          </button>
          <div className="focus-mini-actions">
            <button type="button" onClick={() => setFocusMode("expanded")}>
              확대
            </button>
            {isSheet && (
              <button
                type="button"
                onClick={() => moveFocusedQuestion(1)}
                disabled={focusedQuestionIndex >= questionAnchors.length - 1}
              >
                다음
              </button>
            )}
            <button type="button" onClick={closeFocusView}>
              닫기
            </button>
          </div>
        </aside>
      )}
    </div>
    </EntryDetailProvider>
  );
}
