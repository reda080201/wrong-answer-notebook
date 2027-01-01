import { describe, expect, it, vi } from "vitest";
import cases from "../../../../tools/diagram_pipeline/tests/fixtures/vision-v2-cases.json";
import { parseVisionAnalysis } from "./visionSchema";
import { mergeVisionObservations, observeVisionInBatches, parseVisionObservation } from "./observationBatches";

function observation(key: string, number: string) {
  const value = parseVisionAnalysis(cases.find(item => item.valid)!.text);
  value.schemaVersion = "wrong-answer-notebook-vision-v1";
  value.figures = [];
  const q = value.entries[0].questions[0];
  delete q.studyAssessment;
  q.questionKey = key; q.questionNumber = number; q.figureKeys = [];
  q.contentSegments = [{ id: key, type: "text", text: `${number}번 관측` }]; q.choices = [];
  return value;
}
describe("bounded page observation", () => {
  it("reports pages and printed numbers the model omitted, and honours continuations", () => {
    const part = observation("q1", "1");
    part.sources[0].pageCount = 4;
    const refs = [1, 2, 3].map(page => ({ page, sourceKey: part.sources[0].sourceKey }));
    part.entries[0].questions[0].sourceRefs = [refs[1]];
    part.audit = { expectedQuestionNumbers: ["1", "2"], detectedQuestionNumbers: ["1", "2"], uncertainQuestionNumbers: [], missingQuestionNumbers: [], warnings: [] };
    const observed = parseVisionObservation(JSON.stringify(part), refs);
    const result = mergeVisionObservations([observed], part.sources);
    expect(result.audit.warnings).toEqual([expect.stringContaining("3쪽")]);
    expect(result.audit.missingQuestionNumbers).toEqual(["2"]);
    expect(result.audit.detectedQuestionNumbers).toEqual(["1"]);
  });
  it("keeps a missing-number notice when another exam has the same number", () => {
    const first = observation("q1", "1"), second = observation("q2", "2");
    first.audit.missingQuestionNumbers = ["2"];
    second.entries[0].entryKey = "different";
    expect(mergeVisionObservations([first, second], first.sources).audit.warnings.join()).toContain("2번");
  });
  it("rejects a source reference to a page that was not sent", async () => {
    const value = observation("q1", "1");
    value.sources[0].pageCount = 2;
    const checkpoint = vi.fn();
    await expect(observeVisionInBatches({
      sources: value.sources,
      refs: [{ sourceKey: value.sources[0].sourceKey, page: 2 }],
      signal: new AbortController().signal,
      request: async () => JSON.stringify(value),
      checkpoint,
    })).rejects.toThrow("첨부하지 않은 페이지");
    expect(checkpoint).not.toHaveBeenCalled();
  });

  it("preserves distinct question identities and rejects conflicting observations", () => {
    const first = observation("q1", "1"), second = observation("q2", "2");
    expect(mergeVisionObservations([first, second], first.sources).entries[0].questions.map(q => q.questionKey)).toEqual(["q1", "q2"]);
    const conflict = structuredClone(first); conflict.entries[0].questions[0].questionText = "다른 본문";
    expect(() => mergeVisionObservations([first, conflict], first.sources)).toThrow("서로 다릅니다");
  });
  it("requests at most three physical pages and resumes completed observation batches", async () => {
    const first = observation("q1", "1"), second = observation("q2", "2");
    first.sources[0].pageCount = 5; second.sources[0].pageCount = 5;
    second.entries[0].questions[0].source.page = 4;
    first.audit.expectedQuestionNumbers = ["1", "2"];
    const refs = Array.from({ length: 5 }, (_, index) => ({ sourceKey: first.sources[0].sourceKey, page: index + 1 }));
    const request = vi.fn().mockResolvedValue(JSON.stringify(second));
    const checkpoint = vi.fn().mockResolvedValue(undefined);
    const value = await observeVisionInBatches({ sources: first.sources, refs, previous: [first], signal: new AbortController().signal, request, checkpoint });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toEqual(refs.slice(3));
    expect(value.entries[0].questions).toHaveLength(2);
    expect(value.audit.expectedQuestionNumbers).toEqual(["1", "2"]);
    expect(checkpoint).toHaveBeenLastCalledWith(expect.any(Array), expect.any(Object), true);
  });
});

it("transcribes a 13-page paper in five separate batches without a solution request", async () => {
  const refs = Array.from({ length: 13 }, (_, i) => ({sourceKey: "upload-1",page: i + 1}));
  const request = vi.fn(async (pages: typeof refs) => {
    const value = observation("q1", "1");
    value.sources = [{sourceKey:"upload-1",pageCount:13}];
    const entry = value.entries[0];
    entry.questions = pages.map(ref => ({...entry.questions[0],source:ref,questionKey:"q"+ref.page,questionNumber:String(ref.page)}));
    value.audit = { detectedQuestionNumbers: pages.map(r => String(r.page)),missingQuestionNumbers:[],uncertainQuestionNumbers:[],warnings:[] };
    return JSON.stringify(value);
  });
  const result = await observeVisionInBatches({sources:[{sourceKey:"upload-1",pageCount:13}],refs,request,signal:new AbortController().signal,checkpoint:vi.fn()});
  expect(request.mock.calls.map(c=>c[0].length)).toEqual([3,3,3,3,1]);
  expect(result.entries[0].questions).toHaveLength(13);
  expect(result.audit.warnings).toEqual([]);
});
