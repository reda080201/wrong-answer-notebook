import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getImageUrl } from "../api";
import type { Annotation } from "../types";
import AnnotatableQuestion from "./AnnotatableQuestion";
import FocusedQuestionView from "./FocusedQuestionView";

vi.mock("../api", () => ({
  getImageUrl: vi.fn(),
}));

describe("AnnotatableQuestion", () => {
  it("clears the image loading marker when the resolved URL is empty", async () => {
    let resolveImage!: (url: string) => void;
    vi.mocked(getImageUrl).mockImplementationOnce(() => new Promise(resolve => { resolveImage = resolve; }));
    const { container } = render(
      <AnnotatableQuestion
        question="1. 이미지 자료를 확인하시오."
        questionImages={["missing.png"]}
        zoomableImages={false}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        sheetLayout="single"
      />,
    );

    await waitFor(() => expect(container.querySelector('.image-fill-loading[data-image-loading="true"]')).toBeInTheDocument());
    resolveImage("");
    await waitFor(() => expect(container.querySelector(".image-fill-error")).toHaveTextContent("이미지를 불러올 수 없습니다"));
    expect(container.querySelector('[data-image-loading="true"]')).not.toBeInTheDocument();
  });

  it("renders figures referenced by a shared passage in focused question view", async () => {
    vi.mocked(getImageUrl).mockResolvedValue("mock://passage.png");
    const { container } = render(
      <FocusedQuestionView
        passage={{ kind: "passage", start: 0, end: 39, text: "공통 자료 [FIGURE:passage-figure] 뒤 문장" }}
        questionBlock={{
          kind: "question",
          start: 40,
          end: 52,
          numberLabel: "1",
          displayNumber: 1,
          body: "자료를 설명하시오.",
          bodyStart: 43,
          bodyEnd: 52,
          bodySegments: [{ kind: "body", start: 43, end: 52, text: "자료를 설명하시오." }],
          choices: [],
        }}
        questionImages={[]}
        figures={[{ id: "passage-figure", questionNumber: "1", title: "공통 그림", caption: "자료", image: "passage.png", source: "original" }]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        showImages
      />,
    );

    await waitFor(() => expect(container.querySelector(".focused-passage img")).toHaveAttribute("src", "mock://passage.png"));
    expect(container.querySelector(".focused-passage img")).toHaveAttribute("alt", "공통 그림");
    expect(container.textContent).not.toContain("[FIGURE:");
    expect(container.textContent).not.toContain("그림 연결 확인 필요");
  });

  it("renders structured question numbers and choices", () => {
    render(
      <AnnotatableQuestion
        question={"1. 다음 설명으로 알맞은 것은?\n① 첫째\n② 둘째"}
        questionImages={[]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        sheetLayout="single"
      />,
    );

    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("다음 설명으로 알맞은 것은?")).toBeInTheDocument();
    expect(screen.getByText("①")).toBeInTheDocument();
    expect(screen.getByText("첫째")).toBeInTheDocument();
  });

  it("keeps wiki links clickable inside structured text", () => {
    const onWikiLinkClick = vi.fn();

    render(
      <AnnotatableQuestion
        question={"1. [[Algebra|대수]] 개념을 고르시오"}
        questionImages={[]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={onWikiLinkClick}
        existingTargets={new Set(["algebra"])}
        sheetLayout="single"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "대수" }));

    expect(onWikiLinkClick).toHaveBeenCalledWith("Algebra");
  });

  it("renders existing text annotations on structured segments", () => {
    const question = "1. 핵심 개념을 고르시오";
    const start = question.indexOf("핵심");
    const annotations: Annotation[] = [
      {
        id: "ann-1",
        target: "question",
        kind: "text",
        start,
        end: start + "핵심".length,
        tool: "highlight",
      },
    ];

    const { container } = render(
      <AnnotatableQuestion
        question={question}
        questionImages={[]}
        annotations={annotations}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        sheetLayout="single"
      />,
    );

    expect(container.querySelector("mark.ann-highlight")).toHaveTextContent("핵심");
  });

  it("shows sequential display numbers with source number as secondary text", () => {
    render(
      <AnnotatableQuestion
        question={"31. 원문 번호가 큰 문제\n① 첫째"}
        questionImages={[]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        sheetLayout="single"
      />,
    );

    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("원문 31")).toBeInTheDocument();
  });

  it("renders markdown tables inside question text", () => {
    render(
      <AnnotatableQuestion
        question={"1. 표를 해석하시오\n| 구분 | 값 |\n| --- | --- |\n| A | 10 |"}
        questionImages={[]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        sheetLayout="single"
      />,
    );

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "구분" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "10" })).toBeInTheDocument();
  });

  it("renders legacy figure tokens in place and warns when their IDs cannot be resolved", () => {
    const { container } = render(
      <AnnotatableQuestion
        question={"1. 앞 문장 [FIGURE:missing-figure] 뒤 문장\n(가) 조건 [FIGURE:missing-figure] 이어짐\n① 보기 [FIGURE:missing-figure]"}
        questionImages={[]}
        figures={[]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        sheetLayout="single"
      />,
    );

    expect(container.textContent).not.toContain("[FIGURE:");
    expect(screen.getAllByText("[그림 연결 확인 필요: missing-figure]")).toHaveLength(3);
    expect(screen.getByText("문항의 그림 표식 위치 또는 연결을 확인해 주세요.")).toBeInTheDocument();
    expect(container.textContent?.match(/\(가\)/g)).toHaveLength(1);
  });

  it("wraps condition and view lines without losing structured text", () => {
    const { container } = render(
      <AnnotatableQuestion
        question={"1. 조건: $x > 0$\n<보기>\nㄱ. 자료 A는 양수이다\nㄴ. 자료 B는 음수이다\n① ㄱ\n② ㄱ, ㄴ"}
        questionImages={[]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        sheetLayout="single"
      />,
    );

    expect(container.querySelector(".question-body-segment--condition")).toHaveTextContent("조건:");
    expect(container.querySelector(".question-body-segment--condition .math-fragment")).toBeInTheDocument();
    expect(container.querySelector(".question-body-segment--view")).toHaveTextContent("ㄱ. 자료 A는 양수이다");
    expect(container.querySelector(".question-body-segment--view")).toHaveTextContent("ㄴ. 자료 B는 음수이다");
    expect(screen.getByText("①")).toBeInTheDocument();
    expect(screen.getByText("②")).toBeInTheDocument();
    expect(container.querySelectorAll(".question-choice")).toHaveLength(2);
  });

  it("renders generated canonical text, figures, and following text in source order", async () => {
    vi.mocked(getImageUrl).mockResolvedValue("mock://canonical.png");
    const { container } = render(
      <AnnotatableQuestion
        question="앞 문장 뒤 문장"
        canonicalSegments={[
          { id: "before", type: "text", text: "앞 문장" },
          { id: "figure-slot", type: "figure", figureId: "graph" },
          { id: "after", type: "text", text: "뒤 문장" },
        ]}
        questionImages={[]}
        figures={[{ id: "graph", questionNumber: "2", title: "그래프", caption: "", image: "graph.png", source: "original" }]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        sheetLayout="single"
      />,
    );

    await waitFor(() => expect(container.querySelector(".question-source-figure img")).toHaveAttribute("src", "mock://canonical.png"));
    const content = container.querySelector(".question-content-view")!;
    const children = [...content.children];
    expect(children[0]).toHaveTextContent("앞 문장");
    expect(children[1]).toHaveClass("question-source-figure");
    expect(children[2]).toHaveTextContent("뒤 문장");
    expect(container.querySelector(".image-gallery--fill")).toBeNull();
  });

  it("stores canonical segment-local anchors for a new text annotation", () => {
    const onAnnotationsChange = vi.fn();
    const { container } = render(
      <AnnotatableQuestion
        question="문항 원문"
        canonicalSegments={[{ id: "canonical-body", type: "text", text: "중요한 문장" }]}
        questionImages={[]}
        annotations={[]}
        memoMode
        activeTool="highlight"
        onAnnotationsChange={onAnnotationsChange}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );
    const text = container.querySelector("[data-canonical-raw-start]")!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, "중요".length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.mouseUp(container.querySelector(".annotatable-text")!);

    expect(onAnnotationsChange).toHaveBeenCalledWith([
      expect.objectContaining({ kind: "text", canonicalAnchors: [{ segmentId: "canonical-body", start: 0, end: 2 }] }),
    ]);
  });

  it("renders extracted choices once and keeps inline math available in canonical content", async () => {
    const { container } = render(
      <AnnotatableQuestion
        question={"식은 \\(x^2\\)이다.\n① 첫 번째 선택지\n② 두 번째 선택지"}
        canonicalSegments={[{ id: "body", type: "text", text: "식은 \\(x^2\\)이다." }]}
        questionImages={[]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );
    expect(container.querySelector(".structured-question-choices")?.textContent).toContain("첫 번째 선택지");
    expect(container.querySelector(".structured-question-choices")?.textContent).toContain("두 번째 선택지");
    expect(container.querySelectorAll(".structured-question-choices li")).toHaveLength(2);
    expect(container.querySelector(".math-fragment")).toBeInTheDocument();
  });

  it("maps annotation ranges across an inline figure and math token to the canonical raw offsets", async () => {
    vi.mocked(getImageUrl).mockResolvedValue("mock://graph.png");
    const source = "앞 [FIGURE:graph] 수식 \\(x^2\\) 뒤";
    const onAnnotationsChange = vi.fn();
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(
      <AnnotatableQuestion
        question={source}
        canonicalSegments={[{ id: "body-with-assets", type: "text", text: source }]}
        questionImages={[]}
        figures={[{ id: "graph", questionNumber: "1", title: "그래프", caption: "", image: "graph.png", source: "original" }]}
        annotations={[]}
        memoMode
        activeTool="highlight"
        onAnnotationsChange={onAnnotationsChange}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    ); });
    const { container } = view;
    const tokens = [...container.querySelectorAll<HTMLElement>("[data-canonical-raw-start]")];
    const firstText = tokens.find((token) => token.dataset.canonicalRawAtomic !== "true")!;
    const lastText = [...tokens].reverse().find((token) => token.dataset.canonicalRawAtomic !== "true")!;
    const range = document.createRange();
    range.setStart(firstText.firstChild!, 0);
    range.setEnd(lastText.firstChild!, " 뒤".length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.mouseUp(container.querySelector(".annotatable-text")!);

    expect(onAnnotationsChange).toHaveBeenCalledWith([
      expect.objectContaining({ kind: "text", canonicalAnchors: [{ segmentId: "body-with-assets", start: 0, end: source.length }] }),
    ]);
    expect(container.querySelector(".question-inline-figure-slot")).toBeInTheDocument();
    expect(container.querySelector(".math-fragment")).toBeInTheDocument();
  });

  it("warns when an attached figure has no canonical position instead of moving it to the end", () => {
    const { container } = render(
      <AnnotatableQuestion
        question="본문"
        canonicalSegments={[{ id: "body-only", type: "text", text: "본문" }]}
        questionImages={[]}
        figures={[{ id: "unplaced", questionNumber: "1", title: "그림", caption: "", image: "graph.png", source: "original" }]}
        annotations={[]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );
    expect(container.querySelector(".question-figure-missing")).toHaveTextContent("그림 위치 연결 확인 필요: unplaced");
    expect(container.querySelector(".question-source-figure")).toBeNull();
  });

  it("maps an existing legacy annotation only when its text matches one canonical segment", () => {
    const question = "앞의 중요 문장 뒤";
    const start = question.indexOf("중요");
    const { container } = render(
      <AnnotatableQuestion
        question={question}
        canonicalSegments={[{ id: "legacy-match", type: "text", text: "중요 문장" }]}
        questionImages={[]}
        annotations={[{ id: "legacy-ann", target: "question", kind: "text", start, end: start + "중요 문장".length, tool: "highlight" }]}
        memoMode={false}
        activeTool="highlight"
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    expect(container.querySelector("mark[data-ann-id='legacy-ann']")).toHaveTextContent("중요 문장");
    expect(screen.queryByRole("button", { name: /기존 필기/ })).not.toBeInTheDocument();
  });
  it.each([false, true])("offers a named button to erase text annotations (canonical: %s)", (canonical) => {
    const question = "중요 문장 뒤의 문장";
    const onAnnotationsChange = vi.fn();
    const { container } = render(
      <AnnotatableQuestion
        question={question}
        canonicalSegments={canonical ? [{ id: "s1", type: "text", text: question }] : undefined}
        questionImages={[]}
        annotations={[{ id: "a1", target: "question", kind: "text", start: 0, end: 5, tool: "highlight" }]}
        memoMode
        activeTool="erase"
        onAnnotationsChange={onAnnotationsChange}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    const erase = screen.getByRole("button", { name: "텍스트 필기 지우기" });
    expect(erase).toHaveAccessibleDescription("중요 문장");
    erase.focus();
    expect(erase).toHaveFocus();
    fireEvent.click(erase, { detail: 0 });
    expect(onAnnotationsChange).toHaveBeenCalledWith([]);
    expect(container.querySelector(".annotatable-text")).toHaveFocus();
  });

});
