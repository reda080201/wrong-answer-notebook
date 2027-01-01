import ImportAnswerPreview from "./ImportAnswerPreview";
import { generateAiImportText } from "../services/generateAiImportText";
import VisualPaperImportPanel from "./VisualPaperImportPanel";
import { createImportCommitActions, type ImportCommitCallbacks } from "../services/createImportCommitActions";
import { readImportPackage } from "../services/readImportPackage";
import { useVisualPaperImport, type VisualPaperImportCallbacks } from "../hooks/useVisualPaperImport";
import ImportSourceLauncher from "./ImportSourceLauncher";
import ImportImagePreprocessor from "./ImportImagePreprocessor";
import { IconButton } from "../../../shared/ui/IconButton";
import { Button } from "../../../shared/ui/Button";
import { X as CloseIcon } from "lucide-react";
import OperationError from "../../../shared/ui/OperationError";
import MixedPageRoleDialog from "../vision/MixedPageRoleDialog";
import { clearAssessmentCheckpoint } from "../vision/assessmentCheckpoint";
import type { SourceRole } from "../vision/assessmentFlow";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { v4 as uuidv4 } from "uuid";
import { deleteImage } from "../../../api";
import type {
  AiProviderSettings,
  AiProviderStatus,
  EntryFormData,
  PromptTemplate,
  SheetAnswerItem,
  GptMcpPreferences,
  SheetFigureItem,
  Subject,
  WrongAnswerEntry,
} from "../../../types";
import { SUBJECTS } from "../../../types";
import type { SettingsTab } from "../../../components/SettingsModal";
import {
  parseImportedStudyText,
  readImportFile,
  type ImportedStudyDocument,
  type ImportedStudyText,
  type EntryKindResolution,
} from "../../../utils/importStudyText";
import {
  isAppCompatibleEntriesJson,
  isConceptKnowledgeJson,
  tryParseConceptKnowledgeText,
} from "../../../utils/conceptKnowledgeImport";
import {
  classifyImportValidationIssues,
  validateImportedStudyData,
  type ImportInputProvenance,
} from "../../../utils/importValidation";
import { normalizeImportAudit, parseExpectedQuestionNumbers } from "../../../utils/importAudit";
import { buildMathSolutionPrompt, type GptSolutionApplyMode } from "../../../utils/gptSolution";
import { parseQuestionText } from "../../../utils/textLayout";
import ImageField from "../../../components/ImageField";
import ConceptImportPreviewModal from "../../../components/ConceptImportPreviewModal";
import ImportEntriesPreviewModal from "../../../components/ImportEntriesPreviewModal";
import { cloneEntryDraft, mergeEntryDraft } from "../../../features/entries/model/entryDraft";
import Dialog from "../../../shared/ui/Dialog";
import { useAppDialog } from "../../../shared/ui/AppDialogProvider";
import FigureReviewCard from "../../../features/figures/components/FigureReviewCard";
import { useImportFigureUrls } from "../../figures/components/useImportFigureUrls";
import type { SupplementalImportMode } from "../../../features/supplemental-resources/model/supplementalResource";
import { supplementalModeLabel } from "../../../features/supplemental-resources/model/supplementalResource";
import ImportValidationSummary from "./ImportValidationSummary";
import TextReviewSplitView from "./TextReviewSplitView";
import StructuredQuestionReviewEditor from "./StructuredQuestionReviewEditor";
import { removeFigureFromImportDraft } from "../services/importDraftCanonical";
import ImportReviewWorkspace from "./ImportReviewWorkspace";
import ImportAnswerReviewList from "./ImportAnswerReviewList";
import ImportActiveQuestionReview from "./ImportActiveQuestionReview";
import ImportSaveFooter from "./ImportSaveFooter";
import {
  updateImportDraftQuestions,
  updateLegacyImportDraftQuestion,
} from "../services/importSavePolicy";
import { useImportSaveCoordinator } from "../hooks/useImportSaveCoordinator";
import { Maximize2 } from "lucide-react";
import ImportSourcePreview from "./ImportSourcePreview";
import FeatureErrorBoundary from "../../../components/FeatureErrorBoundary";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";

export { VisualPaperImportError } from "../services/visualPaperImportResult";
export type { VisualPaperImportResult } from "../services/visualPaperImportResult";

interface ImportFromGptModalProps extends VisualPaperImportCallbacks, ImportCommitCallbacks {
  onClose: () => void;
  recoveryNotice?: ReactNode;
  commitLocked?: boolean;
  onRecoverCommit?: () => Promise<void>;
  fallbackSubject: Subject;
  promptTemplates?: PromptTemplate[];
  aiProvider?: AiProviderSettings;
  aiProviderStatus?: AiProviderStatus | null;
  onGenerateWithAi?: (prompt: string, inputText: string, imageFilenames: string[]) => Promise<string>;
  selectedPromptTemplateId?: string;
  onPromptTemplateSelect?: (templateId: string) => void;
  onSavePromptTemplate?: (template: PromptTemplate) => Promise<void>;
  sourceEntry?: WrongAnswerEntry;
  mode?: "import" | "solution" | "supplemental";
  supplementalMode?: SupplementalImportMode;
  onOpenSettings?: (tab?: SettingsTab) => void;
  gptMcpPreferences?: GptMcpPreferences;
}

function cloneDraft(data: Partial<EntryFormData>): Partial<EntryFormData> {
  return cloneEntryDraft(mergeEntryDraft(data));
}

export function entryKindAutoLabel(entryKind: EntryFormData["entryKind"]): string {
  if (entryKind === "lecture") return "특강자료로 자동 판정됨";
  if (entryKind === "concept") return "개념노트로 자동 판정됨";
  if (entryKind === "wrong_answer") return "개별 오답으로 자동 판정됨";
  return "문제지로 자동 판정됨";
}

function withExpectedQuestionNumbers(
  data: Partial<EntryFormData>,
  expectedQuestionNumbers: string[],
): Partial<EntryFormData> {
  if (!expectedQuestionNumbers.length) return data;
  const sourceAudit = data.importAudit;
  const importAudit = normalizeImportAudit(
    {
      expectedQuestionNumbers,
      uncertainQuestionNumbers: sourceAudit?.uncertainQuestionNumbers ?? [],
      ...(typeof sourceAudit?.handwritingExcluded === "boolean" ? { handwritingExcluded: sourceAudit.handwritingExcluded } : {}),
    },
    {
      question: data.question,
      answerKey: data.answerKey,
      figures: data.figures,
    },
  );
  return { ...data, importAudit };
}

function expectedPromptInstruction(expectedQuestionNumbers: string[]): string {
  if (!expectedQuestionNumbers.length) return "";
  return [
    "",
    "추가 사용자 기준:",
    `- 예상 문제 번호는 ${expectedQuestionNumbers.join(", ")} 입니다.`,
    "- 이 번호가 모두 감지되는지 audit.expectedQuestionNumbers와 audit.missingQuestionNumbers에 반드시 반영하세요.",
  ].join("\n");
}

