import { describe, it, expect, vi } from "vitest";
import { parseVisionAnalysis } from "./visionSchema";
import { checkPdfEvidence, collectPdfRuns, pdfPageKey } from "./pdfEvidence";
import { imageBudgets, withRequestImages } from "./requestImages";
import example from "../../../../tools/diagram_pipeline/examples/vision-v1.json";

const source = { sourceKey: "upload-1", page: 1 };

describe("local PDF evidence", () => {
  it("uses the displayed viewport and ignores structural and off-page items", () => {
    const runs = collectPdfRuns([
      { str: "1. 입구", transform: [0,0,0,1,30,180] }, { type: "marked" },
      { str: "private", transform: [0,0,0,1,-5,5] },
    ], { width: 100, height: 200, convertToViewportPoint: (x, y) => [x, 200-y] });
    expect(runs).toEqual([{ text: "1. 입구", x: .3, y: .1 }]);
  });
  it("flags conflicting symbols and missing candidates locally, without copying hidden content", () => {
    const doc = parseVisionAnalysis(JSON.stringify(example));
    const q = doc.entries[0].questions[0];
    q.questionText = "$2x+3=7$"; q.choices = [];
    const layers = new Map([[pdfPageKey(source), [
      { text: "1. 2x−3=7", x:.2, y:.15 },
      { text: "2. 다른 문제", x:.2, y:.8 },
      { text: "private hidden answer", x:.2, y:.1 },
    ]]]);
    checkPdfEvidence(doc, [source], layers);
    checkPdfEvidence(doc, [source], layers);
    expect(q.questionText).toBe("$2x+3=7$");
    expect(q.uncertainties).toEqual([expect.objectContaining({field:"questionText",severity:"warning"})]);
    expect(doc.audit.warnings.join()).toContain("(2)");
    expect(JSON.stringify(doc)).not.toContain("private hidden answer");
    expect(doc.audit.missingQuestionNumbers).toEqual([]);
  });
  it("keeps equivalent math and unrequested answer pages out of review", () => {
    const doc = parseVisionAnalysis(JSON.stringify(example));
    const q = doc.entries[0].questions[0];
    q.questionText = "$x \\leq 3$";
    checkPdfEvidence(doc, [source], new Map([
      [pdfPageKey(source), [{ text: "x ≤ 3", x:.3,y:.2 }]],
      [pdfPageKey({...source,page:2}), [{ text: "x > 4", x:.3,y:.2 }]],
    ]));
    expect(q.uncertainties).toEqual([]);
  });
});

describe("native AI image budgets", () => {
  const mib = 1024 * 1024;
  it("retains small images and caps single and total request sizes", () => {
    expect(imageBudgets([12*mib, 2*mib, 2*mib])).toEqual([10*mib, 2*mib, 2*mib]);
    expect(imageBudgets([5*mib, 5*mib, 5*mib]).reduce((a,b) => a+b)).toBe(14*mib);
    expect(() => imageBudgets(Array(21).fill(1))).toThrow("20쪽");
  });
  it("does not recompress or restage eligible images, stops if cancelled", async () => {
    const request = vi.fn().mockResolvedValue("ok");
    const session = { sessionId: "old", assets: [],sourceToStaged: { "a.png":"stage.png" } };
    const ctl = new AbortController();
    await withRequestImages([new File(["small"],"a.png")],session,ctl.signal,request);
    expect(request).toHaveBeenCalledWith(["stage.png"],"old");
    ctl.abort();
    await expect(withRequestImages([],session,ctl.signal,request)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
