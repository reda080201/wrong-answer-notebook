import { useRef, useState, type RefObject } from "react";
import type { EntryFormData, Subject } from "../../../types";
import { parseAllInOneImport } from "../../../utils/importStudyText";
import { mapEntryImportImageReferences, normalizeImportImageKey } from "../../../utils/importImageReferences";
import type { VisualImportProgress } from "../../../utils/visualImportFiles";
import type { ImportAssetSessionManifest } from "../../import-workspace/model/importWorkspace";
import { VisualPaperImportError, type VisualPaperImportResult } from "../services/visualPaperImportResult";
import type { SourceRole } from "../vision/assessmentFlow";
import type { PageRoleSource, PageRoleSelection } from "../vision/MixedPageRoleDialog";
import type { PageRoleReviewer } from "../vision/pageRoles";
import type { VisionJobDraft } from "../vision/visionJob";
import {
  applyNewStudyAssessments,
  canPreserveAssessmentDraft,
  sameVisionSourceHashes,
} from "../vision/preserveAssessmentEdits";

type ImportDraft = Partial<EntryFormData>;
type AnalysisProgress =
  | VisualImportProgress
  | {
      phase: "stage" | "analyze";
      current: number;
      total?: number;
      indeterminate?: boolean;
      stageLabel?: string;
    };
type AnalyzeVisualInput<T> = (
  files: T,
  signal: AbortSignal,
  onProgress: (progress: AnalysisProgress) => void,
  roles?: SourceRole[],
  assessmentEnabled?: boolean,
  reviewPages?: PageRoleReviewer,
) => Promise<VisualPaperImportResult>;

export interface VisualPaperImportCallbacks {
  onAnalyzeVisualFile?: AnalyzeVisualInput<File>;
  onAnalyzeVisualFiles?: AnalyzeVisualInput<File[]>;
  onDiscardAssetSession?: (session: ImportAssetSessionManifest) => Promise<void> | void;
  onOpenWorkspace?: (
    entries: ImportDraft[],
    files?: File[],
    session?: ImportAssetSessionManifest,
    job?: VisionJobDraft,
    originals?: File[],
  ) => Promise<void> | void;
}

interface UseVisualPaperImportOptions extends VisualPaperImportCallbacks {
  fallbackSubject: Subject;
  draft: ImportDraft | null;
  draftRef: RefObject<ImportDraft | null>;
  visualSourceRoles: SourceRole[];
  visualAssessmentEnabled: boolean;
  onClose: () => void;
  setAiGenerating: (busy: boolean) => void;
  setOperationError: (message: string | null) => void;
  setHasUnsavedInput: (dirty: boolean) => void;
  onDraftReady: (result: { text: string; entry: ImportDraft; message: string }) => void;
}