export default function ImportFromGptModal({
  onClose,
  onApply,
  onApplyEntries,
  onOpenWorkspace,
  recoveryNotice,
  commitLocked = false,
  onRecoverCommit,
  fallbackSubject,
  promptTemplates = [],
  aiProvider,
  aiProviderStatus,
  onGenerateWithAi,
  onAnalyzeVisualFile,
  onAnalyzeVisualFiles,
  onDiscardAssetSession,
  selectedPromptTemplateId,
  onPromptTemplateSelect,
  onSavePromptTemplate,
  sourceEntry,
  mode = "import",
  supplementalMode = "answer_and_solution",
  onOpenSettings,
  gptMcpPreferences,
}: ImportFromGptModalProps) {
  const { prompt } = useAppDialog();
  const importReviewExpanded = gptMcpPreferences?.importReviewExpanded ?? true;
  const importDetailOpen = !(gptMcpPreferences?.importDetailCollapsedByDefault ?? true);
  const isSolutionMode = mode === "solution" && Boolean(sourceEntry);
  const isSupplementalMode = mode === "supplemental" && Boolean(sourceEntry);
  const solutionPrompt = useMemo(() => sourceEntry ? buildMathSolutionPrompt(sourceEntry) : "", [sourceEntry]);
  const availablePromptTemplates = useMemo(
    () =>
      isSolutionMode
        ? [
            {
              id: "builtin-math-solution-quick",
              name: "수학 해설 JSON",
              content: solutionPrompt,
              builtIn: true,
            },
          ]
        : promptTemplates,
    [isSolutionMode, promptTemplates, solutionPrompt],
  );
  const defaultPromptId = isSolutionMode
    ? availablePromptTemplates[0]?.id ?? ""
    : selectedPromptTemplateId ?? availablePromptTemplates[0]?.id ?? "";
  const [hasUnsavedInput, setHasUnsavedInput] = useState(false);
  const [rawText, setRawText] = useState("");
  const [textFallbackInput, setTextFallbackInput] = useState<string | null>(null);
  const [inlineReviewOpen, setInlineReviewOpen] = useState(false);
  const [importInputMode, setImportInputMode] = useState<"gpt" | "file" | "direct" | "visual">(isSolutionMode || isSupplementalMode ? "gpt" : "file");
  const [filename, setFilename] = useState<string | undefined>();
  const [images, setImages] = useState<string[]>([]);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const [promptViewerOpen, setPromptViewerOpen] = useState(false);
  const [watchClipboard, setWatchClipboard] = useState(false);
  const [applyMode, setApplyMode] = useState<GptSolutionApplyMode>("fill");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [discardAssessmentOpen, setDiscardAssessmentOpen] = useState(false);
  const [pendingVisualFiles, setPendingVisualFiles] = useState<File[]>([]);
  const [visualAssessmentEnabled, setVisualAssessmentEnabled] = useState(true);
  const [visualSourceRoles, setVisualSourceRoles] = useState<SourceRole[]>([]);
  const [activePromptId, setActivePromptId] = useState(defaultPromptId);
  const [draft, setDraft] = useState<Partial<EntryFormData> | null>(null);
  const draftRef = useRef(draft);
  useLayoutEffect(() => { draftRef.current = draft; }, [draft]);
  const [draftOverride, setDraftOverride] = useState<Partial<EntryFormData> | null>(null);
  const [assetFiles, setAssetFiles] = useState<File[]>([]);
  const [entryKindResolution, setEntryKindResolution] = useState<EntryKindResolution | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [batchImport, setBatchImport] = useState<ImportedStudyDocument | null>(null);
  const [structuredReviewError, setStructuredReviewError] = useState<string | null>(null);
  const [expectedQuestionInput, setExpectedQuestionInput] = useState("");
  const [dismissedConceptPreviewKey, setDismissedConceptPreviewKey] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [reviewWorkspaceOpen, setReviewWorkspaceOpen] = useState(false);
  const [activeReviewQuestionIndex, setActiveReviewQuestionIndex] = useState(0);
  const [zipProgress, setZipProgress] = useState<{ phase: string; completed: number; total: number } | null>(null);
  const visualFileInputRef = useRef<HTMLInputElement>(null);
  const {
    pageReview, visualProgress, visualResult, visualCleanupSession, visualCleanupError, failedVision,
    retryVisualCleanup, analyzeVisualPaper, discardCurrentVisualSession, cancelVisualAnalysis,
    preserveVisualSession, updateVisionDraft,
  } = useVisualPaperImport({
    fallbackSubject, draft, draftRef, visualSourceRoles, visualAssessmentEnabled,
    onAnalyzeVisualFile, onAnalyzeVisualFiles, onDiscardAssetSession, onOpenWorkspace, onClose,
    setAiGenerating, setOperationError, setHasUnsavedInput,
    onDraftReady: ({ text, entry, message }) => {
      setRawText(text);
      setFilename("visual-paper-import.json");
      setDraftOverride(entry);
      setBatchImport(null);
      setEntryKindResolution(null);
      setImportWarnings([]);
      setImages([]);
      setCopyMessage(message);
    },
  });
  const resolveFigureUrl = useImportFigureUrls(assetFiles, visualResult?.assetSession);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const zipAbortRef = useRef<AbortController | null>(null);
  const [previousSourceDraft, setPreviousSourceDraft] = useState<Partial<EntryFormData> | null | undefined>(undefined);
  const [previousExpectedNumbersKey, setPreviousExpectedNumbersKey] = useState<string | undefined>(undefined);
  const [previousPromptDefault, setPreviousPromptDefault] = useState(defaultPromptId);
  const [previousEntryKindInputs, setPreviousEntryKindInputs] = useState<{
    parsed: ImportedStudyText | null;
    draftOverride: Partial<EntryFormData> | null;
    batchImport: ImportedStudyDocument | null;
  } | undefined>(undefined);
  const preserveSupplementalImagesRef = useRef(false);
  // Supplemental drafts can be cancelled after an image was removed from the UI.
  // Keep the complete set created by this modal so those final-store files are not orphaned.
  const createdSupplementalImagesRef = useRef(new Set<string>());
  const importSaveCoordinator = useImportSaveCoordinator({
    onError: (message) => setOperationError(message),
  });
  const saving = importSaveCoordinator.busy;
  const rememberSupplementalImages = (filenames: string[]) => {
    if (!isSupplementalMode) return;
    filenames.forEach((filename) => createdSupplementalImagesRef.current.add(filename));
  };
  const conceptImportValue = useMemo(() => {
    if (batchImport || draftOverride || zipProgress) return null;
    const parsedValue = tryParseConceptKnowledgeText(rawText);
    if (!parsedValue) return null;
    return isConceptKnowledgeJson(parsedValue) || isAppCompatibleEntriesJson(parsedValue)
      ? parsedValue
      : null;
  }, [batchImport, draftOverride, rawText, zipProgress]);
  const conceptImportKey = conceptImportValue ? rawText : "";
  const shouldShowConceptPreview = Boolean(
    conceptImportValue &&
    onApplyEntries &&
    conceptImportKey !== dismissedConceptPreviewKey,
  );

  const parsedResult = useMemo<{ parsed: ImportedStudyText | null; error: string | null }>(() => {
    if (conceptImportValue || batchImport || draftOverride || zipProgress) return { parsed: null, error: null };
    if (!rawText.trim()) return { parsed: null, error: null };
    try {
      return { parsed: parseImportedStudyText(rawText, filename, fallbackSubject, textFallbackInput === rawText), error: null };
    } catch (parseError) {
      return {
        parsed: null,
        error: parseError instanceof Error ? parseError.message : "가져오기 데이터를 검증하지 못했습니다.",
      };
    }
  }, [batchImport, conceptImportValue, draftOverride, fallbackSubject, filename, rawText, textFallbackInput, zipProgress]);
  const parsed = parsedResult?.parsed ?? null;
  const error = parsedResult?.error ?? operationError;
  const expectedQuestionParse = useMemo(
    () => parseExpectedQuestionNumbers(expectedQuestionInput),
    [expectedQuestionInput],
  );
  const expectedQuestionNumbers = useMemo(
    () => (expectedQuestionParse.error ? [] : expectedQuestionParse.numbers),
    [expectedQuestionParse],
  );

  if (previousPromptDefault !== defaultPromptId) {
    setPreviousPromptDefault(defaultPromptId);
    setActivePromptId(defaultPromptId);
  }

  const sourceDraft = useMemo(
    () => draftOverride ? cloneDraft(draftOverride) : parsed ? cloneDraft(parsed.data) : null,
    [draftOverride, parsed],
  );
  const sourceDraftWithExpectedNumbers = useMemo(
    () => sourceDraft ? withExpectedQuestionNumbers(sourceDraft, expectedQuestionNumbers) : null,
    [expectedQuestionNumbers, sourceDraft],
  );

  if (previousSourceDraft !== sourceDraft) {
    setPreviousSourceDraft(sourceDraft);
    setDraft(sourceDraftWithExpectedNumbers);
    setActiveReviewQuestionIndex(0);
    setStructuredReviewError(null);
  }

  const expectedNumbersKey = JSON.stringify(expectedQuestionNumbers);
  if (previousExpectedNumbersKey !== expectedNumbersKey) {
    setPreviousExpectedNumbersKey(expectedNumbersKey);
    if (previousSourceDraft === sourceDraft) setDraft((current) => {
      if (!current) return current;
      if (expectedQuestionNumbers.length) return withExpectedQuestionNumbers(current, expectedQuestionNumbers);
      const baselineAudit = sourceDraft?.importAudit;
      return baselineAudit ? { ...current, importAudit: baselineAudit } : current;
    });
  }

  if (previousEntryKindInputs?.parsed !== parsed || previousEntryKindInputs.draftOverride !== draftOverride || previousEntryKindInputs.batchImport !== batchImport) {
    setPreviousEntryKindInputs({ parsed, draftOverride, batchImport });
    if (!draftOverride && !batchImport) setEntryKindResolution(parsed?.entryKindResolution ?? null);
  }

  useEffect(() => {
    if (!watchClipboard) return;
    let cancelled = false;
    let lastText = rawText;
    const readClipboard = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (cancelled || !text.trim() || text === lastText) return;
        lastText = text;
      setHasUnsavedInput(true);
      setRawText(text);
        setFilename(undefined);
        setDraftOverride(null);
        setBatchImport(null);
        setEntryKindResolution(null);
        setImportWarnings([]);
        setOperationError(null);
        setCopyMessage("클립보드에서 GPT 답변을 가져왔습니다.");
      } catch {
        if (!cancelled) {
          setWatchClipboard(false);
          setOperationError("클립보드 읽기 권한이 없어 자동 대기를 중지했습니다. 직접 붙여넣어 주세요.");
        }
      }
    };
    void readClipboard();
    const timer = window.setInterval(readClipboard, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [rawText, watchClipboard]);

  const activePrompt = availablePromptTemplates.find((template) => template.id === activePromptId);
  const activePromptContent = `${activePrompt?.content ?? ""}${expectedPromptInstruction(expectedQuestionNumbers)}`;
  const question = draft?.question ?? "";
  const answerKey = draft?.answerKey ?? [];
  const figures = draft?.figures ?? [];
  const hasMemo = Boolean(draft?.memo?.trim());
  const questionBlocks = useMemo(() => parseQuestionText(question), [question]);
  const questionCount = draft?.structuredQuestions?.length
    ?? questionBlocks.filter((block) => block.kind === "question").length;
  const validationContext = useMemo(() => ({
    provenance: importInputMode as ImportInputProvenance,
    requireHandwritingAttestation: importInputMode !== "direct",
  }), [importInputMode]);
  const validationReport = useMemo(() => (draft ? validateImportedStudyData(draft, validationContext) : null), [draft, validationContext]);
  const validationPolicy = useMemo(
    () =>
      validationReport
        ? classifyImportValidationIssues(validationReport)
        : { blocking: [], confirmable: [], other: [] },
    [validationReport],
  );
  const hasBlockingValidationIssues = validationPolicy.blocking.length > 0;
  const hasConfirmableValidationIssues = validationPolicy.confirmable.length > 0;
  const hasSupplementalContent = Boolean(
    draft?.answerKey?.length ||
    draft?.explanationParts?.some((part) => part.text.trim() || part.images.length) ||
    draft?.figures?.length ||
    draft?.sourcePageImages?.length ||
    draft?.questionImages?.length ||
    draft?.learningBlocks?.length,
  );
  const hasStructuredSupplementalContent = Boolean(
    draft?.answerKey?.length ||
    draft?.explanationParts?.some((part) => part.text.trim()) ||
    draft?.figures?.length ||
    draft?.learningBlocks?.length,
  );
  const hasDraftContent = isSupplementalMode
    ? hasSupplementalContent
    : draft?.entryKind === "lecture"
    ? Boolean(draft.title?.trim() || draft.question?.trim() || draft.learningBlocks?.length)
    : draft?.entryKind === "concept"
      ? Boolean(draft.title?.trim() || draft.question?.trim())
      : Boolean(draft?.question?.trim());
  const applyBlockReason = useMemo(() => {
    if (!draft?.entryKind && !isSupplementalMode) return "항목 종류를 확인해야 합니다.";
    if (isSupplementalMode && supplementalMode !== "source_pages" && !hasStructuredSupplementalContent) return "답지·해설 이미지만으로는 정답을 추측하지 않습니다. JSON을 제공하거나 AI 판독을 실행해 주세요.";
    if (!hasDraftContent) return isSupplementalMode ? "추가할 정답·해설·그림·원본 페이지가 없습니다." : draft?.entryKind === "lecture" ? "본문이나 특강 블록이 없습니다." : "본문이나 특강 블록이 없습니다.";
    if (structuredReviewError) return structuredReviewError;
    if (hasBlockingValidationIssues) return "누락 문항 검증 오류가 있습니다.";
    if (zipProgress) return "ZIP 이미지 연결이 완료되지 않았습니다.";
    return null;
  }, [draft, hasBlockingValidationIssues, hasDraftContent, hasStructuredSupplementalContent, isSupplementalMode, structuredReviewError, supplementalMode, zipProgress]);
  const canApply = !applyBlockReason;
  const aiImageFilenames = isSolutionMode && sourceEntry ? sourceEntry.questionImages : images;
  const detectedFormat = draftOverride || batchImport ? "json" : parsed?.detectedFormat;
  const hasAiVisionImages = aiImageFilenames.length > 0;
  const canUseAiProvider = Boolean(
    onGenerateWithAi &&
    aiProvider &&
    aiProvider.enabled &&
    aiProvider.type !== "manual" &&
    aiProviderStatus?.available,
  );
  const canRunTextAiProvider = Boolean(canUseAiProvider && !aiGenerating);
  const canRunVisionAiProvider = Boolean(canUseAiProvider && hasAiVisionImages && !aiGenerating);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!(await discardCurrentVisualSession())) return;
    setOperationError(null);
    try {
      setHasUnsavedInput(true);
      setRawText(await readImportFile(file));
      setFilename(file.name);
      setDraftOverride(null);
      setBatchImport(null);
      setEntryKindResolution(null);
      setImportWarnings([]);
    } catch (fileError) {
      setOperationError(
        fileError instanceof Error && fileError.message
          ? fileError.message
          : "파일을 읽지 못했습니다.",
      );
    }
  };

  const copyPrompt = async () => {
    if (!activePrompt) return;
    try {
      await navigator.clipboard.writeText(activePromptContent);
      setCopyMessage("프롬프트를 복사했습니다.");
    } catch {
      setCopyMessage("클립보드 복사에 실패했습니다.");
    }
  };

  const readClipboardNow = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setOperationError("클립보드에 가져올 텍스트가 없습니다.");
        return;
      }
      setHasUnsavedInput(true);
        setRawText(text);
      setFilename(undefined);
      setDraftOverride(null);
      setBatchImport(null);
      setEntryKindResolution(null);
      setImportWarnings([]);
      setOperationError(null);
      setCopyMessage("클립보드에서 가져왔습니다.");
    } catch {
      setOperationError("클립보드에서 읽지 못했습니다. GPT 답변을 직접 붙여넣어 주세요.");
    }
  };

  const generateWithAiProvider = async (mode: "text" | "vision") => {
    if (!activePrompt || !onGenerateWithAi) return;
    setAiGenerating(true);
    setOperationError(null);
    try {
      const { text, concept } = await generateAiImportText({
        generate: onGenerateWithAi,
        prompt: activePromptContent,
        rawText,
        solutionEntry: isSolutionMode ? sourceEntry : undefined,
        imageFilenames: mode === "vision" ? aiImageFilenames : [],
        mode,
        fallbackSubject,
        validationContext,
      });
      setHasUnsavedInput(true);
      setRawText(text);
      setFilename("gemini.json");
      setDraftOverride(null);
      setBatchImport(null);
      setEntryKindResolution(null);
      setImportWarnings([]);
      if (concept) setDismissedConceptPreviewKey("");
      setCopyMessage(concept ? "AI로 정리한 개념 자료를 가져왔습니다." : "AI로 정리한 자료를 가져왔습니다.");
    } catch (aiError) {
      setOperationError(
        `${
          aiError instanceof Error && aiError.message
            ? aiError.message
            : "AI 요청에 실패했습니다."
        } 기존 설정은 유지됩니다. AI 답변을 직접 붙여넣을 수도 있습니다.`,
      );
    } finally {
      setAiGenerating(false);
    }
  };

  const handleAllInOneFiles = async (fileList: FileList | null) => {
    const files = Array.from(fileList ?? []);
    if (!files.length) return;
    setOperationError(null);
    setZipProgress({ phase: "inspect", completed: 0, total: 0 });
    try {
      setHasUnsavedInput(true);
      const controller = new AbortController();
      zipAbortRef.current = controller;
      const { jsonText, jsonName, document: linkedDocument } = await readImportPackage(files, fallbackSubject, {
        signal: controller.signal,
        onProgress: setZipProgress,
      });
      setRawText(jsonText);
      setFilename(jsonName);
      if (linkedDocument.entries.length === 1) {
        setBatchImport(null);
        setDraftOverride(linkedDocument.entries[0]);
        setAssetFiles(linkedDocument.assetFiles ?? []);
        setEntryKindResolution(linkedDocument.entryKindResolutions?.[0] ?? null);
      } else {
        if (!onApplyEntries) throw new Error("이 화면에서는 여러 항목 저장을 지원하지 않습니다.");
        setDraftOverride(null);
        setAssetFiles([]);
        setEntryKindResolution(null);
        setBatchImport(linkedDocument);
      }
      setImportWarnings(linkedDocument.warnings ?? []);
      const figureCount = linkedDocument.entries.reduce(
        (sum, entry) => sum + (entry.figures?.length ?? 0),
        0,
      );
      setCopyMessage(`올인원 가져오기 완료: ${linkedDocument.entries.length}개 항목 · 도표/그림 ${figureCount}개 감지`);
    } catch (allInOneError) {
      setOperationError(allInOneError instanceof DOMException && allInOneError.name === "AbortError" ? "가져오기를 취소했습니다." : allInOneError instanceof Error ? allInOneError.message : "올인원 파일을 가져오지 못했습니다.");
    } finally {
      zipAbortRef.current = null;
      setZipProgress(null);
    }
  };

  const savePromptTemplate = async () => {
    if (!onSavePromptTemplate || !activePrompt) return;
    const name = await prompt({
      title: "프롬프트 템플릿 저장",
      message: "저장할 프롬프트 템플릿 이름을 입력하세요.",
      defaultValue: activePrompt.name,
    });
    if (!name?.trim()) return;
    await onSavePromptTemplate({
      id: uuidv4(),
      name: name.trim(),
      content: activePrompt.content,
    });
    setCopyMessage("프롬프트 템플릿을 저장했습니다.");
  };

  const updateAnswer = (id: string, patch: Partial<SheetAnswerItem>) => {
    setDraft((current) => ({
      ...current,
      answerKey: (current?.answerKey ?? []).map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    }));
  };

  const removeAnswer = (id: string) => {
    setDraft((current) => ({
      ...current,
      answerKey: (current?.answerKey ?? []).filter((item) => item.id !== id),
    }));
  };

  const updateFigure = (id: string, patch: Partial<SheetFigureItem>) => {
    setDraft((current) => ({
      ...current,
      figures: (current?.figures ?? []).map((figure) =>
        figure.id === id ? { ...figure, ...patch } : figure,
      ),
    }));
  };

  const removeFigure = (id: string) => {
    setDraft((current) => current ? removeFigureFromImportDraft(current, id) : current);
  };

  const updateLegacyQuestionText = (value: string) => {
    setDraft((current) => {
      if (!current) return current;
      try {
        const updated = updateLegacyImportDraftQuestion(current, value);
        setStructuredReviewError(null);
        return updated;
      } catch (error) {
        setStructuredReviewError(error instanceof Error ? error.message : "본문 연결을 확인할 수 없습니다.");
        return current;
      }
    });
  };

  const isDirty = useMemo(() => Boolean(
    hasUnsavedInput || (draft && sourceDraft && JSON.stringify(draft) !== JSON.stringify(sourceDraft)),
  ), [hasUnsavedInput, draft, sourceDraft]);

  const discardAndClose = async () => {
    if (saving || aiGenerating) return;
    if (!(await discardCurrentVisualSession(true))) return;
    if (isSupplementalMode && !preserveSupplementalImagesRef.current) {
      void Promise.all(
        [...createdSupplementalImagesRef.current].map((filename) =>
          deleteImage(filename).catch(() => undefined),
        ),
      );
    }
    onClose();
  };

  const handleClose = () => {
    if (commitLocked) { onClose(); return; }
    if (saving) return;
    if (aiGenerating) {
      cancelVisualAnalysis(true);
      return;
    }
    if (isDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    void discardAndClose();
  };

  const runCommit = (action: "apply" | "quickSave" | "openWorkspace") => createImportCommitActions({
    draft, canApply, applyBlockReason, validationContext, isSupplementalMode, isSolutionMode,
    images, visualResult, sourceEntry, assetFiles, filename, applyMode,
    supplementalImages: () => [...createdSupplementalImagesRef.current],
    onApply, onApplyEntries, onOpenWorkspace, setOperationError,
    runSave: importSaveCoordinator.run,
    onSaved: async () => {
      if (isSupplementalMode) preserveSupplementalImagesRef.current = true;
      if (visualResult?.assetSession) preserveVisualSession();
      await discardAndClose();
    },
    onWorkspaceOpened: () => {
      if (visualResult?.assetSession) preserveVisualSession();
      onClose();
    },
  })[action]();
  const apply = () => runCommit("apply");
  const quickSave = () => runCommit("quickSave");
  const openWorkspace = () => runCommit("openWorkspace");

  return (
    <>
      {pageReview && <MixedPageRoleDialog sources={pageReview.sources} onConfirm={roles => pageReview.finish(roles)} onCancel={() => pageReview.finish(null)} />}
      <Dialog
        open
        onClose={handleClose}
        className={`form-modal form-modal--wide import-modal${!isSolutionMode && !isSupplementalMode ? " import-modal--with-tabs" : ""}`}
        title={isSolutionMode ? "GPT 해설 빠른 가져오기" : isSupplementalMode ? `${supplementalModeLabel(supplementalMode)} · ${sourceEntry?.title ?? "문제지"}` : "시험지 가져오기"}
        ariaLabel={isSolutionMode ? "GPT 해설 빠른 가져오기" : isSupplementalMode ? "기존 문제지에 추가 자료 연결" : "시험지 가져오기"}
        scrollMode="custom"
        closeDisabled={saving}
        busy={saving || aiGenerating}
        header={<div className="import-modal-header-actions">
            <Button type="button" size="compact" onClick={() => setHelpOpen(true)}>
              가져오기 도움말
            </Button>
            {onOpenSettings && (
              <Button type="button" size="compact" onClick={() => onOpenSettings("gpt-mcp")}>
                설정
              </Button>
            )}
            <IconButton label="닫기" onClick={handleClose}><CloseIcon size={18} aria-hidden="true" /></IconButton>
          </div>}
        footer={<div className="import-modal-footer">
          {draft && !canApply && applyBlockReason && <p className="import-apply-reason" role="status">{applyBlockReason}</p>}
          {importInputMode === "visual" && !draft && !commitLocked ? (
            <div className="form-footer import-analysis-footer">
              <p className="form-hint" role="status">{aiGenerating ? "분석 중입니다. 취소하면 진행을 중단합니다." : !pendingVisualFiles.length ? "PDF 또는 이미지를 선택하세요." : !aiProviderStatus?.available ? "AI 설정에서 연결을 확인하세요." : visualSourceRoles.every(role => role === "answer") ? "문제가 포함된 파일을 하나 이상 선택하세요." : `${pendingVisualFiles.length}개 파일 · API 요금이 발생할 수 있습니다.`}</p>
              <Button type="button" disabled={saving} onClick={handleClose}>취소</Button>
              <Button type="button" variant="primary" disabled={!pendingVisualFiles.length || aiGenerating || saving || Boolean(visualCleanupSession) || !aiProviderStatus?.available || visualSourceRoles.every(role => role === "answer")} onClick={() => void analyzeVisualPaper(pendingVisualFiles)}>{aiGenerating ? "분석 중…" : visualAssessmentEnabled ? "GPT 풀이·평가 시작" : "원본 관측 시작"}</Button>
            </div>
          ) : (<ImportSaveFooter commitLocked={commitLocked} solutionMode={isSolutionMode} supplementalMode={isSupplementalMode} canApply={canApply} saving={saving || aiGenerating || Boolean(visualCleanupSession)} onClose={handleClose} onOpenWorkspace={onOpenWorkspace && draft ? () => void openWorkspace() : undefined} onQuickSave={draftOverride && onApplyEntries ? () => void quickSave() : undefined} onApply={() => void apply()} />)}

        </div>}
      >
        {!isSolutionMode && !isSupplementalMode && <nav className="import-mode-tabs" aria-label="시험지 가져오기 방식">
          {([['file', '파일 / ZIP / JSON'], ['gpt', 'GPT 결과'], ['visual', 'PDF / 이미지 분석'], ['direct', '직접 입력']] as const).map(([value, label]) => <button key={value} type="button" disabled={saving} className={importInputMode === value ? "active" : ""} aria-pressed={importInputMode === value} onClick={() => {
            if (!commitLocked && importInputMode === "visual" && value !== "visual") {
              cancelVisualAnalysis();
              void discardCurrentVisualSession();
            }
            setImportInputMode(value);
          }}>{label}</button>)}
        </nav>}

        <div className="form-body import-modal-body">
          {commitLocked && error && <p className="form-save-error" role="alert">{error}</p>}
          {(commitLocked || (!rawText.trim() && !draft && !draftOverride && !assetFiles.length && !images.length && !visualResult && !visualProgress && !zipProgress)) && recoveryNotice}
          {commitLocked && !recoveryNotice && <section className="import-commit-recovery" role="status"><h3>이전 저장 결과를 확인하세요</h3><p>중복 저장을 방지하기 위해 확인 또는 저장 전 취소가 필요합니다.</p><Button variant="primary" type="button" disabled={saving} onClick={() => void importSaveCoordinator.run(async () => { if (!onRecoverCommit) throw new Error("저장 결과를 확인할 수 없습니다."); await onRecoverCommit(); onClose(); })}>저장 결과 확인·정리</Button></section>}
          {visualCleanupError && <div className="form-error import-visual-cleanup" role="alert"><span>임시 파일 정리 실패: {visualCleanupError}</span><Button type="button" size="compact" disabled={Boolean(visualProgress)} onClick={() => void retryVisualCleanup()}>임시 파일 정리 다시 시도</Button></div>}
          <div className={`import-grid${importInputMode === "visual" && !draft ? " import-grid--analysis-only" : ""}`} inert={commitLocked || saving}>
            <section className="import-pane">
              {!isSolutionMode && !isSupplementalMode && importInputMode === "visual" && (
                <VisualPaperImportPanel
                  fileInputRef={visualFileInputRef}
                  pendingVisualFiles={pendingVisualFiles}
                  onFilesSelected={files => {
                    setPendingVisualFiles(files);
                    setVisualSourceRoles(files.map(() => "problem"));
                  }}
                  visualSourceRoles={visualSourceRoles}
                  onRoleChange={(index, role) => setVisualSourceRoles(current => current.map((value, i) => i === index ? role : value))}
                  visualAssessmentEnabled={visualAssessmentEnabled}
                  setVisualAssessmentEnabled={setVisualAssessmentEnabled}
                  discardAssessmentOpen={discardAssessmentOpen}
                  setDiscardAssessmentOpen={setDiscardAssessmentOpen}
                  onDiscardAssessment={() => {
                    try {
                      clearAssessmentCheckpoint();
                      setDiscardAssessmentOpen(false);
                      setCopyMessage("평가 초안만 폐기했습니다. 저장된 자료와 원본 파일은 유지됩니다.");
                    } catch {
                      setOperationError("평가 초안을 정리하지 못했습니다. 다시 시도하세요.");
                    }
                  }}
                  aiGenerating={aiGenerating}
                  saving={saving}
                  cleanupPending={Boolean(visualCleanupSession)}
                  aiProviderStatus={aiProviderStatus}
                  hasDraft={Boolean(draft)}
                  questionCount={questionCount}
                  error={error}
                  visualResult={visualResult}
                  visualProgress={visualProgress}
                  failedVision={failedVision}
                  analyzeVisualPaper={analyzeVisualPaper}
                  cancelVisualAnalysis={cancelVisualAnalysis}
                  updateVisionDraft={updateVisionDraft}
                  onOpenSettings={onOpenSettings}
                />
              )}
              {!isSolutionMode && !isSupplementalMode && importInputMode === "file" && (
                <ImportSourceLauncher
                  disabled={saving || aiGenerating || commitLocked}
                  onSelectPackage={handleAllInOneFiles}
                  onSelectText={handleFile}
                  zipProgress={zipProgress}
                  onCancel={() => zipAbortRef.current?.abort()}
                />
              )}
              {!isSolutionMode && !isSupplementalMode && importInputMode !== "file" && <>
                <input id="gpt-all-in-one-file" hidden disabled={saving || aiGenerating || commitLocked} aria-label="올인원 가져오기" type="file" multiple accept=".zip,.json,.png,.jpg,.jpeg,.webp,application/zip,application/json,image/png,image/jpeg,image/webp" onChange={(event) => handleAllInOneFiles(event.target.files)} />
                <input id="gpt-import-file" hidden disabled={saving || aiGenerating || commitLocked} aria-label="텍스트 파일 업로드" type="file" accept=".txt,.md,.json,text/plain,text/markdown,application/json" onChange={(event) => handleFile(event.target.files?.[0])} />
              </>}
              {helpOpen && (
                <section className="import-inline-help" aria-label="가져오기 도움말">
                  <header><h3>가져오기 순서</h3><button type="button" className="btn-icon" aria-label="가져오기 도움말 닫기" onClick={() => setHelpOpen(false)}>닫기</button></header>
                  <ol>
                    <li>파일을 선택합니다.</li>
                    <li>자동 검사 결과를 확인합니다.</li>
                    <li>검토 필요 문항과 원본/정리 그림을 검수합니다.</li>
                    <li><strong>차단</strong>은 수정하고, <strong>확인 필요</strong>는 확인한 뒤 저장합니다.</li>
                    <li>저장 가능 상태에서 저장합니다.</li>
                  </ol>
                  <details><summary>기술 형식 안내</summary><p>JSON schema와 고급 import 옵션은 파일 형식 안내를 참고하세요.</p></details>
                </section>
              )}
              <details className="import-advanced-settings" hidden={importInputMode === "visual" || importInputMode === "direct"}>
                <summary>고급 가져오기 설정</summary>
              {availablePromptTemplates.length > 0 && (
                <div className="prompt-template-box">
                  <div className="form-row form-row--2">
                    <div className="form-field">
                      <label htmlFor="prompt-template">GPT 프롬프트</label>
                      <select
                        id="prompt-template"
                        value={activePromptId}
                        onChange={(event) => {
                          setActivePromptId(event.target.value);
                          onPromptTemplateSelect?.(event.target.value);
                        }}
                      >
                        {availablePromptTemplates.map((template) => (
                          <option key={template.id} value={template.id}>
                            {template.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field form-field--button">
                      <label aria-hidden="true">&nbsp;</label>
                      <div className="prompt-actions">
                        <Button type="button" size="compact" onClick={copyPrompt}>
                          프롬프트 복사
                        </Button>
                        {!isSolutionMode && (
                          <Button type="button" size="compact" onClick={savePromptTemplate}>
                            템플릿 저장
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="compact"
                          onClick={() => generateWithAiProvider("text")}
                          disabled={!canRunTextAiProvider}
                          title={
                            !canUseAiProvider
                              ? "manual provider 또는 API 비활성 상태입니다."
                              : "이미지 없이 현재 텍스트만 Gemini provider로 정리합니다."
                          }
                        >
                          {aiGenerating ? "AI 가져오는 중..." : "텍스트 AI 정리"}
                        </Button>
                        <Button
                          type="button"
                          size="compact"
                          onClick={() => generateWithAiProvider("vision")}
                          disabled={!canRunVisionAiProvider}
                          title={
                            !canUseAiProvider
                              ? "manual provider 또는 API 비활성 상태입니다."
                              : !hasAiVisionImages
                                ? "Gemini Vision 분석에는 첨부 이미지가 필요합니다."
                                : "이미지와 텍스트를 함께 Gemini provider로 분석합니다."
                          }
                        >
                          {aiGenerating ? "AI 가져오는 중..." : "이미지 AI 분석"}
                        </Button>
                      </div>
                    </div>
                  </div>
                  <pre className="import-prompt-preview" aria-label="프롬프트 미리보기">{activePromptContent}</pre>
                  <Button type="button" size="compact" onClick={() => setPromptViewerOpen(true)}>
                    프롬프트 전체 보기
                  </Button>
                  <p className="import-provider-status" role="status">
                    {aiProvider?.type === "manual" || !aiProvider?.enabled
                      ? "AI 자동 정리 꺼짐 · 직접 붙여넣기"
                      : aiProviderStatus?.available
                        ? `AI 자동 정리 사용 가능 · ${aiProvider.type}`
                        : "AI 자동 정리 준비 필요 · 설정에서 API 키를 확인하세요"}
                    {aiProviderStatus?.message ? ` · ${aiProviderStatus.message}` : ""}
                  </p>
                  {canUseAiProvider && !hasAiVisionImages && (
                    <p className="form-hint import-vision-warning">
                      Gemini Vision을 쓰려면 먼저 문제/답안지 이미지를 첨부하거나, 기존 항목에 이미지를 추가해 주세요.
                    </p>
                  )}
                </div>
              )}

              {importInputMode !== "visual" && <div className="form-field full">
                <label htmlFor="expected-question-numbers">예상 문제 번호</label>
                <input
                  id="expected-question-numbers"
                  value={expectedQuestionInput}
                  onChange={(event) => {
                    setExpectedQuestionInput(event.target.value);
                  }}
                  placeholder="예: 1-20 또는 1,2,3,5"
                />
                <p className={expectedQuestionParse.error ? "image-field-error" : "form-hint"}>
                  {expectedQuestionParse.error
                    ? expectedQuestionParse.error
                    : expectedQuestionNumbers.length
                      ? `사용자 기준 ${expectedQuestionNumbers.length}개 문항으로 누락을 검사합니다.`
                      : "비워두면 GPT/Gemini가 만든 audit 기준을 사용합니다."}
                </p>
              </div>}
              </details>
              {copyMessage && <p className="form-hint" role="status">{copyMessage}</p>}

              {(importInputMode === "gpt" || importInputMode === "direct") && <div className="form-field full">
                <label htmlFor="gpt-import-text">{importInputMode === "direct" ? "JSON 또는 텍스트 직접 입력" : "GPT 답변 붙여넣기"}</label>
                <textarea
                  id="gpt-import-text"
                  className="import-textarea"
                  aria-invalid={Boolean(parsedResult.error && !commitLocked) || undefined}
                  aria-describedby={parsedResult.error && !commitLocked ? "gpt-import-text-error" : undefined}
                  value={rawText}
                  onChange={(event) => {
                    setHasUnsavedInput(true);
                    setRawText(event.target.value);
                    setFilename(undefined);
                    setDraftOverride(null);
                    setBatchImport(null);
                    setEntryKindResolution(null);
                    setImportWarnings([]);
                    setOperationError(null);
                  }}
                  placeholder={importInputMode === "direct" ? "JSON 또는 시험지 텍스트를 직접 입력하세요." : isSolutionMode ? "ChatGPT가 만든 해설 JSON을 붙여넣으세요." : "GPT가 사진에서 변환한 시험지 텍스트나 JSON을 붙여넣으세요."}
                />
                {conceptImportValue && (
                  <p className="form-hint import-concept-detected">
                    개념 자료 JSON으로 감지되었습니다. 개념노트 또는 특강자료로 변환해 저장할 수 있습니다.
                  </p>
                )}
              </div>}

              {importInputMode === "gpt" && <div className="clipboard-actions">
                <Button type="button" size="compact" onClick={readClipboardNow}>
                  클립보드에서 가져오기
                </Button>
                <Button
                  type="button"
                  size="compact" className={`${watchClipboard ? "active" : ""}`}
                  onClick={() => setWatchClipboard((value) => !value)}
                >
                  GPT 답변 대기 {watchClipboard ? "ON" : "OFF"}
                </Button>
              </div>}

              {isSolutionMode && sourceEntry && (
                <div className="gpt-task-package">
                  <span>GPT 작업 패키지</span>
                  <p>프롬프트를 복사한 뒤 ChatGPT에 현재 문제 이미지와 함께 붙여넣으세요.</p>
                  <div className="gpt-image-list">
                    {sourceEntry.questionImages.length ? (
                      sourceEntry.questionImages.map((image) => <code key={image}>{image}</code>)
                    ) : (
                      <small>첨부 이미지 없음</small>
                    )}
                  </div>
                </div>
              )}

              {isSolutionMode && (
                <div className="form-field full">
                  <label htmlFor="gpt-import-file">해설 JSON 파일</label>
                  <input id="gpt-import-file" type="file" accept=".txt,.md,.json,text/plain,text/markdown,application/json" onChange={(event) => handleFile(event.target.files?.[0])} />
                </div>
              )}

              <details className="import-json-example">
                <summary>권장 JSON 예시</summary>
                <p className="form-hint">
                  answerKey의 concepts, strategy, steps, wrongPoint, reviewPoint와 diagramSpec, learningBlocks는 학습 내용칸 카드에 바로 반영됩니다. 도표 문항은 figures 설명만 쓰지 말고 가능한 경우 learningBlocks[].type을 "diagram"으로 만들며, raw SVG/HTML/Canvas/base64는 넣지 마세요.
                  개념 자료는 가능하면 entries 배열 또는 lecture JSON으로 출력하고, nested units 구조를 쓸 때는 schemaVersion: "concept-knowledge-v1", sourceType: "concept_knowledge_base"를 포함하세요.
                </p>
                <pre>{`{
  "entries": [
    {
      "entryKind": "concept",
      "title": "윤리학",
      "subject": "사회",
      "question": "인간 행위의 옳고 그름을 탐구하는 학문",
      "memo": "시험 포인트와 오답 함정을 정리",
      "tags": ["사회", "생활과 윤리", "윤리학"],
      "learningBlocks": [
        { "type": "concept", "title": "윤리학", "content": "인간 행위의 옳고 그름을 탐구한다." }
      ]
    }
  ]
}

또는

{
  "entryKind": "lecture",
  "title": "생활과 윤리 1단원 특강",
  "subject": "사회",
  "sourceType": "json",
  "learningBlocks": [
    { "type": "concept", "title": "핵심 개념", "content": "..." }
  ]
}

시험지 예시:
{
  "title": "2026 중간고사 오답",
  "subject": "수학",
  "question": "1. ...\\n① ...",
  "importantNotes": ["문제 3은 조건 해석이 핵심"],
  "rejectedNotes": [],
  "audit": {
    "expectedQuestionNumbers": ["1"],
    "detectedQuestionNumbers": ["1"],
    "missingQuestionNumbers": [],
    "uncertainQuestionNumbers": [],
    "handwritingExcluded": true,
    "needsReviewCount": 0
  },
  "concepts": ["함수", "그래프"],
  "answerKey": [
    {
      "questionNumber": "1",
      "answer": "③",
      "explanation": "조건을 대입하면 ...",
      "strategy": "조건을 식으로 바꾸고 그래프 교점을 확인",
      "steps": ["조건을 정리한다", "함숫값을 대입한다", "보기와 비교한다"],
      "choiceJudgements": [
        { "marker": "①", "text": "조건 A를 만족하지 않음" }
      ],
      "wrongPoint": "그래프 교점을 x절편으로 착각하기 쉬움",
      "reviewPoint": "교점과 절편의 차이를 다시 확인",
      "notes": "이 문항에서만 다시 볼 메모",
      "importantPoints": ["보기 ②와 ③의 차이 확인"],
      "concepts": ["함수"],
      "diagramSpec": {
        "diagramType": "geometry-helper",
        "title": "원과 직선 시각화",
        "params": {
          "coordinatePlane": true,
          "objects": [
            { "type": "circle", "center": [0, 0], "radius": 2, "label": "x^2+y^2=4" },
            { "type": "line", "equation": "y=tx+t", "label": "y=tx+t" }
          ],
          "points": [
            { "id": "P", "role": "upper intersection" },
            { "id": "Q", "role": "lower intersection" }
          ],
          "segments": [
            { "from": "P", "to": "R", "style": "horizontal", "label": "PR" },
            { "from": "Q", "to": "S", "style": "horizontal", "label": "QS" }
          ],
          "highlight": ["PR", "QS"],
          "coreIdea": "수평현 길이 차를 교점의 x좌표 차로 바꾸어 극한을 계산한다."
        }
      },
      "needsReview": false,
      "sourceNote": "답안지 1번과 연결"
    }
  ],
  "learningBlocks": [
    {
      "type": "diagram",
      "title": "좌표 그래프 시각화",
      "content": "그래프의 교점과 절편을 구분한다.",
      "sourceQuestionNumber": "1",
      "diagramType": "geometry-helper",
      "diagramSpec": {
        "diagramType": "geometry-helper",
        "title": "원과 직선 시각화",
        "params": {
          "objects": [
            { "type": "circle", "center": [0, 0], "radius": 2, "label": "x^2+y^2=4" },
            { "type": "line", "equation": "y=tx+t", "label": "y=tx+t" }
          ],
          "highlight": ["PR", "QS"],
          "coreIdea": "교점과 수평현 길이를 연결한다."
        }
      }
    }
  ],
  "figures": [
    {
      "questionNumber": "1",
      "title": "1번 그래프",
      "caption": "x축과 y축의 교점이 표시된 그래프",
      "image": "",
      "source": "described_only",
      "needsReview": false
    }
  ],
  "memo": "전체 학습 메모"
}`}</pre>
              </details>

              {!isSolutionMode && importInputMode === "gpt" && (
                <>
                  <ImportImagePreprocessor
                    onAddImage={(filenameToAdd) => {
                      rememberSupplementalImages([filenameToAdd]);
                      setImages((current) => [...current, filenameToAdd]);
                    }}
                  />

                  <ImageField
                    label="원본 사진"
                    images={images}
                    onChange={setImages}
                    onImagesAdded={rememberSupplementalImages}
                    onRemove={(filenameToRemove) =>
                      setImages((current) => current.filter((item) => item !== filenameToRemove))
                    }
                  />
                </>
              )}
              {!isSolutionMode && importInputMode === "direct" && (
                <details className="import-direct-image-options">
                  <summary>이미지 추가(선택)</summary>
                  <ImageField
                    label="원본 사진"
                    images={images}
                    onChange={setImages}
                    onImagesAdded={rememberSupplementalImages}
                    onRemove={(filenameToRemove) =>
                      setImages((current) => current.filter((item) => item !== filenameToRemove))
                    }
                  />
                </details>
              )}
            </section>

            <section className="import-pane import-preview" aria-live="polite" hidden={importInputMode === "visual" && !draft}>
                  <div className="import-preview-heading">
                    <h3>미리보기 · 수정</h3>
                    <button type="button" className="ui-button ui-button--secondary ui-button--compact" disabled={!draft} onClick={() => setReviewWorkspaceOpen(true)}>
                      <Maximize2 size={16} aria-hidden="true" /> 전체 화면 검수
                    </button>
                  </div>
              {error && !commitLocked && importInputMode !== "visual" && (
                <div id={parsedResult.error ? "gpt-import-text-error" : undefined}><OperationError message={error} />
                  {parsedResult.error?.startsWith("JSON 구문") && <Button type="button" onClick={() => setTextFallbackInput(rawText)}>JSON 대신 일반 텍스트로 검토</Button>}
                </div>
              )}
              {!draft ? (
                <div className="import-preview-empty">붙여넣기 또는 파일 업로드를 하면 미리보기가 표시됩니다.</div>
              ) : (
                <>
                  <div className="import-entry-kind-field">
                    <label htmlFor="import-entry-kind">항목 종류</label>
                    <select
                      id="import-entry-kind"
                      value={draft.entryKind ?? ""}
                      onChange={(event) => {
                        const value = event.target.value as EntryFormData["entryKind"];
                        setDraft((current) => current ? { ...current, entryKind: value } : current);
                        setEntryKindResolution({ entryKind: value, source: "explicit" });
                      }}
                    >
                      <option value="problem_sheet">문제지</option>
                      <option value="wrong_answer">개별 오답</option>
                      <option value="concept">개념노트</option>
                      <option value="lecture">특강자료</option>
                    </select>
                    {entryKindResolution?.source === "heuristic" && <span className="import-auto-kind-badge">{entryKindAutoLabel(entryKindResolution.entryKind)}</span>}
                  </div>
                  {importWarnings.length > 0 && (
                    <div className="import-asset-warnings" role="alert">
                      <strong>이미지 연결 확인</strong>
                      <ul>{importWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
                    </div>
                  )}
                  <ImportValidationSummary
                    title={draft.title}
                    detectedFormat={detectedFormat}
                    questionCount={questionCount}
                    imageCount={images.length}
                    sourcePageCount={draft.sourcePageImages?.length ?? 0}
                    figureCount={figures.length}
                    answerCount={answerKey.length}
                    hasMemo={hasMemo}
                    rejectedNotes={draft.rejectedNotes ?? []}
                    expectedQuestionNumbers={expectedQuestionNumbers}
                    validationReport={validationReport}
                    validationPolicy={validationPolicy}
                    reviewExpanded={importReviewExpanded}
                  />

                  {isSolutionMode && (
                    <div className="apply-mode-toggle" aria-label="해설 적용 방식">
                      <button
                        type="button"
                        className={applyMode === "fill" ? "active" : ""}
                        onClick={() => setApplyMode("fill")}
                      >
                        빈 칸만 채우기
                      </button>
                      <button
                        type="button"
                        className={applyMode === "overwrite" ? "active" : ""}
                        onClick={() => setApplyMode("overwrite")}
                      >
                        기존 해설 덮어쓰기
                      </button>
                    </div>
                  )}

                  <div className="form-row form-row--2">
                    <div className="form-field">
                      <label htmlFor="import-title">제목</label>
                      <input
                        id="import-title"
                        value={draft.title ?? ""}
                        onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="import-subject">과목</label>
                      <select
                        id="import-subject"
                        value={draft.subject ?? fallbackSubject}
                        onChange={(event) => setDraft((current) => ({ ...current, subject: event.target.value }))}
                      >
                        {SUBJECTS.map((subject) => (
                          <option key={subject} value={subject}>
                            {subject}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {!isSolutionMode && !isSupplementalMode && (
                    <details className="import-advanced-metadata">
                      <summary>고급 정보</summary>
                      <p className="form-hint">메모와 태그는 아래 검수 영역에서 수정합니다.</p>
                      <dl className="import-metadata-summary">
                        <div><dt>메모</dt><dd>{draft.memo?.trim() || "없음"}</dd></div>
                        <div><dt>태그</dt><dd>{draft.tags?.length ? draft.tags.join(", ") : "없음"}</dd></div>
                      </dl>
                    </details>
                  )}

                  <>
                  <details className="import-inline-editor" open={importInputMode !== "file" || inlineReviewOpen} onToggle={event => setInlineReviewOpen(event.currentTarget.open)}><summary>문항 내용 편집</summary>
                  {(importInputMode !== "file" || inlineReviewOpen) && (draft.structuredQuestions?.length ? (
                    <StructuredQuestionReviewEditor
                      id="import-question"
                      questions={draft.structuredQuestions}
                      onChange={(questions) => {
                        setStructuredReviewError(null);
                        setDraft((current) => current ? updateImportDraftQuestions(current, questions) : current);
                      }}
                    />
                  ) : (
                    <TextReviewSplitView
                      id="import-question"
                      label="본문"
                      value={draft.question ?? ""}
                      onChange={updateLegacyQuestionText}
                    />
                  ))}</details>
                  {structuredReviewError && <p className="image-field-error" role="alert">{structuredReviewError}</p>}
                  <div className="form-field full">
                    <label htmlFor="import-memo">메모</label>
                    <textarea
                      id="import-memo"
                      value={draft.memo ?? ""}
                      onChange={(event) => setDraft((current) => ({ ...current, memo: event.target.value }))}
                    />
                  </div>
                  <div className="form-field full">
                    <label htmlFor="import-tags">태그</label>
                    <div className="import-tags-edit">
                      <input
                        id="import-tags"
                        value={(draft.tags ?? []).join(", ")}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            tags: event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean),
                          }))
                        }
                      />
                      {(draft.tags ?? []).length > 0 && (
                        <Button
                          type="button"

                          onClick={() => setDraft((current) => ({ ...current, tags: [] }))}
                        >
                          태그 전체 삭제
                        </Button>
                      )}
                    </div>
                  </div>

                  {(isSolutionMode || isSupplementalMode || !(draft.structuredQuestions?.length)) && answerKey.length > 0 && (
                    <ImportAnswerPreview
                      answerKey={answerKey}
                      importDetailOpen={importDetailOpen}
                      updateAnswer={updateAnswer}
                      removeAnswer={removeAnswer}
                    />
                  )}

                  {(isSolutionMode || isSupplementalMode || !(draft.structuredQuestions?.length)) && figures.length > 0 && (
                    <div className="import-answer-preview">
                      <h4>도표/그림 미리보기</h4>
                      <div className="import-figure-list">
                        {figures.map((figure) => (
                          <div key={figure.id} className="import-figure-row">
                            <strong>{figure.questionNumber || "?"}번</strong>
                            <span>{figure.title || "제목 없음"}</span>
                            <small>
                              {figure.image
                                ? `연결됨: ${figure.image}`
                                : figure.source === "described_only"
                                  ? "설명 도표"
                                  : "이미지 나중에 연결"}
                            </small>
                            {figure.needsReview && <small className="answer-review-badge">검토 필요</small>}
                            {figure.caption && <p>{figure.caption}</p>}
                            {(figure.original || figure.cleaned || figure.semanticSpec) && <FigureReviewCard figure={figure} disabled={commitLocked || saving} resolveImageUrl={resolveFigureUrl} onChange={patch => updateFigure(figure.id, patch)} />}
                            {!figure.image && (
                              <div className="import-figure-actions">
                                <Button
                                  type="button"
                                  size="compact"
                                  onClick={() =>
                                    updateFigure(figure.id, {
                                      source: "described_only",
                                      image: undefined,
                                      needsReview: false,
                                    })
                                  }
                                >
                                  설명 도표로 유지
                                </Button>
                                <Button
                                  type="button"
                                  size="compact"
                                  onClick={() =>
                                    updateFigure(figure.id, {
                                      image: undefined,
                                      needsReview: true,
                                    })
                                  }
                                >
                                  이미지 나중에 연결
                                </Button>
                                <Button
                                  type="button"
                                  size="compact" className="danger"
                                  onClick={() => removeFigure(figure.id)}
                                >
                                  도표 항목 제외
                                </Button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  </>
                </>
              )}
            </section>
          </div>
        </div>

      </Dialog>
      <Dialog
        open={promptViewerOpen}
        onClose={() => setPromptViewerOpen(false)}
        size="lg"
        title="GPT 프롬프트 전체 보기"
        footer={<button type="button" className="ui-button ui-button--primary" onClick={() => setPromptViewerOpen(false)}>닫기</button>}
      >
        <pre className="import-prompt-full" tabIndex={0}>{activePromptContent}</pre>
      </Dialog>
      <FeatureErrorBoundary featureName="가져오기 검수">
      <ImportReviewWorkspace
        editingBlocked={commitLocked || saving}
        open={reviewWorkspaceOpen && Boolean(draft)}
        title={`${draft?.title?.trim() || "가져온 자료"} 검수`}
        onClose={() => setReviewWorkspaceOpen(false)}
        summary={draft ? `${questionCount}문항 · 답안 ${answerKey.length}개 · 그림 ${figures.length}개` : undefined}
        status={hasBlockingValidationIssues ? "수정 필요" : hasConfirmableValidationIssues ? "검토 권장" : "저장 가능"}
        structuredQuestions={draft?.structuredQuestions}
        activeQuestionIndex={activeReviewQuestionIndex}
        onActiveQuestionChange={setActiveReviewQuestionIndex}
        sourcePane={({ question: activeQuestion, index }) => draft ? <ImportSourcePreview key={index} question={activeQuestion} draft={draft} resolveImageUrl={resolveFigureUrl} /> : undefined}
        renderQuestion={({ question: activeQuestion, index }) => (
          <>
            <StructuredQuestionReviewEditor
              id={`fullscreen-import-question-${index}`}
              questions={[activeQuestion]}
              disabled={saving || commitLocked}
              onChange={([updatedQuestion]) => {
                if (!updatedQuestion) return;
                setStructuredReviewError(null);
                setDraft((current) => {
                  if (!current) return current;
                  const questions = (current.structuredQuestions ?? []).map((item, itemIndex) => itemIndex === index ? updatedQuestion : item);
                  return updateImportDraftQuestions(current, questions);
                });
              }}
            />
            <ImportActiveQuestionReview
              questionNumber={activeQuestion.questionNumber}
              answers={answerKey.filter((item) => normalizeQuestionNumber(item.questionNumber) === normalizeQuestionNumber(activeQuestion.questionNumber))}
              figures={figures.filter((figure) => normalizeQuestionNumber(figure.questionNumber) === normalizeQuestionNumber(activeQuestion.questionNumber))}
              detailOpen={importDetailOpen}
              disabled={commitLocked || saving}
              resolveImageUrl={resolveFigureUrl}
              onUpdateAnswer={updateAnswer}
              onRemoveAnswer={removeAnswer}
              onUpdateFigure={updateFigure}
              onRemoveFigure={removeFigure}
            />
          </>
        )}
        sidebar={draft ? (
          <div className="import-review-sidebar-status">
            <span>차단 {validationPolicy.blocking.length}</span>
            <span>확인 {validationPolicy.confirmable.length}</span>
            <span>기타 {validationPolicy.other.length}</span>
            {applyBlockReason && <p>{applyBlockReason}</p>}
          </div>
        ) : undefined}
        footer={(
          <ImportSaveFooter commitLocked={commitLocked} solutionMode={isSolutionMode} supplementalMode={isSupplementalMode} canApply={canApply} saving={saving} onClose={() => setReviewWorkspaceOpen(false)} onOpenWorkspace={onOpenWorkspace && draft ? () => void openWorkspace() : undefined} onQuickSave={draftOverride && onApplyEntries ? () => void quickSave() : undefined} onApply={() => void apply()} />
        )}
      >
        {error && !commitLocked && <p className="form-save-error" role="alert">{error}</p>}
        {draft ? (
          <TextReviewSplitView id="fullscreen-import-question" label="본문" value={draft.question ?? ""} onChange={updateLegacyQuestionText} />
        ) : null}
        {answerKey.length > 0 && (
          <section className="import-review-answer-section" aria-labelledby="fullscreen-answer-review-title">
            <h2 id="fullscreen-answer-review-title">답안 검수</h2>
            <ImportAnswerReviewList
              items={answerKey}
              defaultDetailsOpen={importDetailOpen}
              onUpdate={updateAnswer}
              onRemove={removeAnswer}
            />
          </section>
        )}
      </ImportReviewWorkspace>
      </FeatureErrorBoundary>
      <Dialog
        open={discardConfirmOpen}
        title="검수 중인 변경사항이 있습니다"
        ariaLabel="검수 변경사항 확인"
        onClose={() => setDiscardConfirmOpen(false)}
        footer={(
          <>
            <Button type="button" onClick={() => setDiscardConfirmOpen(false)}>계속 검수</Button>
            <Button type="button" variant="danger" onClick={() => { setDiscardConfirmOpen(false); void discardAndClose(); }}>변경사항 버리고 닫기</Button>
          </>
        )}
      >
        <p>수정한 내용은 저장하지 않으면 사라집니다.</p>
      </Dialog>
      {shouldShowConceptPreview && conceptImportValue && onApplyEntries && (
        <ConceptImportPreviewModal
          value={conceptImportValue}
          fallbackSubject={fallbackSubject}
          onClose={() => setDismissedConceptPreviewKey(conceptImportKey)}
          onApplyEntries={async (entries) => {
            await onApplyEntries(entries);
            onClose();
          }}
        />
      )}
      {batchImport && onApplyEntries && (
        <ImportEntriesPreviewModal
          document={batchImport}
          onClose={onClose}
          onApplyEntries={onApplyEntries}
        />
      )}
    </>
  );
}
