declare module "pdfjs-dist/legacy/build/pdf.mjs" {
  interface PDFPageViewport {
    convertToViewportPoint(x: number, y: number): number[];
    width: number;
    height: number;
  }

  interface PDFPageProxy {
    getTextContent(): Promise<{ items: unknown[] }>;
    cleanup(): boolean;
    getViewport(options: { scale: number }): PDFPageViewport;
    render(options: {
      canvas: HTMLCanvasElement;
      canvasContext: CanvasRenderingContext2D;
      viewport: PDFPageViewport;
    }): { promise: Promise<void>; cancel(): void };
  }

  interface PDFDocumentProxy {
    numPages: number;
    getPage(pageNumber: number): Promise<PDFPageProxy>;
    destroy(): Promise<void>;
  }

  interface PDFLoadingTask {
    promise: Promise<PDFDocumentProxy>;
    destroy(): Promise<void>;
  }

  export const GlobalWorkerOptions: { workerSrc: string };
  export function getDocument(options: { data: Uint8Array; isEvalSupported?: boolean }): PDFLoadingTask;
}
