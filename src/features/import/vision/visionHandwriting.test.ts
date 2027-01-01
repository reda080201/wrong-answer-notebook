import { describe, expect, it } from "vitest";
import fixtures from "../../../../tools/diagram_pipeline/tests/fixtures/vision-v2-cases.json";
import { normalizeEntry } from "../../../utils/entry";
import { parseAllInOneImport, parseImportedStudyText } from "../../../utils/importStudyText";
import { validateImportedStudyData } from "../../../utils/importValidation";
import { normalizeEntryDraftForSave } from "../../entries/model/entryDraft";
import { canonicalizeImportDraftForSave } from "../services/importSavePolicy";
import { prepareOriginalVisionImport } from "./visionJob";
import { parseVisionAnalysis } from "./visionSchema";

describe("handwriting observations", () => {
  it.each(["v1", "v2"])("keeps identical print in every question and answer through %s import, save and reload", async version => {
    const analysis = parseVisionAnalysis(fixtures.find(item => item.valid)!.text);
    const entry = analysis.entries[0];
    entry.rejectedNotes = ["공통 인쇄 조건"];
    const first = entry.questions[0];
    first.rejectedNotes = ["x=123", "여백에만 쓴 말"];
    first.questionText = "공통 인쇄 조건 x=123";
    first.contentSegments = [{ id: "text", type: "text", text: first.questionText }];
    first.figureKeys = [];
    first.choices = ["① x=123", "② x=124"];
    first.source = { sourceKey: "upload-1", page: 1 };
    analysis.figures = [];
    if (version === "v1") {
      analysis.schemaVersion = "wrong-answer-notebook-vision-v1";
      delete first.studyAssessment;
      first.extractedAnswer = "x=123";
      first.explanationDraft = "공통 인쇄 조건 x=123";
    } else {
      first.studyAssessment!.sourceAnswer.value = "x=123";
      first.studyAssessment!.sourceAnswer.explanation = "공통 인쇄 조건 x=123";
    }
    const second = structuredClone(first);
    delete second.rejectedNotes;
    second.questionKey = "second";
    second.questionNumber = "2";
    second.contentSegments.push({ id: "math", type: "equation", latex: "x=123" });
    entry.questions.push(second);
    analysis.audit = { detectedQuestionNumbers: ["1", "2"], missingQuestionNumbers: [], uncertainQuestionNumbers: [], warnings: [] };
    const prepared = await prepareOriginalVisionImport(parseVisionAnalysis(JSON.stringify(analysis)), [new File(["page"], "page.png")]);
    const imported = parseAllInOneImport(JSON.stringify(prepared.document)).entries[0];
    expect(imported.rejectedNotesMode).toBe("observation");
    expect(imported.rejectedNotes).toEqual(["공통 인쇄 조건", "x=123", "여백에만 쓴 말"]);
    expect(validateImportedStudyData(imported).issues).toContainEqual(expect.objectContaining({
      id: "rejected-note-possible-leak", severity: "warning",
    }));
    const saved = normalizeEntryDraftForSave(canonicalizeImportDraftForSave(imported));
    const reloaded = normalizeEntry(JSON.parse(JSON.stringify({ ...saved, id: "test", createdAt: "2026-01-01", updatedAt: "2026-01-01" })));
    expect(reloaded.rejectedNotes).toEqual(imported.rejectedNotes);
    expect(reloaded.question).toContain("공통 인쇄 조건 x=123");
    expect(reloaded.question).not.toContain("여백에만 쓴 말");
    expect(reloaded.structuredQuestions).toHaveLength(2);
    expect(reloaded.answerKey).toHaveLength(2);
    for (const question of reloaded.structuredQuestions!) {
      expect(question.questionText).toContain("공통 인쇄 조건 x=123");
      expect(question.choices).toContain("① x=123");
    }
    expect(reloaded.structuredQuestions![1].contentSegments).toContainEqual(expect.objectContaining({ type: "equation", latex: "x=123" }));
    for (const answer of reloaded.answerKey!) {
      expect(answer.answer).toBe("x=123");
      expect(answer.explanation).toBe("공통 인쇄 조건 x=123");
    }
  });

  it("keeps legacy removal explicit when importing or saving an unmarked list", () => {
    const parsed = parseImportedStudyText(JSON.stringify({
      question: "1. 인쇄 본문 학생 필기", rejectedNotes: ["학생 필기"],
      answerKey: [{ questionNumber: "1", answer: "123 학생 필기", explanation: "풀이 학생 필기" }],
    })).data;
    expect(parsed.question).toBe("1. 인쇄 본문");
    expect(parsed.answerKey?.[0].answer).toBe("123");
    expect(canonicalizeImportDraftForSave({ ...parsed, memo: "기록 학생 필기" }).memo).toBe("기록");
  });
});
