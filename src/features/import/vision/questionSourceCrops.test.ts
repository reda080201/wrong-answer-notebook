import { afterEach, describe, expect, it, vi } from "vitest";
import example from "../../../../tools/diagram_pipeline/examples/vision-v1.json";
import { orientedJpegBase64 } from "../../../test/fixtures/orientedJpeg";
import { parseAllInOneImport } from "../../../utils/importStudyText";
import { parseVisionAnalysis } from "./visionSchema";
import { prepareOriginalVisionImport } from "./visionJob";

const rect = { x: 0.125, y: 0.125, width: 0.5, height: 0.25 };
const whole = { x: 0, y: 0, width: 1, height: 1 };

function sample() {
  const analysis = parseVisionAnalysis(JSON.stringify(example));
  const question = analysis.entries[0].questions[0];
  question.figureKeys = [];
  question.contentSegments = question.contentSegments.slice(0, 1);
  question.source.questionRect = rect;
  analysis.figures = [];
  // EXIF 6 rotates 120 x 60 encoded pixels into a 60 x 120 displayed page.
  const jpeg = Uint8Array.from(atob(orientedJpegBase64[5]), char => char.charCodeAt(0));
  const source = new File([jpeg], "page.jpg", { type: "image/jpeg" });
  return { analysis, question, source };
}

function canvasMocks() {
  const bitmap = { width: 60, height: 120, close: vi.fn() };
  const decode = vi.fn().mockResolvedValue(bitmap);
  vi.stubGlobal("createImageBitmap", decode);
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(done => done(new Blob(["mock-png"], { type: "image/png" })));
  return { bitmap, decode, drawImage, encode };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("visual import question source regions", () => {
  it("decodes once per displayed page and keeps distinct regions, stable order and local page links", async () => {
    const { analysis, question, source } = sample();
    const { decode, bitmap, drawImage } = canvasMocks();
    analysis.sources[0].pageCount = 3;
    question.source.page = 2;
    const right = { ...rect, x: 0.5 };
    question.sourceRefs = [
      structuredClone(question.source),
      { sourceKey: "upload-1", page: 2 },
      { ...question.source, questionRect: right },
      { sourceKey: "upload-1", page: 3 },
      { sourceKey: "upload-1", page: 3 },
    ];
    const pages = [new File([], "unused.png"), source, new File([], "next.png")];
    const prepared = await prepareOriginalVisionImport(analysis, pages);
    const entry = parseAllInOneImport(JSON.stringify(prepared.document)).entries[0];
    expect(entry.sourcePageImages).toEqual(["page.jpg", "next.png"]);
    expect(entry.questionSourceCrops).toMatchObject([
      { page: 1, order: 0, image: "v8_question_0_1_0-original.png", sourcePageImage: "page.jpg", cropRect: rect },
      { page: 1, order: 1, image: "v8_question_0_1_1-original.png", sourcePageImage: "page.jpg", cropRect: right },
      { page: 2, order: 2, image: "next.png", sourcePageImage: "next.png", cropRect: whole },
    ]);
    expect(prepared.files.slice(3).map(file => file.name)).toEqual(entry.questionSourceCrops!.slice(0, 2).map(crop => crop.image));
    expect(prepared.files[1]).toBe(source);
    expect(decode).toHaveBeenCalledExactlyOnceWith(source, { imageOrientation: "from-image" });
    expect(drawImage).toHaveBeenNthCalledWith(1, bitmap, 7, 15, 31, 30, 0, 0, 31, 30);
    expect(drawImage).toHaveBeenNthCalledWith(2, bitmap, 30, 15, 30, 30, 0, 0, 30, 30);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("reuses the full original without generating a crop when no bounds were observed", async () => {
    const { analysis, question, source } = sample();
    delete question.source.questionRect;
    const { decode } = canvasMocks();
    const prepared = await prepareOriginalVisionImport(analysis, [source]);
    expect(prepared.files).toEqual([source]);
    expect(prepared.document).toMatchObject({ entries: [{ questionSourceCrops: [{ image: source.name, cropRect: whole }] }] });
    expect(decode).not.toHaveBeenCalled();
  });

  it("does not silently clamp an invalid region", async () => {
    const { analysis, question, source } = sample();
    question.source.questionRect = { ...rect, x: 0.6 };
    const { decode } = canvasMocks();
    await expect(prepareOriginalVisionImport(analysis, [source])).rejects.toThrow("문항 영역");
    expect(decode).not.toHaveBeenCalled();
  });

  it("closes the decoded page if PNG encoding fails", async () => {
    const { analysis, source } = sample();
    const { bitmap, encode } = canvasMocks();
    encode.mockImplementationOnce(done => done(null));
    await expect(prepareOriginalVisionImport(analysis, [source])).rejects.toThrow("PNG 생성");
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("does not deliver a partial result on cancellation during encoding", async () => {
    const { analysis, source } = sample();
    const controller = new AbortController();
    const { bitmap, encode } = canvasMocks();
    encode.mockImplementationOnce(done => {
      controller.abort();
      done(new Blob(["mock-png"], { type: "image/png" }));
    });
    await expect(prepareOriginalVisionImport(analysis, [source], undefined, controller.signal)).rejects.toHaveProperty("name", "AbortError");
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
