import { describe, expect, it } from "vitest";
import cases from "../../../../tools/diagram_pipeline/tests/fixtures/vision-v2-cases.json";
import type { WrongAnswerEntry } from "../../../types";
import { parseAllInOneImport } from "../../../utils/importStudyText";
import { confirmAssessmentAnswer, isAnswerReadyForGrading, needsAssessmentConfirmation } from "../../../utils/studyAssessment";
import { createExamSession } from "../../exam/services/examSession";
import { parseVisionAnalysis, type VisionAnalysis } from "./visionSchema";
import { prepareOriginalVisionImport } from "./visionJob";
import { entryVisionAudit, visionReviewReasons } from "./visionReview";

function fixture() {
  const analysis = parseVisionAnalysis(cases.find(c => c.valid)!.text);
  const q = analysis.entries[0].questions[0];
  analysis.figures = [];
  analysis.audit.warnings = [];
  q.figureKeys = [];
  delete q.source.questionRect;
  q.questionText = "$x < 3$";
  q.contentSegments = [{ id: "s1", type: "text", text: "$x < 3$" }];
  q.studyAssessment!.sourceAnswer.status = "matched";
  q.studyAssessment!.sourceAnswer.value = q.studyAssessment!.solution.proposedAnswer;
  return { analysis, q };
}

async function roundTrip(analysis: VisionAnalysis) {
  const { document } = await prepareOriginalVisionImport(parseVisionAnalysis(JSON.stringify(analysis)), [new File([""], "source.png")]);
  return parseAllInOneImport(JSON.stringify(document), "visual-paper-import.json", "수학").entries[0];
}

