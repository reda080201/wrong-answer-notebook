import { normalizeQuestionNumber } from "../../../utils/questionNumber";
import { parseVisionAnalysis, type VisionAnalysis } from "./visionSchema";

export const visionNumber = (number: string | null) => normalizeQuestionNumber(number).replace(/\s/g, "");

export function pendingVisionNumbers(analysis: VisionAnalysis) {
  return analysis.entries.flatMap((entry, ei) => {
    const counts = new Map<string, number>();
    for (const q of entry.questions) {
      const number = visionNumber(q.questionNumber);
      counts.set(number, (counts.get(number) ?? 0) + 1);
    }
    return entry.questions.flatMap((q, qi) => {
      const number = visionNumber(q.questionNumber);
      return !number || counts.get(number)! > 1 ? [{ ei, qi, entry, q }] : [];
    });
  });
}

/** Keep keys, ownership, other questions and existing warnings intact. Never guess a label. */
export function correctVisionNumber(analysis: VisionAnalysis, ei: number, qi: number, input: string) {
  const number = visionNumber(input);
  if (!number) throw new Error("인쇄 번호를 입력하세요.");
  const entry = analysis.entries[ei];
  if (entry.questions.some((q, i) => i !== qi && visionNumber(q.questionNumber) === number))
    throw new Error("이 자료에 같은 번호가 있습니다. 원본과 회차를 확인하세요.");
  const next = structuredClone(analysis);
  const q = next.entries[ei].questions[qi];
  q.questionNumber = input.trim();
  q.uncertainties.push({ field: "questionNumber", severity: "warning",
    reason: "인쇄 번호를 수정했습니다. 원본과 답안의 연결을 확인하세요." });
  const audit = next.audit;
  if (!audit.detectedQuestionNumbers.some(n => visionNumber(n) === number))
    audit.detectedQuestionNumbers.push(input.trim());
  if (next.entries.length === 1) audit.missingQuestionNumbers = audit.missingQuestionNumbers.filter(n => visionNumber(n) !== number);
  const text = JSON.stringify(next, null, 2);
  parseVisionAnalysis(text);
  return text;
}