export function useVisualPaperImport({
  fallbackSubject,
  draft,
  draftRef,
  visualSourceRoles,
  visualAssessmentEnabled,
  onAnalyzeVisualFile,
  onAnalyzeVisualFiles,
  onDiscardAssetSession,
  onOpenWorkspace,
  onClose,
  setAiGenerating,
  setOperationError,
  setHasUnsavedInput,
  onDraftReady,
}: UseVisualPaperImportOptions) {
  const [pageReview, setPageReview] = useState<{
    sources: PageRoleSource[];
    finish(roles: PageRoleSelection[] | null): void;
  } | null>(null);
  const [visualProgress, setVisualProgress] = useState<{
    phase: "rasterize" | "stage" | "analyze";
    current: number;
    total?: number;
    indeterminate?: boolean;
    stageLabel?: string;
  } | null>(null);
  const [visualResult, setVisualResult] = useState<VisualPaperImportResult | null>(null);
  const [visualCleanupSession, setVisualCleanupSession] = useState<ImportAssetSessionManifest | null>(null);
  const [failedVision, setFailedVision] = useState<{ text: string; files: File[] } | null>(null);
  const [visualCleanupError, setVisualCleanupError] = useState<string | null>(null);
  const visualControllerRef = useRef<AbortController | null>(null);
  const visualRequestIdRef = useRef(0);
  const preserveVisualSessionRef = useRef(false);
  const visualResultRef = useRef<VisualPaperImportResult | null>(null);
  const visualCleanupSessionRef = useRef<ImportAssetSessionManifest | null>(null);
  const closeAfterVisualAbortRef = useRef(false);
  const closeAfterCleanupRef = useRef(false);

  const discardVisualSession = async (session: ImportAssetSessionManifest | null) => {
    if (!session || preserveVisualSessionRef.current) return true;
    try {
      await onDiscardAssetSession?.(session);
      setVisualResult((current) => {
        const next = current?.assetSession.id === session.id ? null : current;
        visualResultRef.current = next;
        return next;
      });
      setVisualCleanupSession((current) => {
        const next = current?.id === session.id ? null : current;
        visualCleanupSessionRef.current = next;
        return next;
      });
      setVisualCleanupError(null);
      return true;
    } catch (cleanupError) {
      setVisualCleanupSession(session);
      visualCleanupSessionRef.current = session;
      setVisualCleanupError(
        cleanupError instanceof Error ? cleanupError.message : "임시 파일을 정리하지 못했습니다.",
      );
      return false;
    }
  };

  const retryVisualCleanup = async () => {
    if (!visualCleanupSession) return true;
    setVisualProgress({ phase: "stage", current: 0, indeterminate: true });
    try {
      await onDiscardAssetSession?.(visualCleanupSession);
      setVisualCleanupSession(null);
      visualCleanupSessionRef.current = null;
      setVisualCleanupError(null);
      setVisualResult((current) => {
        const next = current?.assetSession.id === visualCleanupSession.id ? null : current;
        visualResultRef.current = next;
        return next;
      });
      if (closeAfterCleanupRef.current) {
        closeAfterCleanupRef.current = false;
        onClose();
      }
      return true;
    } catch (cleanupError) {
      setVisualCleanupError(
        cleanupError instanceof Error ? cleanupError.message : "임시 파일을 정리하지 못했습니다.",
      );
      visualCleanupSessionRef.current = visualCleanupSession;
      return false;
    } finally {
      setVisualProgress(null);
    }
  };

  const analyzeVisualPaper = async (file?: File | File[], externalText?: string) => {
    if (!file || (Array.isArray(file) && !file.length)) return;
    if (!onAnalyzeVisualFile && externalText === undefined) {
      setOperationError("PDF/이미지 분석은 데스크톱 앱과 사용 가능한 AI provider가 필요합니다.");
      return;
    }
    const requestId = ++visualRequestIdRef.current;
    visualControllerRef.current?.abort();
    const previousVisualResult = visualResultRef.current;
    const previousVisionJob = previousVisualResult?.visionJob;
    const previousAssessmentDraft = draft;
    const draftBindings = (value: Partial<EntryFormData> | null) =>
      JSON.stringify([
        value?.structuredQuestions?.map((question) => [
          question.questionNumber,
          question.source,
          question.figureIds,
        ]),
        value?.questionMeta?.map((meta) => meta.questionNumber),
      ]);
    const previousBindings = draftBindings(previousAssessmentDraft);
    const previousSession = visualResultRef.current?.assetSession ?? visualCleanupSessionRef.current;
    // Failed cleanup must finish before another session is created. A usable
    // prior analysis, however, remains intact until its replacement is ready.
    if (visualCleanupSessionRef.current && !(await retryVisualCleanup())) return;
    if (requestId !== visualRequestIdRef.current) return;
    const controller = new AbortController();
    visualControllerRef.current = controller;
    setAiGenerating(true);
    setOperationError(null);
    setVisualProgress({ phase: "rasterize", current: 0, indeterminate: true });
    let replacementSession: ImportAssetSessionManifest | null = null;
    try {
      const reportProgress: Parameters<NonNullable<typeof onAnalyzeVisualFile>>[2] = (progress) => {
        if (requestId === visualRequestIdRef.current && !controller.signal.aborted) setVisualProgress(progress);
      };
      const reviewPages: PageRoleReviewer = (sources, signal) =>
        new Promise((resolve, reject) => {
          const abort = () => {
            setPageReview(null);
            reject(new DOMException("페이지 검토 취소", "AbortError"));
          };
          if (signal.aborted) {
            abort();
            return;
          }
          signal.addEventListener("abort", abort, { once: true });
          setPageReview({
            sources,
            finish: (roles) => {
              signal.removeEventListener("abort", abort);
              setPageReview(null);
              if (!roles) {
                controller.abort();
                reject(new DOMException("페이지 검토 취소", "AbortError"));
              } else resolve(roles);
            },
          });
        });
      const result = externalText !== undefined
        ? await (await import("../vision/externalVision")).importExternalVision(
            externalText, Array.isArray(file) ? file : [file], controller.signal, reportProgress,
          )
        : await (Array.isArray(file) && onAnalyzeVisualFiles
        ? onAnalyzeVisualFiles(
            file,
            controller.signal,
            reportProgress,
            visualSourceRoles,
            visualAssessmentEnabled,
            reviewPages,
          )
        : onAnalyzeVisualFile!(
            Array.isArray(file) ? file[0] : file,
            controller.signal,
            reportProgress,
            visualSourceRoles,
            visualAssessmentEnabled,
            reviewPages,
          ));
      replacementSession = result.assetSession;
      if (requestId !== visualRequestIdRef.current || controller.signal.aborted) {
        await discardVisualSession(result.assetSession);
        return;
      }
      const imported = parseAllInOneImport(result.responseText, "visual-paper-import.json", fallbackSubject);
      const sameOriginal = sameVisionSourceHashes(previousVisionJob, result.visionJob);
      const preservePriorDraft =
        imported.entries.length === 1 &&
        canPreserveAssessmentDraft(previousAssessmentDraft, previousVisionJob, result.visionJob);
      if (sameOriginal && previousVisionJob && !preservePriorDraft)
        throw new Error(
          "같은 원본의 문항 키 또는 출처 연결이 바뀌었습니다. 기존 초안을 보존하고 새 결과를 폐기했습니다.",
        );
      const hostEvidence = result.visionJob?.assessmentEvidence;
      if (
        hostEvidence?.stages.length &&
        hostEvidence.stages.every(
          (stage) =>
            stage.receipt.provider === "openai" &&
            stage.receipt.model.startsWith("gpt-") &&
            stage.receipt.providerRequestId,
        )
      ) {
        for (const entry of imported.entries) {
          entry.questionMeta = entry.questionMeta?.map((meta) =>
            meta.studyAssessment
              ? {
                  ...meta,
                  assessmentEvidence: {
                    provider: "openai",
                    model: hostEvidence.stages.at(-1)!.receipt.model,
                    requestIds: hostEvidence.stages.map((stage) => stage.receipt.providerRequestId),
                    responseHashes: hostEvidence.stages.map((stage) => stage.receipt.responseHash),
                    sourceHashes: result.visionJob!.sourceFiles.map((source) => source.sha256),
                    completedAt: new Date(hostEvidence.stages.at(-1)!.receipt.completedAtMs).toISOString(),
                    independent: hostEvidence.independent,
                  },
                  rating: {
                    ...meta.rating,
                    evaluationSource: meta.rating?.evaluationSource === "manual" ? "manual" : "gpt",
                  },
                  classification: {
                    ...meta.classification,
                    difficultySource: meta.classification?.difficultySource === "manual" ? "manual" : "gpt",
                  },
                }
              : meta,
          );
          entry.answerKey = entry.answerKey?.map((answer) =>
            answer.answerProvenance
              ? {
                  ...answer,
                  answerProvenance: { ...answer.answerProvenance, independent: hostEvidence.independent },
                }
              : answer,
          );
        }
      }
      if (imported.entries.length > 1) {
        if (!onOpenWorkspace)
          throw new Error(
            "여러 자료의 관측 결과는 작업실에서 함께 검토해야 합니다. 작업 묶음 내보내기를 사용할 수 있습니다.",
          );
        const mapping = result.assetSession.sourceToStaged ?? {};
        const map = (filename: string) => {
          const staged = mapping[normalizeImportImageKey(filename)];
          if (!staged) throw new Error(`관측 원본 자산 연결이 없습니다: ${filename}`);
          return staged;
        };
        const entries = imported.entries.map((entry) => ({
          ...entry,
          ...mapEntryImportImageReferences(entry, map),
        }));
        await onOpenWorkspace(entries, [], result.assetSession, result.visionJob, result.originalFiles);
        replacementSession = null;
        if (previousSession?.id !== result.assetSession.id) await discardVisualSession(previousSession);
        preserveVisualSessionRef.current = true;
        onClose();
        return;
      }
      if (preservePriorDraft && previousVisualResult) {
        if (draftBindings(draftRef.current) !== previousBindings)
          throw new Error("분석 중 문항 연결이 바뀌었습니다. 현재 편집을 유지하고 평가 반영을 중단했습니다.");
        // The old draft still points at the old staged assets, so keep that session
        // alive and discard the newly-created session after extracting its assessment.
        // A reused id means the analyzer returned the existing session itself.
        // Discarding it would invalidate the references in the preserved draft.
        if (result.assetSession.id !== previousVisualResult.assetSession.id)
          await discardVisualSession(result.assetSession);
        replacementSession = null;
        if (requestId !== visualRequestIdRef.current || controller.signal.aborted) return;
        if (draftBindings(draftRef.current) !== previousBindings)
          throw new Error("분석 중 문항 연결이 바뀌었습니다. 현재 편집을 유지하고 평가 반영을 중단했습니다.");
        const preservedDraft = applyNewStudyAssessments(draftRef.current!, imported.entries[0]);
        const preservedResult: VisualPaperImportResult = {
          ...previousVisualResult,
          visionAnalysisText: result.visionAnalysisText,
          visionJob: result.visionJob,
        };
        setHasUnsavedInput(true);
        setVisualResult(preservedResult);
        visualResultRef.current = preservedResult;
        setFailedVision(null);
        onDraftReady({
          text: previousVisualResult.responseText,
          entry: preservedDraft,
          message: "기존 본문·답·카드와 원본을 유지하고 새 GPT 평가만 반영했습니다.",
        });
        return;
      }
      setHasUnsavedInput(true);
      setVisualResult(result);
      setFailedVision(null);
      visualResultRef.current = result;
      replacementSession = null;
      if (previousSession?.id !== result.assetSession.id) await discardVisualSession(previousSession);
      onDraftReady({
        text: result.responseText,
        entry: imported.entries[0],
        message: "관측 결과와 원본을 불러왔습니다. PNG 후보 생성은 별도이며 원본을 검토해 저장할 수 있습니다.",
      });
    } catch (analysisError) {
      if (replacementSession) await discardVisualSession(replacementSession);
      if (requestId !== visualRequestIdRef.current || controller.signal.aborted) return;
      if (analysisError instanceof VisualPaperImportError && analysisError.analysisText) {
        setFailedVision({ text: analysisError.analysisText, files: analysisError.originalFiles ?? [] });
        setHasUnsavedInput(true);
      }
      if (analysisError instanceof VisualPaperImportError && analysisError.assetSession) {
        setVisualCleanupSession(analysisError.assetSession);
        visualCleanupSessionRef.current = analysisError.assetSession;
      }
      if (!(analysisError instanceof DOMException && analysisError.name === "AbortError")) {
        if (requestId === visualRequestIdRef.current && !controller.signal.aborted)
          setOperationError(
            analysisError instanceof Error ? analysisError.message : "PDF/이미지 분석에 실패했습니다.",
          );
      }
    } finally {
      if (requestId === visualRequestIdRef.current) {
        visualControllerRef.current = null;
        setAiGenerating(false);
        setVisualProgress(null);
      }
      if (closeAfterVisualAbortRef.current && requestId === visualRequestIdRef.current - 1) {
        closeAfterVisualAbortRef.current = false;
        setAiGenerating(false);
        setVisualProgress(null);
        const session = visualResultRef.current?.assetSession ?? visualCleanupSessionRef.current;
        if (await discardVisualSession(session)) onClose();
      }
    }
  };

  const discardCurrentVisualSession = async (closeOnCleanupRetry = false) => {
    const discarded = await discardVisualSession(
      visualResultRef.current?.assetSession ?? visualCleanupSessionRef.current,
    );
    if (!discarded && closeOnCleanupRetry) closeAfterCleanupRef.current = true;
    return discarded;
  };

  const cancelVisualAnalysis = (closeAfterAbort = false) => {
    if (closeAfterAbort) {
      closeAfterVisualAbortRef.current = true;
      visualRequestIdRef.current += 1;
    }
    visualControllerRef.current?.abort();
  };

  const preserveVisualSession = () => {
    preserveVisualSessionRef.current = true;
  };

  const updateVisionDraft = (text: string) => {
    setHasUnsavedInput(true);
    setVisualResult((current) => {
      if (!current?.visionJob) return current;
      const next = { ...current, visionJob: { ...current.visionJob, draftAnalysisText: text } };
      visualResultRef.current = next;
      return next;
    });
  };

  return {
    pageReview,
    visualProgress,
    visualResult,
    visualCleanupSession,
    visualCleanupError,
    failedVision,
    retryVisualCleanup,
    analyzeVisualPaper,
    discardCurrentVisualSession,
    cancelVisualAnalysis,
    preserveVisualSession,
    updateVisionDraft,
  };
}
