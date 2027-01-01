import type { EntryFormData, WrongAnswerEntry } from "../../../types";
import type { GptSolutionApplyMode } from "../../../utils/gptSolution";
import { mapEntryImportImageReferences, normalizeImportImageKey } from "../../../utils/importImageReferences";
import { classifyImportValidationIssues, validateImportedStudyData } from "../../../utils/importValidation";
import type { ImportAssetSessionManifest } from "../../import-workspace/model/importWorkspace";
import type { VisualPaperImportCallbacks } from "../hooks/useVisualPaperImport";
import { canonicalizeImportDraftForSave } from "./importSavePolicy";
import type { VisualPaperImportResult } from "./visualPaperImportResult";

export interface ImportCommitCallbacks {
  onApply: (
    data: Partial<EntryFormData>,
    mode?: GptSolutionApplyMode,
    files?: File[],
    savedImages?: string[],
    sourceFilename?: string,
  ) => Promise<void> | void;
  onApplyEntries?: (
    entries: Partial<EntryFormData>[],
    files?: File[],
    session?: ImportAssetSessionManifest,
  ) => Promise<void> | void;
}

interface ImportCommitOptions
  extends ImportCommitCallbacks,
    Pick<VisualPaperImportCallbacks, "onOpenWorkspace"> {
  draft: Partial<EntryFormData> | null;
  canApply: boolean;
  applyBlockReason: string | null;
  validationContext: Parameters<typeof validateImportedStudyData>[1];
  isSupplementalMode: boolean;
  isSolutionMode: boolean;
  images: string[];
  visualResult: VisualPaperImportResult | null;
  sourceEntry?: WrongAnswerEntry;
  assetFiles: File[];
  filename?: string;
  applyMode: GptSolutionApplyMode;
  supplementalImages: () => string[];
  setOperationError: (message: string | null) => void;
  runSave: (action: () => Promise<void>) => Promise<boolean>;
  onSaved: () => Promise<void>;
  onWorkspaceOpened: () => void;
}

export function createImportCommitActions({
  draft,
  canApply,
  applyBlockReason,
  validationContext,
  isSupplementalMode,
  isSolutionMode,
  images,
  visualResult,
  sourceEntry,
  assetFiles,
  filename,
  applyMode,
  supplementalImages,
  onApply,
  onApplyEntries,
  onOpenWorkspace,
  setOperationError,
  runSave,
  onSaved,
  onWorkspaceOpened,
}: ImportCommitOptions) {
  const apply = async () => {
    if (!draft || !canApply) {
      setOperationError(applyBlockReason ?? "가져오기 항목을 확인해 주세요.");
      return;
    }
    const normalizedDraft = canonicalizeImportDraftForSave(draft);
    const finalPolicy = classifyImportValidationIssues(
      validateImportedStudyData(normalizedDraft, validationContext),
    );
    if (finalPolicy.blocking.length > 0) {
      setOperationError("누락 문제가 있어 적용할 수 없습니다. 본문/JSON을 수정하거나 다시 가져와 주세요.");
      return;
    }
    const sourceImages = isSupplementalMode
      ? [...new Set([...(draft.sourcePageImages ?? []), ...(draft.questionImages ?? []), ...images])]
      : [];
    const stagedImageMap = new Map<string, string>();
    if (visualResult?.assetSession.sourceToStaged) {
      Object.entries(visualResult.assetSession.sourceToStaged).forEach(([source, staged]) => {
        stagedImageMap.set(normalizeImportImageKey(source), staged);
        stagedImageMap.set(normalizeImportImageKey(staged), staged);
      });
    }
    if (visualResult) {
      const required = [
        ...(normalizedDraft.sourcePageImages ?? []),
        ...(normalizedDraft.questionSourceCrops ?? []).flatMap(crop => [crop.image, crop.sourcePageImage]),
      ];
      if (required.some(image => image && !stagedImageMap.has(normalizeImportImageKey(image)))) {
        setOperationError("문항 원본 또는 페이지의 임시 파일 연결이 누락되었습니다. 원본을 다시 확인하세요.");
        return;
      }
    }
    const safeDraft = visualResult
      ? mapEntryImportImageReferences(
          normalizedDraft,
          (filename) => stagedImageMap.get(normalizeImportImageKey(filename)),
          { removeUnmapped: true },
        )
      : normalizedDraft;
    const nextData = {
      ...safeDraft,
      questionImages: isSolutionMode
        ? (sourceEntry?.questionImages ?? [])
        : isSupplementalMode
          ? []
          : visualResult
            ? (safeDraft.questionImages ?? [])
            : [...new Set([...(draft.questionImages ?? []), ...images])],
      sourcePageImages: isSupplementalMode
        ? sourceImages
        // Page numbers refer to this entry's ordered subset, even when other pages were staged.
        : (safeDraft.sourcePageImages?.length ? safeDraft.sourcePageImages : visualResult?.sourcePageImages ?? []),
    };
    const saved = await runSave(async () => {
      if (isSupplementalMode) {
        await onApply(nextData, undefined, assetFiles, supplementalImages(), filename);
      } else if (!isSolutionMode && onApplyEntries) {
        // A reviewed problem sheet is already canonical import data. Sending it
        // through EntryForm would create a second, competing edit surface.
        if (visualResult?.assetSession) await onApplyEntries([nextData], assetFiles, visualResult.assetSession);
        else await onApplyEntries([nextData], assetFiles);
      } else {
        if (assetFiles.length > 0) {
          await onApply(nextData, isSolutionMode ? applyMode : undefined, assetFiles);
        } else {
          await onApply(nextData, isSolutionMode ? applyMode : undefined);
        }
      }
    });
    if (saved) await onSaved();
  };

  const quickSave = async () => {
    if (!draft || !onApplyEntries || isSolutionMode || isSupplementalMode) return;
    if (!canApply) {
      setOperationError(applyBlockReason ?? "가져오기 항목을 확인해 주세요.");
      return;
    }
    const normalizedDraft = canonicalizeImportDraftForSave(draft);
    const finalPolicy = classifyImportValidationIssues(
      validateImportedStudyData(normalizedDraft, validationContext),
    );
    if (finalPolicy.blocking.length) {
      setOperationError("차단 항목을 해결한 뒤 저장할 수 있습니다.");
      return;
    }
    const saved = await runSave(async () => {
      if (visualResult?.assetSession)
        await onApplyEntries([normalizedDraft], assetFiles, visualResult.assetSession);
      else await onApplyEntries([normalizedDraft], assetFiles);
    });
    if (saved) await onSaved();
  };

  const openWorkspace = async () => {
    if (!draft || !onOpenWorkspace || isSolutionMode || isSupplementalMode) return;
    const opened = await runSave(async () => {
      await onOpenWorkspace(
        [canonicalizeImportDraftForSave(draft)],
        assetFiles,
        visualResult?.assetSession,
        visualResult?.visionJob,
        visualResult?.originalFiles,
      );
    });
    if (opened) onWorkspaceOpened();
  };

  return { apply, quickSave, openWorkspace };
}
