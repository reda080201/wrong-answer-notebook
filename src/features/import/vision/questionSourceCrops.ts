import type { QuestionSourceCrop } from "../../../models/entry";
import { isValidNormalizedCrop } from "../../../utils/normalizedCrop";
import { IMPORT_LIMITS } from "../services/importLimits";
import { decodeImportImage } from "../services/validateImportImage";
import type { VisionQuestion, VisionRect, VisionSourceRef } from "./visionSchema";

const fullPage = { x: 0, y: 0, width: 1, height: 1 };

/** The primary source is often repeated in sourceRefs. Keep separate regions on the same page. */
function distinctRegions(question: VisionQuestion) {
  const refs = [question.source, ...(question.sourceRefs ?? [])];
  const pageKey = (ref: VisionSourceRef) => JSON.stringify([ref.sourceKey, ref.page]);
  const localized = new Set(refs.filter(ref => ref.questionRect).map(pageKey));
  const seen = new Set<string>();
  return refs.filter(ref => {
    const page = pageKey(ref);
    if (!ref.questionRect && localized.has(page)) return false;
    const rect = ref.questionRect ?? fullPage;
    if (!isValidNormalizedCrop(rect)) throw new Error(`${question.questionKey}: 문항 영역이 원본 페이지를 벗어납니다.`);
    const key = JSON.stringify([page, rect.x, rect.y, rect.width, rect.height]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function cropToPng(bitmap: ImageBitmap, rect: VisionRect, name: string) {
  // Round outwards so fractional boundaries do not trim a stroke at the edge.
  const x = Math.floor(rect.x * bitmap.width), y = Math.floor(rect.y * bitmap.height);
  const width = Math.ceil((rect.x + rect.width) * bitmap.width) - x;
  const height = Math.ceil((rect.y + rect.height) * bitmap.height) - y;
  if (width < 1 || height < 1) throw new Error("문항 영역이 한 픽셀보다 작습니다.");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("문항 원본을 읽을 수 없습니다.");
    context.drawImage(bitmap, x, y, width, height, 0, 0, width, height);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    if (!png?.size || png.type !== "image/png") throw new Error("문항 원본 PNG 생성에 실패했습니다.");
    if (png.size > IMPORT_LIMITS.MAX_IMAGE_BYTES) throw new Error("문항 원본 PNG 용량이 허용 범위를 넘습니다.");
    return new File([png], name, { type: "image/png" });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** Render only measured regions. Keep source-page indices local to this entry. */
export async function createQuestionSourceCrops(
  questions: VisionQuestion[],
  entryIndex: number,
  entryPages: File[],
  filenameFor: (ref: VisionSourceRef) => string,
  files: File[],
  signal?: AbortSignal,
): Promise<QuestionSourceCrop[]> {
  const crops: QuestionSourceCrop[] = [];
  const byPage = new Map<File, Array<{ name: string; rect: VisionRect }>>();
  let fileCount = files.length;
  let totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  for (const [index, question] of questions.entries()) {
    signal?.throwIfAborted();
    if (!question.questionNumber) throw new Error(`${question.questionKey}: 문항 번호를 확인하세요.`);
    for (const [order, ref] of distinctRegions(question).entries()) {
      const filename = filenameFor(ref);
      const page = entryPages.findIndex(file => file.name === filename);
      if (page === -1) throw new Error("문항의 원본 페이지를 찾을 수 없습니다.");
      const id = `v8_question_${entryIndex}_${index + 1}_${order}`;
      const rect = ref.questionRect ?? fullPage;
      let image = filename;
      if (rect.width !== 1 || rect.height !== 1) {
        if (++fileCount > IMPORT_LIMITS.MAX_IMAGE_COUNT) throw new Error("원본과 문항 이미지 수가 허용 범위를 넘습니다. 자료를 나누어 주세요.");
        image = `${id}-original.png`;
        const source = entryPages[page];
        const jobs = byPage.get(source) ?? [];
        jobs.push({ name: image, rect });
        byPage.set(source, jobs);
      }
      crops.push({ id, questionNumber: question.questionNumber, image, sourcePageImage: filename, page: page + 1, order, cropRect: { ...rect } });
    }
  }

  // A phone photo can contain many questions. Decode each page once and release it before the next.
  for (const [source, jobs] of byPage) {
    signal?.throwIfAborted();
    const bitmap = await decodeImportImage(source);
    try {
      for (const job of jobs) {
        signal?.throwIfAborted();
        const file = await cropToPng(bitmap, job.rect, job.name);
        signal?.throwIfAborted();
        totalBytes += file.size;
        if (totalBytes > IMPORT_LIMITS.MAX_UNCOMPRESSED_BYTES) throw new Error("원본과 문항 이미지 용량이 허용 범위를 넘습니다. 자료를 나누어 주세요.");
        files.push(file);
      }
    } finally {
      bitmap.close();
    }
  }
  return crops;
}
