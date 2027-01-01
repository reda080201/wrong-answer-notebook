import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StructuredQuestion } from "../../../types";
import ImportSourcePreview from "./ImportSourcePreview";
const question: StructuredQuestion = { questionNumber: "1", questionText: "문제", choices: [], conditions: [], equations: [], contentSegments: [], figureIds: [], source: { page: 2 } };
describe("original source panel", () => {
  afterEach(cleanup);
  it("puts the requested question region first and keeps full pages available on demand", async () => {
    const resolver = vi.fn(async (name: string) => `blob:${name}`);
    render(<ImportSourcePreview question={question} draft={{
      structuredQuestions: [question, { questionNumber: "2" }],
      sourcePageImages: ["page1.png", "page2.png"],
      questionSourceCrops: [
        { questionNumber: "2", image: "other.png", sourcePageImage: "page2.png" },
        { questionNumber: "01번", image: "region.png", sourcePageImage: "page2.png" },
      ],
    }} resolveImageUrl={resolver} />);
    expect(await screen.findByAltText("1번 원본 문항 영역")).toHaveAttribute("src", "blob:region.png");
    expect(resolver).toHaveBeenCalledTimes(1);
    const details = screen.getByText("연결된 전체 페이지·그림 보기 (1개)").closest("details")!;
    details.open = true; fireEvent(details, new Event("toggle"));
    expect(await screen.findByAltText("연결된 원본")).toHaveAttribute("src", "blob:page2.png");
    expect(resolver).not.toHaveBeenCalledWith("other.png");
  });
  it("labels a legacy full-page reference accurately, without loading the same image twice", async () => {
    const resolver = vi.fn(async (name: string) => `blob:${name}`);
    render(<ImportSourcePreview question={question} draft={{
      structuredQuestions: [question], sourcePageImages: ["page1.png", "page2.png"],
      questionSourceCrops: [{ questionNumber: "1", image: "page2.png", sourcePageImage: "page2.png" }],
    }} resolveImageUrl={resolver} />);
    expect(await screen.findByAltText("1번 원본 페이지 전체")).toHaveAttribute("src", "blob:page2.png");
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/연결된 전체 페이지/)).not.toBeInTheDocument();
  });
  it("loads only the linked page until the user opens other originals", async () => {
    const resolver = vi.fn(async (name: string) => `blob:${name}`);
    const view = render(<ImportSourcePreview question={question} draft={{ structuredQuestions: [question], sourcePageImages: ["page1.png", "page2.png"] }} resolveImageUrl={resolver} />);
    expect(await screen.findByAltText("연결된 원본")).toHaveAttribute("src", "blob:page2.png");
    expect(resolver).toHaveBeenCalledTimes(1);
    const details = screen.getByText("다른 원본 페이지 보기 (1개)").closest("details")!;
    details.open = true; fireEvent(details, new Event("toggle"));
    expect(await screen.findByAltText("자료 원본 페이지")).toHaveAttribute("src", "blob:page1.png");
    details.open = false; fireEvent(details, new Event("toggle"));
    await waitFor(() => expect(screen.queryByAltText("자료 원본 페이지")).not.toBeInTheDocument());
    view.unmount();
  });
});
