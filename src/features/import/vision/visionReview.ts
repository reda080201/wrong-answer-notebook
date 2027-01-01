import { normalizeQuestionNumber } from "../../../utils/questionNumber";
import { questionMathWarnings } from "../../../utils/importMathReview";
import type { VisionAnalysis, VisionFigure, VisionQuestion } from "./visionSchema";

type Entry = VisionAnalysis["entries"][number];
const labels = (numbers: Array<string | null>) =>
  [...new Set(numbers.map(normalizeQuestionNumber).filter(Boolean))];

/** The vision audit is document-wide. Never infer the owner of a missing number across exams. */
export function entryVisionAudit(analysis: VisionAnalysis, entry: Entry) {
  const { audit, entries } = analysis;
  const detected = labels(entry.questions.map(q => q.questionNumber));
  const allDetected = entries.length === 1 ? detected : labels(entries.flatMap(e => e.questions.map(q => q.questionNumber)));
  const allExpected = labels([...(audit.expectedQuestionNumbers ?? []), ...audit.missingQuestionNumbers, ...audit.detectedQuestionNumbers]);
  const missing = allExpected.filter(n => !allDetected.includes(n));
  const uncertain = labels(audit.uncertainQuestionNumbers);
  const warnings = new Set(audit.warnings.map(w => w.trim()).filter(Boolean));
  if (entries.length > 1 && missing.length) {
    warnings.add("전체 자료에서 소속 회차를 확인해야 하는 누락 번호 · " + missing.join(", "));
  }
  return {
    audit: {
      expectedQuestionNumbers: entries.length === 1 ? allExpected : detected,
      detectedQuestionNumbers: detected,
      missingQuestionNumbers: entries.length === 1 ? missing : [],
      uncertainQuestionNumbers: entries.length === 1 ? uncertain : uncertain.filter(n => detected.includes(n)),
    },
    // Bare strings containing a number can be interpreted as answer notes by splitImportantNotes.
    importantNotes: [...(entry.importantNotes ?? []), ...Array.from(warnings)
      .filter(text => !entry.importantNotes?.includes(text)).map(text => ({ text }))],
  };
}

function uncertaintyWarnings(observations: unknown[]) {
  return observations.flatMap(value => {
    const { field, reason, severity } = value as VisionQuestion["uncertainties"][number];
    return severity === "info" ? [] : [(field || "원문") + " · " + (reason || "판독 결과를 확인하세요.")];
  });
}

function sourceChoiceMissing(q: VisionQuestion): boolean {
  const answer = q.studyAssessment?.sourceAnswer.value?.trim().normalize("NFKC");
  if (!answer || !q.choices.length || !/^(?:\d{1,2}번?|\(\d{1,2}\))$/.test(answer)) return false;
  const markers = q.choices.map(choice => {
    const match = choice.trim().match(/^([①-⑩]|\(\d{1,2}\)|\d{1,2}\)|\d{1,2}\.(?=\s))/u);
    return match?.[1].normalize("NFKC").replace(/\D/g, "");
  });
  return markers.every(Boolean) && !markers.includes(answer.replace(/\D/g, ""));
}

/** Keep transcription warnings independent from the model's later solution confidence. */
export function visionReviewReasons(q: VisionQuestion, figures: VisionFigure[] = [], uncertainNumbers: string[] = []) {
  const warnings = new Set(uncertaintyWarnings(q.uncertainties));
  for (const f of figures) {
    for (const detail of uncertaintyWarnings(f.uncertainties)) warnings.add("그림 " + f.figureKey + " · " + detail);
  }
  if (uncertainNumbers.includes(normalizeQuestionNumber(q.questionNumber))) warnings.add("인쇄된 문항 번호를 확인하세요.");
  for (const reason of questionMathWarnings(q)) warnings.add(reason);
  if (sourceChoiceMissing(q)) warnings.add("원문 정답에 해당하는 선택지 기호가 없습니다.");
  return [...warnings];
}