describe("vision transcription and grading", () => {
  it("preserves missing numbers and transcription errors through the real import parser even if the solution is marked matched", async () => {
    const { analysis, q } = fixture();
    q.uncertainties = [{ field: "questionText", severity: "error", reason: "부등호 판독 불가" }];
    analysis.audit.expectedQuestionNumbers = ["1", "2", "3"];
    analysis.audit.missingQuestionNumbers = ["2"];
    analysis.audit.warnings = ["2번 문항 누락", "2번 문항 누락"];
    const entry = await roundTrip(analysis);
    expect(entry.importAudit).toMatchObject({
      expectedQuestionNumbers: ["1", "2", "3"], detectedQuestionNumbers: ["1"],
      missingQuestionNumbers: ["2", "3"], needsReviewCount: 3,
    });
    expect(entry.memo?.match(/2번 문항 누락/g)).toHaveLength(1);
    expect(entry.structuredQuestions![0]).toMatchObject({ warning: expect.stringContaining("부등호 판독 불가"), needsReview: true });
    expect(entry.questionMeta![0].needsReview).toBe(true);
    expect(entry.answerKey).toHaveLength(1);
    const answer = entry.answerKey![0];
    expect(answer).toMatchObject({ answerProvenance: { kind: "source" }, needsReview: true, processingStatus: "needs_review" });
    expect(answer.sourceNote).toContain("부등호 판독 불가");
    expect(needsAssessmentConfirmation(answer)).toBe(true);
    expect(isAnswerReadyForGrading({ ...answer, needsReview: false })).toBe(false);
    expect(createExamSession(entry as WrongAnswerEntry).questions[0].correctAnswer).toBeUndefined();
    const confirmed = confirmAssessmentAnswer(answer);
    expect(isAnswerReadyForGrading(confirmed)).toBe(true);
    expect(createExamSession({ ...entry, answerKey: [confirmed] } as WrongAnswerEntry).questions[0].correctAnswer).toBe("②");
  });

  it("keeps warnings about lost pages out of answer metadata and recomputes missing numbers when the model omits them", async () => {
    const { analysis } = fixture();
    analysis.audit.expectedQuestionNumbers = ["01", "02"];
    analysis.audit.warnings = ["원본 확인 필요 · upload-1 2쪽 문항 미관측"];
    const entry = await roundTrip(analysis);
    expect(entry.importAudit?.missingQuestionNumbers).toEqual(["2"]);
    expect(entry.answerKey).toHaveLength(1);
    expect(entry.memo).toContain("upload-1 2쪽");
    expect(isAnswerReadyForGrading(entry.answerKey![0])).toBe(true);
  });

  it("does not silently promote an unexpected observation-stage answer to a grading key", async () => {
    const { analysis, q } = fixture();
    analysis.schemaVersion = "wrong-answer-notebook-vision-v1";
    delete q.studyAssessment;
    q.extractedAnswer = "①";
    const answer = (await roundTrip(analysis)).answerKey![0];
    expect(answer.answerProvenance?.kind).toBe("gpt_estimate");
    expect(isAnswerReadyForGrading(answer)).toBe(false);
    expect(isAnswerReadyForGrading(confirmAssessmentAnswer(answer))).toBe(true);
  });

  it("blocks an uncertain number, an out-of-range answer or a high-risk figure label", async () => {
    const { analysis, q } = fixture();
    analysis.audit.uncertainQuestionNumbers = ["01번"];
    expect(isAnswerReadyForGrading((await roundTrip(analysis)).answerKey![0])).toBe(false);
    analysis.audit.uncertainQuestionNumbers = [];
    q.studyAssessment!.solution.proposedAnswer = q.studyAssessment!.sourceAnswer.value = "⑤";
    const entry = await roundTrip(analysis);
    expect(entry.structuredQuestions![0].warning).toContain("선택지");
    expect(isAnswerReadyForGrading(entry.answerKey![0])).toBe(false);
    const figure = parseVisionAnalysis(cases.find(c => c.valid)!.text).figures[0];
    figure.uncertainties = [{ field: "label", reason: "끝점 식별 불가", severity: "warning" }];
    expect(visionReviewReasons(q, [figure]).join(" ")).toContain("끝점 식별 불가");
  });

  it.each(["x \\leq 3", "x > 3", "x < −3", "x < 8"])("detects discrepant equation %s", text => {
    const { q } = fixture();
    q.contentSegments = [{ id: "eq", type: "equation", latex: text, display: true }];
    expect(visionReviewReasons(q).join(" ")).toContain("수식 기호");
  });

  it.each(["wrong-answer-notebook-vision-v1", "wrong-answer-notebook-vision-v2"] as const)(
    "warns on valid JSON with a damaged fraction in %s", async version => {
      const { analysis, q } = fixture();
      analysis.schemaVersion = version;
      if (version === "wrong-answer-notebook-vision-v1") delete q.studyAssessment;
      q.questionText = JSON.parse('"\\frac{1}{2}"');
      q.contentSegments = [{ id: "eq", type: "equation", display: true, latex: q.questionText }];
      const entry = await roundTrip(analysis);
      expect(entry.structuredQuestions![0]).toMatchObject({ needsReview: true, warning: expect.stringContaining("역슬래시") });
      expect(entry.importAudit?.needsReviewCount).toBe(1);
      expect(isAnswerReadyForGrading(entry.answerKey?.[0])).toBe(false);
    });

  it.each([
    ["$x < 1$", "x \\leq 1", "수식 기호"],
    ["\\frac{1}{2}", "\frac{1}{2}", "역슬래시"],
    ["$x$", "\\\\frac{1}{2}", "역슬래시"],
  ])("flags direct Import-v2 mismatches before grading %s", (questionText, latex, warning) => {
    const raw = {
      schemaVersion: "wrong-answer-notebook-import-v2", importType: "problem_sheet",
      entries: [{
        entryKind: "problem_sheet", title: "합성", subject: "수학", sourcePageImages: ["one.png"],
        questions: [{ questionNumber: "1", questionText, source: { page: 1 }, contentSegments: [{ id: "eq", type: "equation", latex }] }],
        answerKey: [{ id: "a", questionNumber: "1", answer: "2", processingStatus: "ready" }],
      }],
    };
    const entry = parseAllInOneImport(JSON.stringify(raw)).entries[0];
    expect(entry.structuredQuestions![0]).toMatchObject({ needsReview: true, warning: expect.stringContaining(warning) });
    expect(entry.answerKey![0]).toMatchObject({ processingStatus: "needs_review", answerProvenance: { kind: "unverified_import" } });
    expect(isAnswerReadyForGrading(entry.answerKey![0])).toBe(false);
    expect(isAnswerReadyForGrading(confirmAssessmentAnswer(entry.answerKey![0]))).toBe(true);
  });

  it("ignores formatting, informational observations and non-duplicated parts, without changing manual answer policy", () => {
    const { q } = fixture();
    q.questionText = "$x^{2} ≤ −3$";
    q.contentSegments = [{ id: "eq", type: "equation", latex: "x^2\\leq -3" }];
    q.uncertainties = [{ field: "page", severity: "info", reason: "여백" }];
    expect(visionReviewReasons(q)).toEqual([]);
    q.contentSegments.push({ id: "extra", type: "condition", text: "실수 범위에서 구한다." });
    expect(visionReviewReasons(q)).toEqual([]);
    expect(isAnswerReadyForGrading({ answer: "②", needsReview: true })).toBe(true);
  });

  it("does not assign document-wide missing numbers to the wrong exam", () => {
    const { analysis } = fixture();
    const other = structuredClone(analysis.entries[0]);
    other.entryKey = "exam-b";
    other.questions[0].questionNumber = "2";
    analysis.entries.push(other);
    analysis.audit.expectedQuestionNumbers = ["1", "2", "3"];
    const { audit, importantNotes } = entryVisionAudit(analysis, other);
    expect(audit.expectedQuestionNumbers).toEqual(["2"]);
    expect(audit.missingQuestionNumbers).toEqual([]);
    expect(JSON.stringify(importantNotes)).toContain("누락 번호 · 3");
  });
});
