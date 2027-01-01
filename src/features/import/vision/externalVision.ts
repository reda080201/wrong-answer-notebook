import { stageImportAssetFiles } from "../../../api";
import type { VisualImportProgress } from "../../../utils/visualImportFiles";
import type { VisualPaperImportResult } from "../services/visualPaperImportResult";
import { auditObservationCoverage } from "./observationBatches";
import { checkPdfEvidence } from "./pdfEvidence";
import { createVisionJobDraft, prepareOriginalVisionImport } from "./visionJob";
import { readVisionPages } from "./visionPages";
import { parseVisionAnalysis } from "./visionSchema";

/** This path never calls an AI provider. Only the desktop's ordinary asset session is required. */
export async function importExternalVision(
  text: string, originals: File[], signal: AbortSignal,
  onProgress: (progress: VisualImportProgress) => void,
): Promise<VisualPaperImportResult> {
  const analysis = parseVisionAnalysis(text);
  const { sourcePages, textEvidence, pageFiles } = await readVisionPages(originals, signal, onProgress, analysis.sources);
  const refs = sourcePages.flatMap(({sourceKey, pages}) => pages.map((_, index) => ({ sourceKey, page: index + 1 })));
  if (analysis.schemaVersion === "wrong-answer-notebook-vision-v1") auditObservationCoverage(analysis, refs);
  checkPdfEvidence(analysis, refs, textEvidence);
  const visionAnalysisText = JSON.stringify(analysis);
  const visionJob = await createVisionJobDraft(visionAnalysisText, originals);
  const prepared = await prepareOriginalVisionImport(analysis, pageFiles, sourcePages, signal, originals);
  const responseText = JSON.stringify(prepared.document);
  signal.throwIfAborted();
  const staged = await stageImportAssetFiles(prepared.files);
  if (!staged) throw new Error("원본 연결은 데스크톱 저장소가 필요합니다. 작업 묶음으로도 내보낼 수 있습니다.");
  // The caller owns the session from this point, including cancellation and replacement cleanup.
  return {
    responseText, visionAnalysisText, visionJob, originalFiles: originals,
    sourcePageImages: pageFiles.map(file => staged.sourceToStaged[file.name]),
    assetSession: {
      id: staged.sessionId, mode: "tauri-staged", manifestVersion: 1, createdAt: new Date().toISOString(),
      sourceToStaged: staged.sourceToStaged, assets: staged.assets,
    },
  };
}
