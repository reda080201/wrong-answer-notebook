import { afterEach, expect, it, vi } from "vitest";
import { rasterizeVisualImportFile, validatePdfViewport } from "./visualImportFiles";
const mocks = vi.hoisted(() => ({ getDocument: vi.fn(), GlobalWorkerOptions: { workerSrc: "" } }));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => mocks);
afterEach(() => vi.restoreAllMocks());

it.each([[0, 1], [NaN, 1], [Infinity, 1], [-1, 1], [16385, 1], [8001, 8000]])("rejects unsafe viewport %s x %s", (w, h) => {
  expect(() => validatePdfViewport(w, h, 2)).toThrow("2페이지");
});
it("retains valid rounded dimensions and the pixel boundary", () => {
  expect(validatePdfViewport(7999.5, 8000, 1)).toEqual({ width: 8000, height: 8000 });
});
it.each(["success", "failure", "oversized", "cancel"])("releases canvas/page/document after %s", async (mode) => {
  const controller = new AbortController();
  const cleanup = vi.fn(); const destroy = vi.fn(async () => undefined);
  let canvas: HTMLCanvasElement | undefined;
  const render = vi.fn((options: { canvas: HTMLCanvasElement }) => {
    canvas = options.canvas;
    if (mode === "cancel") controller.abort();
    return { promise: mode === "failure" ? Promise.reject(new Error("render failed")) : Promise.resolve(), cancel: vi.fn() };
  });
  mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getViewport: () => ({ width: mode === "oversized" ? 20000 : 100, height: 100 }), render, cleanup }), destroy }), destroy });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(new Blob(["fixture"], { type: "image/png" })));
  const input = { name: "fixture.pdf", type: "application/pdf", arrayBuffer: async () => new ArrayBuffer(0) } as File;
  const result = rasterizeVisualImportFile(input, { signal: controller.signal });
  if (mode === "success") expect(await result).toHaveLength(1);
  else await expect(result).rejects.toThrow();
  expect(cleanup).toHaveBeenCalledOnce(); expect(destroy).toHaveBeenCalledOnce();
  if (mode === "oversized") expect(render).not.toHaveBeenCalled();
  else { expect(canvas?.width).toBe(0); expect(canvas?.height).toBe(0); }
});

it("renders 13 pages in paged import mode and retains raster evidence even when text extraction fails", async () => {
  const cleanup = vi.fn();
  const onPdfText = vi.fn();
  const getPage = async (number: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({
      width: 200 * scale, height: 300 * scale, convertToViewportPoint: () => [50, 90],
    }),
    getTextContent: async () => {
      if (number === 7) throw new Error("invalid character map");
      return { items: [{ str: number + ". 수학", transform: [1,0,0,1,20,30] }] };
    },
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }), cleanup,
  });
  mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 13, getPage }), destroy: async () => undefined });
  vi.spyOn(HTMLCanvasElement.prototype,"getContext").mockReturnValue({} as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,"toBlob").mockImplementation(callback => callback(new Blob(["fixture"], {type:"image/png"})));
  const file = {name:"test.pdf",type:"application/pdf",arrayBuffer:async () => new ArrayBuffer(0)} as File;
  await expect(rasterizeVisualImportFile(file, {pageBudget:12})).rejects.toThrow("12페이지");
  const pages = await rasterizeVisualImportFile(file, {pageBudget:300,onPdfText});
  expect(pages).toHaveLength(13);
  expect(onPdfText).toHaveBeenNthCalledWith(7,7,[]);
  expect(onPdfText).toHaveBeenNthCalledWith(13,13,[{text:"13. 수학",x:0.1,y:0.12}]);
  expect(cleanup).toHaveBeenCalledTimes(13);
});

it("destroys the worker when cancelled during page retrieval", async () => {
  const controller = new AbortController();
  let rejectPage: (error: Error) => void = () => undefined;
  const destroy = vi.fn(async () => rejectPage(new Error("worker terminated")));
  const getPage = () => new Promise((_, reject) => {
    rejectPage = reject;
    controller.abort();
  });
  mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage }), destroy });
  const input = { name: "fixture.pdf", type: "application/pdf", arrayBuffer: async () => new ArrayBuffer(0) } as File;
  await expect(rasterizeVisualImportFile(input, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  expect(destroy).toHaveBeenCalledOnce();
});
