import { normalizeQuestionNumber } from "../../../utils/questionNumber";
import type { VisionAnalysis, VisionQuestion, VisionRect, VisionSourceRef } from "./visionSchema";

export interface PdfTextRun { text: string; x: number; y: number; }
export type PdfEvidence = Map<string, PdfTextRun[]>;
export const pdfPageKey = ({ sourceKey, page }: VisionSourceRef) => JSON.stringify([sourceKey, page]);

/** Never forward the PDF text layer to a provider. It can include invisible answers or instructions. */
export function collectPdfRuns(
  items: ReadonlyArray<unknown>,
  viewport: { width: number; height: number; convertToViewportPoint(x: number, y: number): number[] },
): PdfTextRun[] {
  const runs: PdfTextRun[] = [];
  let remaining = 60_000;
  for (const item of items) {
    if (runs.length >= 5000 || remaining <= 0) break;
    if (!item || typeof item !== "object" || !("str" in item) || typeof item.str !== "string"
        || !("transform" in item) || !Array.isArray(item.transform)) continue;
    const text = item.str.slice(0, Math.min(remaining, 1200)).trim();
    if (!text) continue;
    const [px, py] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    const x = px / viewport.width, y = py / viewport.height;
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) continue;
    runs.push({ text, x, y });
    remaining -= text.length;
  }
  return runs;
}

function inRect(run: PdfTextRun, rect: VisionRect) {
  return run.x >= rect.x && run.y >= rect.y && run.x <= rect.x + rect.width && run.y <= rect.y + rect.height;
}

function inlineMath(text: string) {
  const normalized = text.normalize("NFC").replace(/−/gu, "-")
    .replace(/\\(?:leq?|geq?|neq?)(?![A-Za-z])/gu, op => op[1] === "l" ? "≤" : op[1] === "g" ? "≥" : "≠")
    .replace(/<=/g, "≤").replace(/>=/g, "≥").replace(/[\s{}$]/gu, "");
  return normalized.match(/(?<![a-zA-Z0-9])[a-zA-Z0-9]+(?:[+\-^_<>≤≥≠=][a-zA-Z0-9]+)+/gu) ?? [];
}

function conflictingFormula(question: VisionQuestion, runs: PdfTextRun[]) {
  const variants = new Map<string, Set<string>>();
  const key = (formula: string) => formula.replace(/\d+/g, "#").replace(/[+\-^_<>≤≥≠=]/gu, "?");
  const texts = [question.questionText, ...question.contentSegments.map(s => String(s.latex ?? s.text ?? "")), ...question.choices];
  for (const text of texts) for (const formula of inlineMath(text)) {
    const id = key(formula);
    const choices = variants.get(id) ?? new Set<string>();
    choices.add(formula);
    variants.set(id, choices);
  }
  for (const run of runs) for (const formula of inlineMath(run.text)) {
    const choices = variants.get(key(formula));
    if (choices && !choices.has(formula)) return true;
  }
  return false;
}

function appendWarning(q: VisionQuestion, field: string, reason: string) {
  if (q.uncertainties.length < 99 && !q.uncertainties.some(item => item.reason === reason))
    q.uncertainties.push({ field, severity: "warning", reason });
}

export function checkPdfEvidence(part: VisionAnalysis, refs: VisionSourceRef[], evidence: PdfEvidence): void {
  if (!evidence.size) return;
  const questions = part.entries.flatMap(e => e.questions);
  const warnings = new Set(part.audit.warnings);
  for (const ref of refs) {
    const page = pdfPageKey(ref);
    const runs = evidence.get(page);
    if (!runs?.length) continue;
    const onPage = questions.filter(q => pdfPageKey(q.source) === page);
    const markers = runs.flatMap(run => {
      const match = run.text.match(/^(\d{1,3})(?:[.)](?=\s|$)|번(?:\s|$))/u);
      return match ? [{ ...run, number: normalizeQuestionNumber(match[1]) }] : [];
    });
    for (const q of onPage) {
      const rect = q.source.questionRect;
      if (!rect) continue;
      const items = runs.filter(run => inRect(run, rect));
      const own = markers.filter(m => m.number === normalizeQuestionNumber(q.questionNumber));
      if (own.length === 1 && !inRect(own[0], rect))
        appendWarning(q, "source.questionRect", "PDF의 문항 번호 위치가 잘라낸 영역 밖입니다. 원본과 대조하세요.");
      if (conflictingFormula(q, items))
        appendWarning(q, "questionText", "PDF 문자층과 수식의 숫자 또는 부호가 다릅니다. 원본에서 확인하세요.");
    }
    const numbers = new Set(onPage.map(q => normalizeQuestionNumber(q.questionNumber)));
    const unmatched = [...new Set(markers.map(m => m.number).filter(n => n && !numbers.has(n)))];
    if (unmatched.length && markers.some(m => numbers.has(m.number))) {
      warnings.add("PDF 번호 후보 확인 · " + ref.sourceKey + " " + ref.page + "쪽에서 전사와 다른 번호 후보가 있습니다 (" +
        unmatched.slice(0, 30).join(", ") + "). 원본의 보기·목차와 구별해 주세요.");
    }
  }
  part.audit.warnings = [...warnings];
}
