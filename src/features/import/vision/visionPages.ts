import { rasterizeVisualImportFile, type VisualImportProgress } from "../../../utils/visualImportFiles";
import { IMPORT_LIMITS } from "../services/importLimits";
import { pdfPageKey, type PdfEvidence } from "./pdfEvidence";
import type { VisionAnalysis } from "./visionSchema";

/** Keep the same displayed pages and physical coordinates for API and external GPT imports. */
export async function readVisionPages(
  originals: File[], signal: AbortSignal, onProgress: (progress: VisualImportProgress) => void,
  supplied?: VisionAnalysis["sources"],
) {
  if (supplied && supplied.length !== originals.length) throw new Error("JSON의 sources와 원본 파일 수가 다릅니다.");
  if (!originals.length || originals.length > 100 || originals.reduce((n, original) => n + original.size, 0) > 100 * 1024 * 1024) throw new Error("원본 합계 100MiB 이하, 1~100개 파일을 선택하세요.");
  const sourcePages: Array<{ sourceKey: string; name: string; pages: File[] }> = [];
  const textEvidence: PdfEvidence = new Map();
  let pageBudget: number = IMPORT_LIMITS.MAX_IMAGE_COUNT;
  let byteBudget: number = IMPORT_LIMITS.MAX_UNCOMPRESSED_BYTES;
  for (let index = 0; index < originals.length; index++) {
    if (!pageBudget) throw new Error("원본은 한 번에 300쪽까지 처리합니다. 자료를 나누어 주세요.");
    const sourceKey = supplied?.[index].sourceKey ?? `upload-${index + 1}`;
    const pages = await rasterizeVisualImportFile(originals[index], {
      signal, onProgress, pageBudget, byteBudget,
      onPdfText(page, runs) {
        if (runs.length) textEvidence.set(pdfPageKey({sourceKey, page}), runs);
      },
    });
    const declared = supplied?.[index].pageCount;
    if (declared !== undefined && declared !== pages.length)
      throw new Error(`${sourceKey}의 페이지 수가 원본과 다릅니다. 원본 순서와 JSON을 확인하세요.`);
    pageBudget -= pages.length;
    byteBudget -= pages.reduce((sum, p) => sum + p.size, 0);
    if (byteBudget < 0 || pages.some(p => p.size > IMPORT_LIMITS.MAX_IMAGE_BYTES))
      throw new Error("페이지당 25MiB, 원본 페이지 합계 1GiB까지 처리할 수 있습니다. 자료를 나누어 주세요.");
    sourcePages.push({ sourceKey, name: originals[index].name, pages: pages.map((page, ordinal) => new File([page], `source-${index + 1}-page-${ordinal + 1}.${page.name.split(".").at(-1)}`, { type: page.type })) });
  }
  const pageFiles = sourcePages.flatMap(source => source.pages);
  signal.throwIfAborted();
  return { sourcePages, textEvidence, pageFiles };
}
