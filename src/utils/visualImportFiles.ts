import { IMPORT_LIMITS } from "../features/import/services/importLimits";
import { collectPdfRuns, type PdfTextRun } from "../features/import/vision/pdfEvidence";
const MAX_VISUAL_IMPORT_PAGES = 12;

export function validatePdfViewport(width: number, height: number, pageNumber: number) {
  const w = Math.ceil(width), h = Math.ceil(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0
    || w > IMPORT_LIMITS.MAX_IMAGE_DIMENSION || h > IMPORT_LIMITS.MAX_IMAGE_DIMENSION
    || w * h > IMPORT_LIMITS.MAX_IMAGE_PIXELS || w * h * 4 > IMPORT_LIMITS.MAX_IMAGE_DECODED_BYTES) {
    throw new Error(`PDF ${pageNumber}페이지의 크기가 안전한 렌더 범위를 벗어났습니다. 페이지 크기를 줄여 다시 선택하세요.`);
  }
  return { width: w, height: h };
}

export interface VisualImportProgress {
  phase: "rasterize";
  current: number;
  total?: number;
  indeterminate?: boolean;
}

function canvasToFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("PDF 페이지 이미지를 만들지 못했습니다."));
        return;
      }
      resolve(new File([blob], name, { type: "image/png" }));
    }, "image/png");
  });
}

/** Converts a PDF into immutable page evidence before it enters AI analysis. */
export async function rasterizeVisualImportFile(
  file: File,
  options: {
    signal?: AbortSignal;
    onProgress?: (progress: VisualImportProgress) => void;
    physicalPage?: number;
    scale?: number;
    /** Only the paged vision importer supports >12 pages. Other callers keep their existing limits. */
    pageBudget?: number;
    byteBudget?: number;
    onPdfText?: (page: number, runs: PdfTextRun[]) => void;
  } = {},
): Promise<File[]> {
  const throwIfAborted = () => {
    if (options.signal?.aborted) throw new DOMException("파일 분석을 취소했습니다.", "AbortError");
  };
  throwIfAborted();
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    options.onProgress?.({ phase: "rasterize", current: 1, total: 1 });
    return [file];
  }
  options.onProgress?.({ phase: "rasterize", current: 0, indeterminate: true });
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  throwIfAborted();
  const data = new Uint8Array(await file.arrayBuffer());
  throwIfAborted();
  const loadingTask = pdfjs.getDocument({ data, isEvalSupported: false });
  let disposal: Promise<void> | undefined;
  const destroy = () => disposal ??= loadingTask.destroy();
  const cancelLoading = () => { void destroy().catch(() => undefined); };
  options.signal?.addEventListener("abort", cancelLoading, { once: true });
  try {
    const pdf = await loadingTask.promise;
    throwIfAborted();
    const baseName = file.name.replace(/\.pdf$/i, "");
    const pages: File[] = [];
    const limit = Math.min(options.pageBudget ?? MAX_VISUAL_IMPORT_PAGES, IMPORT_LIMITS.MAX_IMAGE_COUNT);
    if (options.physicalPage === undefined && pdf.numPages > limit) throw new Error(`남은 처리 범위는 ${limit}페이지입니다. PDF를 나눠서 선택하세요.`);
    let bytesLeft = options.byteBudget ?? IMPORT_LIMITS.MAX_UNCOMPRESSED_BYTES;
    const first = options.physicalPage ?? 1;
    const last = options.physicalPage ?? pdf.numPages;
    if (!Number.isInteger(first) || first < 1 || last > pdf.numPages) throw new Error("PDF 물리 페이지가 범위를 벗어났습니다.");
    for (let pageNumber = first; pageNumber <= last; pageNumber += 1) {
      throwIfAborted();
      options.onProgress?.({ phase: "rasterize", current: pageNumber - 1, total: pdf.numPages });
      const page = await pdf.getPage(pageNumber);
      let canvas: HTMLCanvasElement | undefined;
      try {
        const base = page.getViewport({ scale: 1 });
        const scale = options.pageBudget === undefined ? 1.5 : Math.min(2.5, 3000 / Math.max(base.width, base.height));
        const viewport = page.getViewport({ scale: options.scale ?? scale });
        const size = validatePdfViewport(viewport.width, viewport.height, pageNumber);
        if (options.onPdfText) {
          let runs: PdfTextRun[] = [];
          try {
            const content = await page.getTextContent();
            runs = collectPdfRuns(content.items, viewport);
          } catch {
            // A damaged or missing text layer must not prevent a valid page raster from being read.
            throwIfAborted();
          }
          options.onPdfText(pageNumber, runs);
        }
        throwIfAborted();
        canvas = document.createElement("canvas");
        canvas.width = size.width;
        canvas.height = size.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("PDF 페이지 캔버스를 준비하지 못했습니다.");
        const renderTask = page.render({ canvas, canvasContext: context, viewport });
        const cancelRender = () => renderTask.cancel();
        options.signal?.addEventListener("abort", cancelRender, { once: true });
        try {
          await renderTask.promise;
        } finally {
          options.signal?.removeEventListener("abort", cancelRender);
        }
        throwIfAborted();
        const image = await canvasToFile(canvas, `${baseName}-page-${String(pageNumber).padStart(3, "0")}.png`);
        bytesLeft -= image.size;
        if (bytesLeft < 0 || image.size > IMPORT_LIMITS.MAX_IMAGE_BYTES)
          throw new Error(`PDF ${pageNumber}쪽에서 원본 이미지 용량 한도를 넘었습니다. PDF를 나눠서 선택하세요.`);
        pages.push(image);
        throwIfAborted();
        options.onProgress?.({ phase: "rasterize", current: pageNumber, total: pdf.numPages });
      } finally {
        if (canvas) { canvas.width = 0; canvas.height = 0; }
        page.cleanup();
      }
    }
    return pages;
  } catch (error) {
    throwIfAborted();
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", cancelLoading);
    await destroy().catch(() => undefined);
  }
}
