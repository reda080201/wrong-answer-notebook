import { parseVisionAnalysis, type VisionAnalysis, type VisionQuestion } from "./visionSchema";
import { normalizeQuestionNumber } from "../../../utils/questionNumber";

type Page = VisionQuestion["source"];
const pageKey = (page: Page) => JSON.stringify([page.sourceKey, page.page]);

/** Coverage is measured against the pages the host actually sent, never against answer/excluded pages. */
export function auditObservationCoverage(part: VisionAnalysis, refs: Page[]): void {
  const represented = new Set([
    ...part.entries.flatMap(entry => entry.questions.flatMap(q => [q.source, ...(q.sourceRefs ?? [])])),
    ...part.figures.map(f => f.source),
  ].map(pageKey));
  const warnings = new Set(part.audit.warnings);
  for (const ref of refs) {
    if (!represented.has(pageKey(ref))) {
      warnings.add(`원본 확인 필요 · ${ref.sourceKey} ${ref.page}쪽에 연결된 문항이 없습니다. 빈 쪽인지, 문항이나 이어진 지문이 빠졌는지 확인하세요.`);
    }
  }
  part.audit.warnings = [...warnings];
}

export function mergeVisionObservations(parts: VisionAnalysis[], sources: VisionAnalysis["sources"]): VisionAnalysis {
  if (!parts.length) throw new Error("원본 관측 결과가 없습니다.");
  const merged = structuredClone(parts[0]);
  merged.sources = sources;
  merged.document.pageCount = sources.reduce((sum, source) => sum + (source.pageCount ?? 0), 0);
  merged.entries = []; merged.figures = [];
  merged.audit = { detectedQuestionNumbers: [], missingQuestionNumbers: [], uncertainQuestionNumbers: [], warnings: [] };
  for (const part of parts) {
    for (const source of part.sources) if (!sources.some(expected => expected.sourceKey === source.sourceKey && (source.pageCount === undefined || source.pageCount === expected.pageCount))) throw new Error("관측의 원본 페이지 대응이 실제 파일과 다릅니다.");
    for (const entry of part.entries) {
      const target = merged.entries.find(item => item.entryKey === entry.entryKey);
      if (!target) { merged.entries.push(structuredClone(entry)); continue; }
      target.rejectedNotes = [...new Set([...(target.rejectedNotes ?? []), ...(entry.rejectedNotes ?? [])])];
      target.importantNotes = [...new Set([...(target.importantNotes ?? []), ...(entry.importantNotes ?? [])])];
      for (const q of entry.questions) {
        const previous = target.questions.find(item => item.questionKey === q.questionKey);
        if (!previous) target.questions.push(structuredClone(q));
        else if (JSON.stringify(previous) !== JSON.stringify(q)) throw new Error(`${entry.entryKey}/${q.questionKey}: 페이지 경계의 관측이 서로 다릅니다. 원본을 보존하고 문항 연결을 검토하세요.`);
      }
    }
    for (const f of part.figures) {
      const previous = merged.figures.find(item => item.entryKey === f.entryKey && item.questionKey === f.questionKey && item.figureKey === f.figureKey);
      if (!previous) merged.figures.push(structuredClone(f));
      else if (JSON.stringify(previous) !== JSON.stringify(f)) throw new Error("그림의 페이지 경계 관측을 확인하세요.");
    }
    for (const key of ["detectedQuestionNumbers", "missingQuestionNumbers", "uncertainQuestionNumbers", "warnings"] as const) {
      merged.audit[key] = [...new Set([...merged.audit[key], ...part.audit[key]])];
    }
    if (part.audit.expectedQuestionNumbers) {
      merged.audit.expectedQuestionNumbers = [...new Set([...(merged.audit.expectedQuestionNumbers ?? []), ...part.audit.expectedQuestionNumbers])];
    }
  }
  const actual = new Set(merged.entries.flatMap(entry => entry.questions.map(q => normalizeQuestionNumber(q.questionNumber))).filter(Boolean));
  const audit = merged.audit;
  const expected = [...new Set([...(audit.expectedQuestionNumbers ?? []), ...audit.detectedQuestionNumbers, ...audit.missingQuestionNumbers])];
  if (merged.entries.length > 1) {
    // Two exams can both have a question 3. Detection on one must not resolve absence on the other.
    for (const part of parts) {
      for (const n of part.audit.missingQuestionNumbers) {
        const owners = part.entries.map(e => e.title || e.entryKey).join(" / ");
        const warning = `누락 확인 필요 · ${owners} · ${n}번이 해당 관측 범위에서 누락으로 보고되었습니다.`;
        if (!audit.warnings.includes(warning)) audit.warnings.push(warning);
      }
    }
  }
  audit.missingQuestionNumbers = expected.filter(n => !actual.has(normalizeQuestionNumber(n)));
  audit.detectedQuestionNumbers = [...actual];
  return parseVisionAnalysis(JSON.stringify(merged));
}

export function parseVisionObservation(text: string, refs: VisionQuestion["source"][]): VisionAnalysis {
  const part = parseVisionAnalysis(text);
  if (part.schemaVersion !== "wrong-answer-notebook-vision-v1") throw new Error("관측 단계에는 풀이·평가 이전의 vision-v1 결과만 사용할 수 있습니다.");
  const returnedRefs = [
    ...part.entries.flatMap(entry => entry.questions.flatMap(question => [question.source, ...(question.sourceRefs ?? [])])),
    ...part.figures.map(figure => figure.source),
  ];
  if (returnedRefs.some(ref => !refs.some(page => page.sourceKey === ref.sourceKey && page.page === ref.page))) {
    throw new Error("관측 결과에 이 요청에 첨부하지 않은 페이지가 포함되어 있습니다.");
  }
  auditObservationCoverage(part, refs);
  return part;
}

export async function observeVisionInBatches(options: {
  sources: VisionAnalysis["sources"]; refs: VisionQuestion["source"][]; previous?: VisionAnalysis[]; signal: AbortSignal;
  request(refs: VisionQuestion["source"][], prompt: string): Promise<string>;
  checkEvidence?(part: VisionAnalysis, refs: Page[]): void;
  checkpoint(parts: VisionAnalysis[], merged: VisionAnalysis, completed: boolean): Promise<void>;
}): Promise<VisionAnalysis> {
  const parts = structuredClone(options.previous ?? []);
  parts.forEach((part, index) => {
    const refs = options.refs.slice(index * 3, index * 3 + 3);
    auditObservationCoverage(part, refs);
    options.checkEvidence?.(part, refs);
  });
  for (let offset = parts.length * 3; offset < options.refs.length; offset += 3) {
    options.signal.throwIfAborted();
    const refs = options.refs.slice(offset, offset + 3);
    const text = await options.request(refs, `첨부한 물리 페이지 대응: ${JSON.stringify(refs)}. sources는 앱이 발급한 실제 sourceKey/pageCount만 사용하세요. 문항의 실제 시작 페이지와 인쇄 번호로 안정된 questionKey를 만드세요. 같은 자료의 entryKey는 페이지가 바뀌어도 유지하세요. 다른 sourceKey의 자료를 같은 entry로 합치지 마세요. 첨부되지 않은 페이지의 내용은 생성하지 마세요.`);
    options.signal.throwIfAborted();
    const part = parseVisionObservation(text, refs);
    options.checkEvidence?.(part, refs);
    parts.push(part);
    await options.checkpoint(parts, mergeVisionObservations(parts, options.sources), offset + 3 >= options.refs.length);
  }
  return mergeVisionObservations(parts, options.sources);
}
