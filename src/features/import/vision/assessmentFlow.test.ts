import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import cases from "../../../../tools/diagram_pipeline/tests/fixtures/vision-v2-cases.json";
import { ANSWER_EXPOSURE_WARNING, parseVisionAnalysis } from "./visionSchema";
import { runPrepackageAssessment, type AssessmentStageCache } from "./assessmentFlow";
import type { VisionProviderReceipt } from "../../../services/api/ai";

beforeEach(async () => vi.stubGlobal("crypto", (await vi.importActual<{ webcrypto: Crypto }>("node:crypto")).webcrypto));
afterEach(() => vi.unstubAllGlobals());
const fixture = () => parseVisionAnalysis(cases.find(item => item.valid)!.text);
const receipt = (value: unknown): VisionProviderReceipt => ({ text: JSON.stringify(value), provider: "openai", model: "gpt-fixture", providerRequestId: "fixture-response", requestId: "fixture-request", responseHash: "a".repeat(64), completedAtMs: Date.parse("2026-10-27T00:00:00Z") });

describe("pre-package assessment order", () => {
  it("surfaces failure to persist answer eviction without proceeding to generation", async () => {
    const value = fixture(), a = value.entries[0].questions[0].studyAssessment!;
    value.sources[0].pageCount = 2;
    delete value.entries[0].questions[0].studyAssessment;
    value.schemaVersion = "wrong-answer-notebook-vision-v1";
    const request = vi.fn().mockResolvedValueOnce(receipt({assessmentStatus:a.assessmentStatus,solution:a.solution,warnings:a.warnings}))
      .mockResolvedValueOnce(receipt({scores:a.scores,classification:a.classification,learning:a.learning}))
      .mockResolvedValueOnce(receipt({sourceAnswer:{...a.sourceAnswer,sourceKey:value.sources[0].sourceKey,page:1}}));
    const progress = vi.fn();
    await expect(runPrepackageAssessment(value,request,{answerRefs:[{sourceKey:value.sources[0].sourceKey,page:2}],independent:false,signal:new AbortController().signal,progress,
      checkpoint:async (_a,_e,c) => { if (request.mock.calls.length === 3 && Object.keys(c).length === 2) throw new Error("checkpoint quota"); },
    })).rejects.toThrow("checkpoint quota");
    expect(request).toHaveBeenCalledTimes(3);
    expect(progress).not.toHaveBeenCalledWith("prepackage_validated");
  });
  it("evicts an out-of-range answer and retries only comparison", async () => {
    const value = fixture(), a = value.entries[0].questions[0].studyAssessment!;
    value.sources[0].pageCount = 2;
    delete value.entries[0].questions[0].studyAssessment;
    value.schemaVersion = "wrong-answer-notebook-vision-v1";
    let cache: AssessmentStageCache = {};
    const options = { answerRefs: [{sourceKey:value.sources[0].sourceKey,page:2}], independent:false, signal:new AbortController().signal, progress:vi.fn(), checkpoint:async (_a:unknown,_e:unknown,c:AssessmentStageCache) => { cache = {...c}; } };
    const request = vi.fn().mockResolvedValueOnce(receipt({assessmentStatus:a.assessmentStatus,solution:a.solution,warnings:a.warnings}))
      .mockResolvedValueOnce(receipt({scores:a.scores,classification:a.classification,learning:a.learning}))
      .mockResolvedValueOnce(receipt({sourceAnswer:{...a.sourceAnswer,sourceKey:value.sources[0].sourceKey,page:1}}));
    await expect(runPrepackageAssessment(value,request,options)).rejects.toThrow("허용한 답안 페이지 밖");
    expect(Object.keys(cache)).toHaveLength(2);
    const retry = vi.fn().mockResolvedValue(receipt({sourceAnswer:{...a.sourceAnswer,sourceKey:value.sources[0].sourceKey,page:2}}));
    const result = await runPrepackageAssessment(value,retry,{...options,cache});
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry.mock.calls[0][3]).toBe("answer_compared");
    expect(result.analysis.entries[0].questions[0].studyAssessment?.sourceAnswer.page).toBe(2);
  });
  it.each(["unreadable", "not_provided"])("rejects a %s answer with a value before packaging", async status => {
    const value = fixture();
    const question = value.entries[0].questions[0];
    const assessment = question.studyAssessment!;
    delete question.studyAssessment;
    value.schemaVersion = "wrong-answer-notebook-vision-v1";
    const ref = { sourceKey: question.source.sourceKey, page: question.source.page };
    const request = vi.fn()
      .mockResolvedValueOnce(receipt({ assessmentStatus: assessment.assessmentStatus, solution: assessment.solution, warnings: assessment.warnings }))
      .mockResolvedValueOnce(receipt({ scores: assessment.scores, classification: assessment.classification, learning: assessment.learning }))
      .mockResolvedValueOnce(receipt({ sourceAnswer: { status, value: assessment.solution.proposedAnswer, explanation: null, ...ref } }));
    const progress = vi.fn();
    await expect(runPrepackageAssessment(value, request, { answerRefs: [ref], independent: false, signal: new AbortController().signal, progress })).rejects.toThrow("source answer must be null");
    expect(progress).not.toHaveBeenCalledWith("prepackage_validated");
  });
  it("rejects unsupported printed metadata at the answer stage instead of silently dropping it", async () => {
    const value = fixture(), a = value.entries[0].questions[0].studyAssessment!;
    delete value.entries[0].questions[0].studyAssessment;
    value.schemaVersion = "wrong-answer-notebook-vision-v1";
    const request = vi.fn().mockResolvedValueOnce(receipt({ assessmentStatus: a.assessmentStatus, solution: a.solution, warnings: [] }))
      .mockResolvedValueOnce(receipt({ scores: a.scores, classification: a.classification, learning: a.learning }))
      .mockResolvedValueOnce(receipt({ sourceAnswer: { status: "unreadable", value: null, explanation: null, intent: "근거 없는 의도" } }));
    const progress = vi.fn();
    await expect(runPrepackageAssessment(value, request, { answerRefs: [{ sourceKey: "upload-1", page: 1 }], independent: true, signal: new AbortController().signal, progress })).rejects.toThrow("printed metadata");
    expect(progress).not.toHaveBeenCalledWith("prepackage_validated");
  });
  it.each(["answer field", "exposure warning"])("seals solution and scores and respects %s", async exposure => {
    const value = fixture(), a = value.entries[0].questions[0].studyAssessment!;
    delete value.entries[0].questions[0].studyAssessment; value.schemaVersion = "wrong-answer-notebook-vision-v1";
    const request = vi.fn().mockResolvedValueOnce(receipt({ assessmentStatus: a.assessmentStatus, solution: a.solution, warnings: [] })).mockResolvedValueOnce(receipt({ scores: a.scores, classification: a.classification, learning: a.learning })).mockResolvedValueOnce(receipt({ sourceAnswer: a.sourceAnswer }));
    if (exposure === "answer field") value.entries[0].questions[0].extractedAnswer = "노출된 답";
    else value.audit.warnings.push(ANSWER_EXPOSURE_WARNING);
    const progress = vi.fn();
    const result = await runPrepackageAssessment(value, request, { answerRefs: [{ sourceKey: "upload-1", page: 1 }], independent: true, signal: new AbortController().signal, progress });
    expect(request).toHaveBeenCalledTimes(3);
    expect(result.evidence.independent).toBe(false);
    expect(JSON.parse(request.mock.calls[0][1])).not.toHaveProperty("sourceAnswer");
    expect(request.mock.calls[0][0]).toContain("Stage B");
    expect(request.mock.calls[0][0]).not.toContain("난이도: 추론30");
    expect(request.mock.calls[1][0]).toContain("Stage C");
    expect(request.mock.calls[1][0]).not.toContain("sourceAnswer 한 필드");
    expect(request.mock.calls[2][0]).toContain("이제 첨부 답안지");
    expect(JSON.parse(request.mock.calls[2][1])).not.toHaveProperty("solution");
    expect(request.mock.calls[2][0]).not.toContain("난이도: 추론30");
    expect(result.analysis.entries[0].questions[0].studyAssessment?.sourceAnswer.status).toBe("conflict");
    expect(progress).toHaveBeenLastCalledWith("prepackage_validated");
  });
  it("does not reach generation-ready after a failed stage and reuses completed requests on retry", async () => {
    const value = fixture(), a = value.entries[0].questions[0].studyAssessment!;
    delete value.entries[0].questions[0].studyAssessment; value.schemaVersion = "wrong-answer-notebook-vision-v1";
    let cache: AssessmentStageCache = {};
    const request = vi.fn().mockResolvedValueOnce(receipt({ assessmentStatus: a.assessmentStatus, solution: a.solution, warnings: [] })).mockRejectedValueOnce(new Error("provider unavailable"));
    const progress = vi.fn();
    const options = { answerRefs: [], independent: true, signal: new AbortController().signal, progress, checkpoint: async (_a: unknown, _e: unknown, next: AssessmentStageCache) => { cache = { ...next }; } };
    await expect(runPrepackageAssessment(value, request, options)).rejects.toThrow("provider unavailable");
    expect(progress).not.toHaveBeenCalledWith("prepackage_validated");
    const retry = vi.fn().mockResolvedValue(receipt({ scores: a.scores, classification: a.classification, learning: a.learning }));
    const done = await runPrepackageAssessment(value, retry, { ...options, cache });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(done.analysis.entries[0].questions[0].studyAssessment?.sourceAnswer.status).toBe("not_provided");
  });
  it("rejects a non-GPT transport result and ignores completion after cancellation", async () => {
    const value = fixture();
    const controller = new AbortController();
    await expect(runPrepackageAssessment(value, async () => ({ ...receipt({}), provider: "gemini" } as unknown as VisionProviderReceipt), { answerRefs: [], independent: false, signal: controller.signal, progress: vi.fn() })).rejects.toThrow("GPT 실행 출처");
    await expect(runPrepackageAssessment(value, async () => { controller.abort(); return receipt({}); }, { answerRefs: [], independent: false, signal: controller.signal, progress: vi.fn() })).rejects.toThrow();
  });
});
