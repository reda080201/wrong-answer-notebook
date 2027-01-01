import { describe, expect, it, vi } from "vitest";
import example from "../../../../tools/diagram_pipeline/examples/vision-v1.json";
import { stageImportAssetFiles } from "../../../api";
import { archiveOriginalFile } from "../../../services/originalDocuments";
import { parseAllInOneImport } from "../../../utils/importStudyText";
import { importExternalVision } from "./externalVision";
import assessmentPrompt from "../../../../docs/prompts/v10-assessment.txt?raw";
import visionPrompt from "../../../../docs/prompts/v10-vision.txt?raw";
import photosPrompt from "../../../../docs/prompts/v10-photos-import.txt?raw";
import { parseVisionAnalysis } from "./visionSchema";
import { correctVisionNumber, pendingVisionNumbers } from "./visionNumbers";
import { readVisionPages } from "./visionPages";

vi.mock("../../../api", () => ({
  stageImportAssetFiles: vi.fn(async (files: File[]) => ({
    sessionId: "review", assets: [], sourceToStaged: Object.fromEntries(files.map(file => [file.name, "staged-" + file.name])),
  })),
}));
vi.mock("../../../services/originalDocuments", async importOriginal => ({
  ...await importOriginal<typeof import("../../../services/originalDocuments")>(),
  archiveOriginalFile: vi.fn(async (file: File, key: string, names: string[]) => ({
    version: 1, originalAssetId: "a".repeat(64), sha256: "a".repeat(64), filename: file.name, sourceKey: key,
    mime: "image/png", byteLength: 7, pageCount: names.length,
    pages: names.map((sourcePageImage, i) => ({ sourcePageImage, physicalPage: i + 1 })),
  })),
}));

const file = new File(["example"], "sheet.png", { type: "image/png" });
Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode("example").buffer });
const signal = new AbortController().signal;

describe("external ChatGPT draft", () => {
  it("accepts the external v10 examples in their intended importers", () => {
    const exampleText = (prompt: string) => prompt.slice(prompt.search(/^\{/m)).trim();
    const vision = parseVisionAnalysis(exampleText(visionPrompt));
    expect(vision.entries[0].questions[0].figureKeys).toEqual(["g1"]);
    const solved = parseVisionAnalysis(exampleText(assessmentPrompt));
    expect(solved.entries[0].questions[0].studyAssessment?.sourceAnswer.status).toBe("not_provided");
    const draft = parseAllInOneImport(exampleText(photosPrompt), "import.json", "수학").entries[0];
    expect(draft.structuredQuestions?.[0].choices).toHaveLength(5);
    expect(draft.structuredQuestions?.[0].needsReview).toBe(true);
    expect(draft.answerKey ?? []).toHaveLength(0);
  });

  it("repairs missing or duplicate labels locally without changing the other question or linked figures", () => {
    const value = parseVisionAnalysis(JSON.stringify(example));
    const first = value.entries[0].questions[0];
    const second = { ...structuredClone(first), questionKey: "q2", questionNumber: null as string | null,
      figureKeys: [], contentSegments: first.contentSegments.slice(0, 1) };
    value.entries[0].questions.push(second);
    value.audit.missingQuestionNumbers = ["2", "3"];
    expect(pendingVisionNumbers(value)).toHaveLength(1);
    second.questionNumber = "01";
    expect(pendingVisionNumbers(value)).toHaveLength(2);
    expect(() => correctVisionNumber(value, 0, 1, "1번")).toThrow("같은 번호");
    const repaired = parseVisionAnalysis(correctVisionNumber(value, 0, 1, "2"));
    expect(pendingVisionNumbers(repaired)).toHaveLength(0);
    expect(repaired.entries[0].questions[0]).toEqual(first);
    expect(repaired.entries[0].questions[1].uncertainties.at(-1)?.severity).toBe("warning");
    expect(repaired.figures).toEqual(value.figures);
    expect(repaired.audit.missingQuestionNumbers).toEqual(["3"]);
    expect(second.questionNumber).toBe("01");
  });

  it("checks file and page count before storing anything", async () => {
    const source = { sourceKey: "paper", pageCount: 2 };
    await expect(readVisionPages([file], signal, vi.fn(), [])).rejects.toThrow("파일 수");
    await expect(readVisionPages([file], signal, vi.fn(), [source])).rejects.toThrow("페이지 수");
    expect(archiveOriginalFile).not.toHaveBeenCalled();
    expect(stageImportAssetFiles).not.toHaveBeenCalled();
  });

  it("accepts a custom source key and creates a reviewable session with no provider", async () => {
    const value = structuredClone(example);
    value.figures = [];
    const q = value.entries[0].questions[0];
    q.contentSegments = q.contentSegments.slice(0, 1);
    q.figureKeys = [];
    q.source = { sourceKey: "external", page: 1, questionRect: { x: 0, y: 0, width: 1, height: 1 } };
    value.sources = [{ sourceKey: q.source.sourceKey, pageCount: 1 }];
    value.audit.warnings = ["원본의 부호를 확인하세요"];
    const result = await importExternalVision(JSON.stringify(value), [file], signal, vi.fn());
    expect(result.sourcePageImages).toEqual(["staged-source-1-page-1.png"]);
    expect(result.visionJob?.sourceFiles[0].sourceKey).toBe("external");
    expect(result.visionJob?.assessmentEvidence).toBeUndefined();
    expect(stageImportAssetFiles).toHaveBeenCalledOnce();
    const entry = parseAllInOneImport(result.responseText, "visual-paper-import.json", "수학").entries[0];
    expect(entry.questionSourceCrops?.[0].image).toBe("source-1-page-1.png");
    expect(entry.memo).toContain("원본의 부호");
  });
});
