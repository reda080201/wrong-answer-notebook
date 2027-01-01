import { discardImportAssetSession, stageImportAssetFiles, type ImportAssetStageResult } from "../../../services/api/importAssets";
import { decodeImportImage } from "../services/validateImportImage";

const MiB = 1024 * 1024;
const maxImage = 10 * MiB;
const maxRequest = 14 * MiB;

export function imageBudgets(sizes: number[]) {
  if (sizes.length > 20) throw new Error("문항 한 개가 20쪽을 넘습니다. 연결된 원본 범위를 확인하세요.");
  // Leave small originals alone. Share the remaining bytes among the larger pages.
  let remaining = maxRequest;
  const result = [...sizes];
  const ordered = sizes.map((size, index) => ({ size, index })).sort((a,b) => a.size - b.size);
  ordered.forEach(({ size, index }, i) => {
    const limit = Math.min(maxImage, Math.floor(remaining / (sizes.length - i)));
    result[index] = Math.min(size, limit);
    remaining -= result[index];
  });
  return result;
}

async function analysisCopy(file: File, budget: number, signal: AbortSignal) {
  if (file.size <= budget) return file;
  signal.throwIfAborted();
  const bitmap = await decodeImportImage(file);
  const canvas = document.createElement("canvas");
  try {
    let scale = Math.min(1, 4600 / Math.max(bitmap.width, bitmap.height));
    for (let pass = 0; pass < 6; pass++) {
      signal.throwIfAborted();
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("분석용 이미지 캔버스를 만들 수 없습니다.");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", pass ? 0.94 : 0.98));
      if (!blob?.size || blob.type !== "image/jpeg") break;
      if (blob.size <= budget) return new File([blob], file.name.replace(/\.[^.]+$/, "-analysis.jpg"), { type: blob.type });
      scale *= Math.min(0.88, 0.94 * Math.sqrt(budget / blob.size));
    }
    throw new Error("AI 요청 용량에 맞는 사본을 만들지 못했습니다. 원본을 나누어 주세요.");
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}

/** Temporary request copies never become original evidence or a committed asset. */
export async function withRequestImages<T>(
  files: File[], staged: ImportAssetStageResult, signal: AbortSignal,
  request: (names: string[], sessionId: string) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const budgets = imageBudgets(files.map(f => f.size));
  const names = (session: ImportAssetStageResult, sources: File[]) => sources.map(f => {
    const name = session.sourceToStaged[f.name];
    if (!name) throw new Error("원본 분석 파일을 찾지 못했습니다.");
    return name;
  });
  if (files.every((file, i) => file.size <= budgets[i]))
    return request(names(staged, files), staged.sessionId);
  const copies: File[] = [];
  for (const [i, file] of files.entries()) copies.push(await analysisCopy(file, budgets[i], signal));
  signal.throwIfAborted();
  const temporary = await stageImportAssetFiles(copies);
  if (!temporary) throw new Error("AI 요청용 임시 이미지를 준비하지 못했습니다.");
  try {
    signal.throwIfAborted();
    return await request(names(temporary, copies), temporary.sessionId);
  } finally {
    await discardImportAssetSession(temporary.sessionId);
  }
}
