import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WrongAnswerEntry } from "../../../types";
import EntryDetail from "./EntryDetail";

vi.mock("../../../api", () => ({
  getImageUrl: vi.fn((filename: string) => Promise.resolve(`mock://${filename}`)),
  loadGptSolutionRoundtripDrafts: vi.fn(async () => []),
  saveGptSolutionRoundtripDrafts: vi.fn(async () => undefined),
}));

const { downloadMarkdown, printExamDocument } = vi.hoisted(() => ({
  downloadMarkdown: vi.fn(),
  printExamDocument: vi.fn(async () => undefined),
}));

vi.mock("../../../utils/exportEntry", () => ({
  downloadMarkdown,
}));

vi.mock("../../../features/export/services/printExamDocument", () => ({
  printExamDocument,
}));

import { DEFAULT_CHATGPT_MCP_PREFERENCES, DEFAULT_EXAM_PRINT_PREFERENCES } from "../../../utils/viewPreferences";

const sheetEntry: WrongAnswerEntry = {
  id: "sheet-1",
  subject: "국어",
  title: "중간고사",
  question: "1. 첫 문제\n① 답",
  questionImages: [],
  entryKind: "problem_sheet",
  difficult: false,
  difficulty: "none",
  myAnswer: "",
  correctAnswer: "",
  explanationParts: [],
  memo: "",
  annotations: [],
  tags: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  mastered: false,
};

function openSecondaryAction(name: string) {
  const trigger = screen.queryByRole("button", { name: "문제지 더보기" })
    ?? screen.getByRole("button", { name: "도구" });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

function openViewSettings() {
  const direct = screen.queryByRole("button", { name: "보기 설정" });
  if (direct) {
    fireEvent.click(direct);
    return;
  }
  openSecondaryAction("보기 설정");
  fireEvent.click(screen.getByRole("button", { name: "보기 설정" }));
}

describe("EntryDetail sheet layout", () => {
  it("restores the explicit text view after an exam unmount without changing the original default", () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    const entry = { ...sheetEntry, id: "exam-return-reading", sourcePageImages: ["page.png"] };
    const props = { entry, onStartExam: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(), onToggleMastered: vi.fn(), onToggleDifficult: vi.fn(), onAnnotationsChange: vi.fn(), onWikiLinkClick: vi.fn(), existingTargets: new Set<string>() };
    const first = render(<EntryDetail {...props} />);
    expect(screen.getByRole("button", { name: "원본 시험지" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "문항별" }));
    fireEvent.click(screen.getByRole("button", { name: "문제 풀기" }));
    expect(props.onStartExam).toHaveBeenCalledOnce();
    first.unmount();
    render(<StrictMode><EntryDetail {...props} /></StrictMode>);
    expect(screen.getByRole("button", { name: "문항별" })).toHaveAttribute("aria-pressed", "true");
  });
  it("keeps the sheet title once and moves the canonical table of contents into the toolbar", () => {
    const entry: WrongAnswerEntry = { ...sheetEntry, structuredQuestions: [1, 2].map(number => ({ questionNumber: String(number), questionText: `목차 본문 ${number}`, choices: [], conditions: [], equations: [], contentSegments: [{ id: `text-${number}`, type: "text", text: `목차 본문 ${number}` }], figureIds: [] })) };
    const { container } = render(<EntryDetail entry={entry} onEdit={vi.fn()} onDelete={vi.fn()} onToggleMastered={vi.fn()} onToggleDifficult={vi.fn()} onAnnotationsChange={vi.fn()} onWikiLinkClick={vi.fn()} existingTargets={new Set()} />);
    expect(screen.getAllByText(entry.title)).toHaveLength(1);
    expect(container.querySelector(".study-paper-cover")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "교재형 문제지" })).not.toBeInTheDocument();
    const toolbar = screen.getByLabelText("문제지 도구 모음");
    fireEvent.click(within(toolbar).getByRole("button", { name: "문항 목록" }));
    const target = container.querySelector("#sheet-question-canonical-2")!;
    const scroll = vi.spyOn(target, "scrollIntoView");
    fireEvent.click(within(screen.getByRole("navigation", { name: "문제 번호 목차" })).getByRole("button", { name: "2" }));
    expect(scroll).toHaveBeenCalledWith({ block: "start", behavior: "smooth" });
    scroll.mockRestore();
  });
  beforeEach(() => {
    localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("persists explicit confirmation of an estimated answer for its unique question only", async () => {
    const entry = { ...sheetEntry, answerKey: [{ id: "estimate-1", questionNumber: "1", answer: "현재 정답", explanation: "설명", importantPoints: [], sourceNote: "AI 검토", answerProvenance: { kind: "gpt_estimate" as const, proposedAnswer: "AI 예상 답", independent: false } }] };
    const onApplyGptSolutionRoundtrip = vi.fn().mockResolvedValue(undefined);
    render(<EntryDetail entry={entry} onEdit={vi.fn()} onDelete={vi.fn()} onToggleMastered={vi.fn()} onToggleDifficult={vi.fn()} onAnnotationsChange={vi.fn()} onWikiLinkClick={vi.fn()} existingTargets={new Set()} onApplyGptSolutionRoundtrip={onApplyGptSolutionRoundtrip} />);
    fireEvent.click(screen.getByRole("button", { name: /답안지1개/ }));
    expect(screen.getByText(/AI 예상 답:/)).toBeInTheDocument();
    expect(screen.getByText(/현재 정답:/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "이 정답 확인" }));
    await waitFor(() => expect(onApplyGptSolutionRoundtrip).toHaveBeenCalledOnce());
    expect(onApplyGptSolutionRoundtrip.mock.calls[0][1].answerKey).toEqual([expect.objectContaining({ id: "estimate-1", answerProvenance: expect.objectContaining({ kind: "user_confirmed" }) })]);
  });

  it("shows a single wrong-answer body without the duplicate paper title and statistics", () => {
    const { container } = render(<EntryDetail entry={{ ...sheetEntry, entryKind: "wrong_answer", title: "단일 오답", question: "1. 본문을 읽습니다." }} onEdit={vi.fn()} onDelete={vi.fn()} onToggleMastered={vi.fn()} onToggleDifficult={vi.fn()} onAnnotationsChange={vi.fn()} onWikiLinkClick={vi.fn()} existingTargets={new Set()} />);
    expect(container.querySelector(".study-paper-cover")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "문제지" })).not.toBeInTheDocument();
    expect(container.querySelector(".study-paper-sheet")).toHaveTextContent("본문을 읽습니다.");
  });

  it("preserves native button keys and records numeric shortcuts only during explicit study", async () => {
    const onReview = vi.fn().mockResolvedValue(undefined);
    render(<EntryDetail entry={{ ...sheetEntry, entryKind: "wrong_answer", question: "1. 확인 문항", correctAnswer: "답" }} onReview={onReview}
      onEdit={vi.fn()} onDelete={vi.fn()} onToggleMastered={vi.fn()} onToggleDifficult={vi.fn()} onAnnotationsChange={vi.fn()} onWikiLinkClick={vi.fn()} existingTargets={new Set()} />);
    const hiddenBefore = localStorage.getItem("wrong-answer-answer-hidden");
    const edit = screen.getByRole("button", { name: /^수정$/ });
    const space = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
    edit.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(false);
    expect(localStorage.getItem("wrong-answer-answer-hidden")).toBe(hiddenBefore);
    fireEvent.keyDown(window, { key: "3" });
    expect(onReview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^집중 보기$/ }));
    fireEvent.keyDown(window, { key: "3", isComposing: true });
    fireEvent.keyDown(window, { key: "3", repeat: true });
    expect(onReview).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "3" });
    await waitFor(() => expect(onReview).toHaveBeenCalledOnce());
    expect(onReview).toHaveBeenCalledWith(expect.objectContaining({ id: sheetEntry.id }), "good");
  });

  it("copies and syncs the focused source question's official answer only after consent", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const sync = vi.fn().mockResolvedValue(undefined);
    render(<EntryDetail
      entry={{ ...sheetEntry, question: "31. 원문 서른한 번째 문항\n① 하나\n② 둘\n99. 다른 문항\n① 다른 보기",
        answerKey: [{ id: "answer-31", questionNumber: "31", answer: "정답_31", explanation: "해설_31", importantPoints: [] }, { id: "answer-99", questionNumber: "99", answer: "정답_99", explanation: "해설_99", importantPoints: [] }] }}
      onEdit={vi.fn()} onDelete={vi.fn()} onToggleMastered={vi.fn()} onToggleDifficult={vi.fn()} onAnnotationsChange={vi.fn()} onWikiLinkClick={vi.fn()} existingTargets={new Set()}
      chatGptPreferences={DEFAULT_CHATGPT_MCP_PREFERENCES} onChatGptPreferencesChange={vi.fn()} onSyncExportContext={sync}
    />);
    openSecondaryAction("집중 보기");
    const shareButton = screen.getByTestId("question-chatgpt-help");
    expect(shareButton).toHaveTextContent("GPT 질문 · 31번");
    expect(screen.queryByLabelText("학습 빠른 조작")).not.toBeInTheDocument();
    fireEvent.click(shareButton);
    const dialog = screen.getByRole("dialog", { name: "ChatGPT에서 도움받기" });
    expect((within(dialog).getByRole("textbox", { name: "편집할 ChatGPT 프롬프트" }) as HTMLTextAreaElement).value).not.toContain("정답_31");
    fireEvent.click(within(dialog).getByLabelText("정답·해설 공유"));
    fireEvent.click(screen.getByRole("button", { name: "공유 허용" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "질문 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    expect(writeText.mock.calls[0][0]).toContain("해설_31");
    expect(writeText.mock.calls[0][0]).not.toContain("해설_99");
    expect(sync).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "MCP 동기화" }));
    await waitFor(() => expect(sync).toHaveBeenCalledWith(expect.objectContaining({ questionNumbers: ["31"], shareOptions: expect.objectContaining({ shareExistingAnswersAndExplanations: true }) })));
  });

  it("uses the compact problem-sheet action to call the existing exam callback", () => {
    const onStartExam = vi.fn();
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        onStartExam={onStartExam}
        startExamLabel="이어서 풀기"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "이어서 풀기" }));
    expect(onStartExam).toHaveBeenCalledTimes(1);
  });

  it("warns while a malformed structured payload is quarantined behind legacy text", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          structuredQuestionsRecovery: {
            raw: [{ questionNumber: "1" }],
            issues: [{ index: 0, questionNumber: "1", code: "missing_text", message: "missing" }],
          },
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("기존 문제 본문으로 표시");
    expect(screen.getByText("첫 문제")).toBeInTheDocument();
  });

  it("switches to the exam presentation and reveals only the requested answer", () => {
    const entry: WrongAnswerEntry = {
      ...sheetEntry,
      question: "1. 첫 문제\n① 답\n2. 둘째 문제\n① 답",
      answerKey: [
        { id: "answer-1", questionNumber: "1", answer: "①", explanation: "첫 해설", importantPoints: [] },
      ],
    };
    const preferences = {
      sheetLayout: "single" as const,
      fontSize: "normal" as const,
      hideAnswers: false,
      showDifficulty: true,
      showOriginalPages: true,
      showLearningVisuals: true,
      compactToolbar: false,
      problemSheetDisplayMode: "questions" as const,
      questionSolutionPresentation: "split" as const,
      lectureBlockDefaultState: "first" as const,
    };
    render(
      <EntryDetail
        entry={entry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        viewPreferences={preferences}
        onViewPreferencesChange={vi.fn()}
      />,
    );

    const displayExam = screen.getByTestId("problem-sheet-display-exam");
    expect(displayExam).toHaveTextContent("텍스트 시험지");
    fireEvent.click(displayExam);
    expect(document.querySelector(".study-paper--exam")).toBeTruthy();
    expect(screen.getByText(/^원본 PDF 페이지가 연결되지 않아 텍스트를 재배치해 표시합니다/)).toHaveAttribute("role", "status");

    fireEvent.click(screen.getByRole("button", { name: "1번 정답 보기" }));
    expect(document.querySelector(".structured-problem-sheet-answer")).toHaveTextContent("①");
    expect(screen.getByRole("button", { name: "2번 정답 보기" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "1번 정답 숨기기" }));
    expect(document.querySelector(".structured-problem-sheet-answer")).not.toBeInTheDocument();
    expect(screen.getByText(/^원본 PDF 페이지가 연결되지 않아 텍스트를 재배치해 표시합니다/)).toHaveAttribute("role", "status");
  });

  it("persists the selected two-column sheet layout", () => {
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openViewSettings();
    fireEvent.click(screen.getByRole("button", { name: "2단" }));

    expect(localStorage.getItem("wrong-answer-sheet-layout")).toBe("columns");
  });

  it("loads the saved sheet layout preference", () => {
    localStorage.setItem("wrong-answer-sheet-layout", "columns");

    const { container } = render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    expect(container.querySelector(".structured-question-text--columns")).toBeInTheDocument();
  });

  it("shows sheet question table of contents and search results", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "1. 첫 문제\n① 답\n\n2. 둘째 문제\n① 선택",
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "시험지 검색" }));
    fireEvent.change(screen.getByPlaceholderText("시험지 안에서 검색"), {
      target: { value: "둘째" },
    });
    fireEvent.click(screen.getByRole("button", { name: "다음 검색 결과" }));
    expect(screen.getByText("둘째 문제")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "문항 목록" }));

    expect(screen.getByRole("button", { name: "1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2" })).toBeInTheDocument();
    expect(screen.getByText("1/1")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "시험지 안에서 검색" }), { key: "Escape" });
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "시험지 검색" })).toHaveFocus();
  });

  it("renames a problem sheet title inline", async () => {
    const onTitleChange = vi.fn().mockResolvedValue(undefined);
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        onTitleChange={onTitleChange}
      />,
    );

    openSecondaryAction("이름 변경");
    fireEvent.change(screen.getByLabelText("시험지 이름"), {
      target: { value: "기말고사" },
    });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => {
      expect(onTitleChange).toHaveBeenCalledWith(sheetEntry, "기말고사");
    });
    expect(screen.getByText("시험지 이름을 변경했습니다.")).toBeInTheDocument();
  });

  it("toggles per-question importance from the paper view", async () => {
    const onQuestionMetaChange = vi.fn().mockResolvedValue(undefined);
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        onQuestionMetaChange={onQuestionMetaChange}
      />,
    );

    const importantButton = screen.getByRole("button", { name: "1번 문제 중요 표시" });
    expect(importantButton).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(importantButton);

    await waitFor(() => {
      expect(onQuestionMetaChange).toHaveBeenCalledWith(sheetEntry, expect.any(Function));
      const updater = onQuestionMetaChange.mock.calls[0][1] as (current: typeof sheetEntry.questionMeta) => NonNullable<typeof sheetEntry.questionMeta>;
      expect(updater(sheetEntry.questionMeta ?? [])).toEqual(expect.arrayContaining([
        expect.objectContaining({ questionNumber: "1", important: true }),
      ]));
    });
    expect(screen.getByText("1번 문제를 중요 표시했습니다.")).toBeInTheDocument();
  });

  it("switches between textbook paper, solution, and analysis modes", async () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "1. 첫 문제\n① 답",
          answerKey: [
            {
              id: "answer-1",
              questionNumber: "1",
              answer: "③",
              explanation: "조건을 확인한다. 따라서 정답이다.",
              strategy: "그래프 교점을 먼저 본다",
              steps: ["조건 정리", "교점 확인"],
              choiceJudgements: [{ marker: "①", text: "교점 조건 불만족" }],
              wrongPoint: "절편과 교점 혼동",
              reviewPoint: "교점 정의 복습",
              notes: "조건 먼저 보기",
              importantPoints: ["보기 비교"],
              concepts: ["함수"],
              diagramSpec: {
                type: "derivative-tangent",
                title: "접선 시각화",
                pointLabel: "x=a",
              },
            },
          ],
          importAudit: {
            expectedQuestionNumbers: ["1", "2"],
            detectedQuestionNumbers: ["1"],
            missingQuestionNumbers: ["2"],
            uncertainQuestionNumbers: [],
            handwritingExcluded: true,
            needsReviewCount: 1,
          },
          rejectedNotes: ["연필 표시"],
          mistakeAnalysis: {
            causes: [{ type: "condition_misread", severity: "high", note: "조건을 놓침" }],
            primaryCause: "condition_misread",
            preventionNote: "조건에 밑줄",
            practiceMode: "choice_review",
          },
          review: {
            dueAt: "2026-01-03T00:00:00.000Z",
            intervalDays: 3,
            streak: 1,
            history: [],
          },
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set(["함수"])}
      />,
    );

    expect(screen.getByRole("tabpanel", { name: "paper 학습 패널" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "문항별" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "문항별" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("GPT 학습용 시각화 1개"));
    expect(await screen.findByText("접선 시각화")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /학습 내용/ }));
    expect(screen.getByText("개념·루틴·주의점")).toBeInTheDocument();

    openSecondaryAction("해설지");
    expect(screen.getByText("교재형 해설지")).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "학습 내용" })).toBeInTheDocument();
    expect(screen.getByText("[해설 1]")).toBeInTheDocument();
    expect(screen.getAllByText("그래프 교점을 먼저 본다").length).toBeGreaterThan(0);
    expect(screen.getAllByText("조건 정리").length).toBeGreaterThan(0);
    expect(screen.getAllByText("교점 조건 불만족").length).toBeGreaterThan(0);
    expect(screen.getAllByText("절편과 교점 혼동").length).toBeGreaterThan(0);
    expect(screen.getAllByText("교점 정의 복습").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "답 가리기" }));
    const solutionBook = document.querySelector(".solution-book");
    expect(solutionBook).not.toBeNull();
    expect(within(solutionBook as HTMLElement).queryByText("조건 정리")).not.toBeInTheDocument();
    expect(within(solutionBook as HTMLElement).queryByText("교점 조건 불만족")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "정답 보이기" }));

    openSecondaryAction("분석");
    expect(screen.getByText("학습 분석")).toBeInTheDocument();
    expect(screen.getByText("누락 문제: 2")).toBeInTheDocument();
    expect(screen.getByText("연필 표시")).toBeInTheDocument();
    expect(screen.getAllByText("조건 해석 실패").length).toBeGreaterThan(0);
    expect(screen.getAllByText("추천 복습: 보기 판단 훈련").length).toBeGreaterThan(0);
  });

  it("shows figure zoom launcher in textbook paper mode", async () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          figures: [
            {
              id: "figure-1",
              questionNumber: "1",
              title: "그래프",
              caption: "문제 1 그래프",
              image: "figure-1.png",
              source: "gpt_cleaned",
            },
          ],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    expect(screen.getByLabelText("문제 삽화 확대 보기")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /확대 보기/ })).toBeInTheDocument();
  });

  it("shows suspicious text review badge and saves corrected text", async () => {
    const onQuestionTextChange = vi.fn().mockResolvedValue(undefined);
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "1. 밀죳 값을 구하라\n① 답",
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onQuestionTextChange={onQuestionTextChange}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /텍스트 검수 필요/ }));
    const editor = screen.getByLabelText("검수할 문제 텍스트");
    fireEvent.change(editor, { target: { value: "1. 함수 값을 구하라\n① 답" } });
    fireEvent.click(screen.getByRole("button", { name: "검수한 텍스트 저장" }));

    await waitFor(() =>
      expect(onQuestionTextChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: "sheet-1" }),
        "1. 함수 값을 구하라\n① 답",
      ),
    );
  });

  it("zooms the paper viewport with Ctrl wheel and opens question theater", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "1. 첫 문제\n① 답\n\n2. 둘째 문제\n① 답",
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    const viewport = screen.getByLabelText("문제지 확대 축소 영역");
    fireEvent.click(screen.getByRole("button", { name: "줌 조절 열기" }));
    fireEvent.click(screen.getByRole("button", { name: "초기화" }));
    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -120 });
    expect(screen.getByText("110%")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "문제 1 크게 보기" }));
    expect(screen.getByRole("dialog", { name: "문제 크게 보기" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "문제 크게 보기 닫기" }));
    expect(screen.queryByRole("dialog", { name: "문제 크게 보기" })).not.toBeInTheDocument();
  });

  it("updates concept checklist items", () => {
    const onChecklistChange = vi.fn();
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          id: "concept-1",
          entryKind: "concept",
          title: "함수",
          question: "정의역과 치역",
          checklist: [{ id: "todo-1", text: "정의 암기", checked: false }],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onChecklistChange={onChecklistChange}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        allEntries={[]}
      />,
    );

    fireEvent.click(screen.getByRole("checkbox", { name: /^정의 암기$/ }));
    expect(screen.getByRole("button", { name: "정의 암기 삭제" }).closest("label")).toBeNull();

    expect(onChecklistChange).toHaveBeenCalledWith([
      { id: "todo-1", text: "정의 암기", checked: true },
    ]);
  });

  it("shows sheet answer key and scrolls to linked question", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "31. 첫 문제\n① 답",
          answerKey: [
            {
              id: "answer-1",
              questionNumber: "1",
              answer: "③",
              explanation: "조건을 확인한다.",
              importantPoints: ["보기 비교"],
            },
          ],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /답안지/ }));
    expect(screen.getByText("③")).toBeInTheDocument();
    expect(screen.getByText("조건을 확인한다.")).toBeInTheDocument();
    expect(screen.getByText("보기 비교")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "1번" }));
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it("toggles answer and note panels in fullscreen study mode", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          memo: "사진 속 필기 요약",
          answerKey: [
            {
              id: "answer-1",
              questionNumber: "1",
              answer: "③",
              explanation: "조건을 확인한다.",
              importantPoints: ["필수 확인 포인트"],
              needsReview: true,
              sourceNote: "답안지 연결 확인 필요",
            },
          ],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");
    fireEvent.click(screen.getByRole("button", { name: "답지" }));
    expect(screen.getByText("③")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "필기" }));
    expect(screen.getByText("사진 속 필기 요약")).toBeInTheDocument();
    expect(screen.getAllByText("필수 확인 포인트").length).toBeGreaterThan(0);
    expect(screen.getAllByText("답안지 연결 확인 필요").length).toBeGreaterThan(0);
  });

  it("shows one focused question at a time and moves with controls and arrow keys", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "다음 자료를 읽고 답하시오.\n31. 첫 문제\n① 첫 보기\n\n99. 둘째 문제\n① 둘째 보기",
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");

    expect(screen.getAllByText("문제 1").length).toBeGreaterThan(0);
    expect(screen.getByText("원문 31")).toBeInTheDocument();
    expect(screen.getByText("다음 자료를 읽고 답하시오.")).toBeInTheDocument();
    expect(screen.getByText("첫 문제")).toBeInTheDocument();
    expect(screen.queryByText("둘째 문제")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "다음" }));
    expect(screen.getAllByText("문제 2").length).toBeGreaterThan(0);
    expect(screen.getByText("둘째 문제")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getAllByText("문제 1").length).toBeGreaterThan(0);
  });

  it("shows only the current question answer in focused mode", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "31. 첫 문제\n① 첫 보기\n\n99. 둘째 문제\n① 둘째 보기",
          answerKey: [
            {
              id: "answer-1",
              questionNumber: "1",
              answer: "①",
              explanation: "첫 문제 풀이",
              importantPoints: ["첫 포인트"],
            },
            {
              id: "answer-2",
              questionNumber: "99",
              answer: "②",
              explanation: "둘째 문제 풀이",
              importantPoints: ["둘째 포인트"],
            },
          ],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");
    fireEvent.click(screen.getByRole("button", { name: "답지" }));
    expect(screen.getByText("첫 문제 풀이")).toBeInTheDocument();
    expect(screen.queryByText("둘째 문제 풀이")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "다음" }));
    expect(screen.getByText("둘째 문제 풀이")).toBeInTheDocument();
    expect(screen.queryByText("첫 문제 풀이")).not.toBeInTheDocument();
  });

  it("switches between expanded and mini focused modes", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "1. 첫 문제\n① 첫 보기\n\n2. 둘째 문제\n① 둘째 보기",
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");
    fireEvent.click(screen.getByRole("button", { name: "축소" }));

    const mini = screen.getByLabelText("축소된 문제 집중 보기");
    expect(within(mini).getByText("문제 1")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(mini).getByText("문제 2")).toBeInTheDocument();

    fireEvent.click(within(mini).getByRole("button", { name: "확대" }));
    expect(screen.getAllByText("문제 2").length).toBeGreaterThan(0);
  });

  it("persists focused text size preference", () => {
    const { container } = render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");
    fireEvent.click(screen.getByRole("button", { name: "글자 +" }));

    expect(localStorage.getItem("wrong-answer-focus-text-size")).toBe("large");
    expect(container.querySelector(".detail-panel--focus-text-large")).toBeInTheDocument();
  });

  it("falls back to question panel when saved answer panel is unavailable", async () => {
    localStorage.setItem("wrong-answer-focus-last-panel", "answer");

    render(
      <EntryDetail
        entry={{ ...sheetEntry, answerKey: [] }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "문제" })).toHaveClass("active");
    });
    expect(screen.getByRole("button", { name: "답지" })).toBeDisabled();
  });

  it("falls back to question panel when saved image panel is unavailable", async () => {
    localStorage.setItem("wrong-answer-focus-last-panel", "images");

    render(
      <EntryDetail
        entry={{ ...sheetEntry, questionImages: [] }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "문제" })).toHaveClass("active");
    });
    expect(screen.getByRole("button", { name: "이미지" })).toBeDisabled();
  });

  it("enables focused image panel when the current sheet question has a linked figure image", async () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          figures: [
            {
              id: "figure-1",
              questionNumber: "1",
              title: "그래프",
              caption: "문제 1 그래프",
              image: "figure-1.png",
              source: "gpt_cleaned",
            },
          ],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");
    const imageButton = screen.getByRole("button", { name: "이미지" });

    expect(imageButton).not.toBeDisabled();
    fireEvent.click(imageButton);

    expect(imageButton).toHaveClass("active");
    expect(screen.getByText("첨부 이미지")).toBeInTheDocument();
  });

  it("opens focused reading mode for a wrong-answer entry", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          id: "wrong-1",
          entryKind: "wrong_answer",
          title: "방정식 오답",
          question: "x + 1 = 2를 풀어라.",
          myAnswer: "x = 2",
          correctAnswer: "x = 1",
          memo: "이항 실수",
          explanationParts: [{ id: "exp-1", text: "양변에서 1을 뺀다.", images: [] }],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");
    const focusedQuestion = document.querySelector(".wrong-focus-question");
    expect(focusedQuestion).toBeInTheDocument();
    const formula = focusedQuestion?.querySelector(".math-fragment");
    const prose = focusedQuestion?.querySelector(".math-prose");
    expect(formula).toBeInTheDocument();
    expect(formula?.querySelector(".katex-mathml math")).not.toBeNull();
    expect(prose).toHaveTextContent("를 풀어라.");
    expect(Boolean(formula && prose && (formula.compareDocumentPosition(prose) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "정답" }));
    const answerFormula = document.querySelector('.answer-card--correct annotation[encoding="application/x-tex"]');
    expect(answerFormula?.textContent).toBe("x = 1");

    fireEvent.click(screen.getByRole("button", { name: "해설" }));
    expect(screen.getByText("양변에서 1을 뺀다.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "메모" }));
    expect(screen.getAllByText("이항 실수").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "축소" }));
    const mini = screen.getByLabelText("축소된 문제 집중 보기");
    expect(within(mini).getByText("방정식 오답")).toBeInTheDocument();

    fireEvent.click(within(mini).getByRole("button", { name: "확대" }));
    expect(screen.getByLabelText("오답 집중 보기")).toBeInTheDocument();
  });

  it("renders linked figures in wrong-answer focus mode", async () => {
    const { container } = render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          id: "wrong-with-figure",
          entryKind: "wrong_answer",
          title: "그림 오답",
          question: "1. 그래프 [FIGURE:f1]을 참고하여 구하여라.",
          figures: [{ id: "f1", questionNumber: "1", title: "그래프", caption: "그래프 자료", image: "graph.png", source: "original" }],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");
    await waitFor(() => expect(container.querySelector(".wrong-focus-question img")).toHaveAttribute("src", "mock://graph.png"));
    expect(container.querySelector(".wrong-focus-question img")).toHaveAttribute("alt", "그래프");
    expect(container.querySelector(".wrong-focus-question")).not.toHaveTextContent("[FIGURE:");
    expect(container.querySelector(".wrong-focus-question")).not.toHaveTextContent("그림 연결 확인 필요");
  });

  it("uses the same structured body and choices in ordinary wrong-answer normal and focus views", async () => {
    const entry: WrongAnswerEntry = {
      ...sheetEntry, entryKind: "wrong_answer", question: "1. 수정한 본문\n① 수정 선택지",
      structuredQuestions: [{ questionNumber: "1", questionText: "수정한 본문", choices: ["① 수정 선택지"], conditions: [], equations: [], figureIds: ["g"], contentSegments: [
        { id: "body", type: "text", text: "수정한 본문" },
        { id: "figure", type: "figure", figureId: "g" },
        { id: "condition", type: "condition", text: "조건", label: "(가)" },
      ] }],
      figures: [{ id: "g", questionNumber: "1", title: "도형", caption: "", source: "original", image: "g.png" }],
    };
    const { container } = render(<EntryDetail entry={entry} onEdit={vi.fn()} onDelete={vi.fn()} onToggleMastered={vi.fn()} onToggleDifficult={vi.fn()} onAnnotationsChange={vi.fn()} onWikiLinkClick={vi.fn()} existingTargets={new Set()} />);
    const normal = container.querySelector(".question-content-view")!;
    await waitFor(() => expect(normal.querySelector("img")).toHaveAttribute("src", "mock://g.png"));
    const text = normal.textContent;
    expect(text).toContain("수정한 본문");
    expect(text).toContain("수정 선택지");
    openSecondaryAction("집중 보기");
    const focused = container.querySelector(".wrong-focus-question .question-content-view")!;
    await waitFor(() => expect(focused.querySelector("img")).toHaveAttribute("src", "mock://g.png"));
    expect(focused.textContent).toBe(text);
    expect(text?.match(/\(가\)/g)).toHaveLength(1);
    expect(focused.textContent?.match(/\(가\)/g)).toHaveLength(1);
  });

  it("renders a generated wrong answer's canonical stream in normal and focused views", async () => {
    const entry: WrongAnswerEntry = {
      ...sheetEntry,
      id: "generated-wrong",
      entryKind: "wrong_answer",
      title: "자동 생성 오답",
      generatedFromExamSessionId: "session-1",
      generatedFromQuestionNumber: "2",
      question: "앞 문장 뒤 문장",
      questionContentSegments: { "2": [
        { id: "before", type: "text", text: "앞 문장" },
        { id: "figure-slot", type: "figure", figureId: "g1" },
        { id: "after", type: "text", text: "뒤 문장" },
      ] },
      figures: [{ id: "g1", questionNumber: "2", title: "원본 그래프", caption: "", image: "source-graph.png", source: "original" }],
    };
    const { container } = render(
      <EntryDetail
        entry={entry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );
    await waitFor(() => expect(container.querySelector(".question-content-view img")).toHaveAttribute("src", "mock://source-graph.png"));
    expect(container.querySelector(".question-content-view")?.children[0]).toHaveTextContent("앞 문장");
    expect(container.querySelector(".question-content-view")?.children[2]).toHaveTextContent("뒤 문장");
    expect(container.querySelector(".study-paper-figures")).toBeNull();

    openSecondaryAction("집중 보기");
    await waitFor(() => expect(container.querySelector(".wrong-focus-question .question-content-view img")).toHaveAttribute("src", "mock://source-graph.png"));
    expect(container.querySelector(".wrong-focus-question .question-content-view")?.children[0]).toHaveTextContent("앞 문장");
    expect(container.querySelector(".wrong-focus-question .question-content-view")?.children[2]).toHaveTextContent("뒤 문장");
  });

  it.each(["7", undefined])("keeps unresolved generated identity %s in the legacy view with a review notice in both modes", number => {
    const entry: WrongAnswerEntry = { ...sheetEntry, entryKind: "wrong_answer", generatedFromExamSessionId: "session", generatedFromQuestionNumber: number, question: "1. 보존할 원문", questionContentSegments: {
      "1": [{ id: "one", type: "text", text: "선택하면 안 되는 첫 본문" }],
      "2": [{ id: "two", type: "text", text: "다른 본문" }],
    } };
    const { container } = render(<EntryDetail entry={entry} onEdit={vi.fn()} onDelete={vi.fn()} onToggleMastered={vi.fn()} onToggleDifficult={vi.fn()} onAnnotationsChange={vi.fn()} onWikiLinkClick={vi.fn()} existingTargets={new Set()} />);
    expect(container.querySelector(".question-content-review-notice")).toHaveTextContent("연결을 확인");
    expect(container.querySelector(".study-paper")).toHaveTextContent("보존할 원문");
    expect(container.querySelector(".study-paper")).not.toHaveTextContent("선택하면 안 되는 첫 본문");
    openSecondaryAction("집중 보기");
    expect(container.querySelector(".wrong-focus-question")).toHaveTextContent("보존할 원문");
    expect(container.querySelector(".wrong-focus-question .question-content-review-notice")).toBeInTheDocument();
  });

  it("shows the sticky study control bar and keeps normal mode switching in the top tabs", () => {
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    const bar = screen.getByLabelText("학습 빠른 조작");
    expect(bar).toBeInTheDocument();
    expect(within(bar).queryByRole("button", { name: "하단 이전 문제" })).not.toBeInTheDocument();
    expect(within(bar).queryByRole("button", { name: "하단 다음 문제" })).not.toBeInTheDocument();
    expect(within(bar).queryByRole("button", { name: "하단 다시" })).not.toBeInTheDocument();
    fireEvent.click(within(bar).getByRole("button", { name: "하단 도구 열기" }));
    expect(within(bar).getByRole("button", { name: "하단 다시" })).toHaveTextContent("↺ 다시");
    expect(within(bar).getByRole("button", { name: "하단 어려웠음 평가" })).toHaveTextContent("어려웠음");
    expect(within(bar).getByRole("button", { name: "하단 어려운 문제로 표시" })).toHaveTextContent("☆ 어려운 문제로 표시");
    expect(within(bar).queryByRole("button", { name: "하단 문제지 모드" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "문제지 더보기" })).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "하단 빠른 메모" })).toHaveTextContent("메모");
    expect(within(bar).getByRole("button", { name: "하단 맞음" })).toBeEnabled();

    openSecondaryAction("해설지");
    expect(screen.getByText("교재형 해설지")).toBeInTheDocument();

    openSecondaryAction("분석");
    expect(screen.getByText("학습 분석")).toBeInTheDocument();

    openSecondaryAction("특강");
    expect(screen.getAllByText("특강 노트").length).toBeGreaterThan(0);

    openSecondaryAction("문제로 돌아가기");
    expect(screen.getByRole("tabpanel", { name: "paper 학습 패널" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "문항별" })).toHaveAttribute("aria-pressed", "true");

    openSecondaryAction("집중 보기");
    expect(screen.queryByLabelText("학습 빠른 조작")).not.toBeInTheDocument();
    const panels = screen.getByLabelText("집중 보기 패널");
    fireEvent.click(within(panels).getByRole("button", { name: /^문제$/ }));
    expect(within(panels).getByRole("button", { name: /^답지$/ })).toBeDisabled();
    expect(within(panels).getByRole("button", { name: /^필기$/ })).toBeDisabled();
    expect(screen.getByLabelText("문제 집중 보기 이동")).toHaveTextContent("문제 1");
    fireEvent.click(within(screen.getByLabelText("문제 집중 보기 이동")).getByRole("button", { name: "나가기" }));
    expect(screen.getByLabelText("학습 빠른 조작")).toBeInTheDocument();
  });

  it("shows previous and next controls for a multi-question sheet", () => {
    const entry: WrongAnswerEntry = {
      ...sheetEntry,
      structuredQuestions: [1, 2].map(number => ({
        questionNumber: String(number),
        questionText: `문항 ${number}`,
        choices: [],
        conditions: [],
        equations: [],
        contentSegments: [{ id: `text-${number}`, type: "text", text: `문항 ${number}` }],
        figureIds: [],
      })),
    };
    render(
      <EntryDetail
        entry={entry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    const bar = screen.getByLabelText("학습 빠른 조작");
    expect(within(bar).getByRole("button", { name: "하단 이전 문제" })).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "하단 다음 문제" })).toBeInTheDocument();
  });

  it("uses compact study controls with a tools drawer and persists the preference", () => {
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    const bar = screen.getByLabelText("학습 빠른 조작");
    fireEvent.click(within(bar).getByRole("button", { name: "하단 도구 열기" }));
    fireEvent.click(within(bar).getByRole("button", { name: "하단바 컴팩트 모드" }));

    expect(localStorage.getItem("wrong-answer-study-control-compact")).toBe("true");
    expect(within(bar).getByRole("button", { name: "하단 도구 열기" })).toBeInTheDocument();
    expect(within(bar).queryByRole("button", { name: "하단 빠른 메모" })).not.toBeInTheDocument();

    fireEvent.click(within(bar).getByRole("button", { name: "하단 도구 열기" }));
    expect(within(bar).getByRole("button", { name: "하단 빠른 메모" })).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole("button", { name: "하단바 펼침 모드" }));
    expect(localStorage.getItem("wrong-answer-study-control-compact")).toBe("false");
  });

  it("keeps the compact dock free of the removed giant theater CTA", async () => {
    const onReview = vi.fn(() => new Promise<void>(() => undefined));
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onReview={onReview}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    const bar = screen.getByLabelText("학습 빠른 조작");
    expect(within(bar).queryByRole("button", { name: "하단 다음 행동" })).not.toBeInTheDocument();
    expect(within(bar).queryByRole("button", { name: "하단 맞음" })).not.toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "하단 도구 열기" })).toBeInTheDocument();
    expect(onReview).not.toHaveBeenCalled();
  });

  it("starts a selected question review queue and saves question-level review", async () => {
    const onQuestionMetaChange = vi.fn().mockResolvedValue(undefined);
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "1. 첫 문제\n① 첫 보기\n\n2. 둘째 문제\n① 둘째 보기\n\n3. 셋째 문제\n① 셋째 보기",
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onQuestionMetaChange={onQuestionMetaChange}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "선택" }));
    const checks = screen.getAllByLabelText("선택");
    fireEvent.click(checks[0]);
    fireEvent.click(checks[2]);
    fireEvent.click(screen.getByRole("button", { name: "복습 큐" }));

    expect(await screen.findByRole("dialog", { name: "문제 크게 보기" })).toHaveTextContent("문제 1");
    expect(screen.queryByText("2문제 선택됨")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "문제 크게 보기 추가 작업" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "어려움" }));

    await waitFor(() => {
      expect(onQuestionMetaChange).toHaveBeenCalledWith(expect.objectContaining({ id: "sheet-1" }), expect.any(Function));
      const [calledEntry, updater] = onQuestionMetaChange.mock.calls[0] as [typeof sheetEntry, (current: typeof sheetEntry.questionMeta) => NonNullable<typeof sheetEntry.questionMeta>];
      expect(updater(calledEntry.questionMeta ?? [])).toEqual(expect.arrayContaining([
        expect.objectContaining({
          questionNumber: "1",
          review: expect.objectContaining({
            history: expect.arrayContaining([expect.objectContaining({ result: "hard" })]),
          }),
        }),
      ]));
    });
    expect(screen.getByRole("dialog", { name: "문제 크게 보기" })).toHaveTextContent("문제 3");
  });

  it("shows study hints below short focused sheet questions", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "1. 짧은 문제\n① 답",
          answerKey: [
            {
              id: "answer-1",
              questionNumber: "1",
              answer: "①",
              explanation: "",
              reviewPoint: "조건을 먼저 표시",
              wrongPoint: "보기를 성급히 고름",
              notes: "별표 문제",
              importantPoints: ["핵심 조건 확인"],
            },
          ],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");

    const hints = screen.getByLabelText("집중 보기 학습 힌트");
    expect(hints).toHaveTextContent("정답을 확인한 뒤 복습 결과를 기록하세요.");
    expect(hints).toHaveTextContent("조건을 먼저 표시");
    expect(hints).toHaveTextContent("보기를 성급히 고름");
    expect(hints).toHaveTextContent("별표 문제");
    expect(hints).toHaveTextContent("핵심 조건 확인");
  });

  it("shows next action guidance when focused short questions have no hints", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "1. 짧은 문제\n① 답",
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openSecondaryAction("집중 보기");

    const hints = screen.getByLabelText("집중 보기 학습 힌트");
    expect(hints).toHaveTextContent("정답을 확인한 뒤 복습 결과를 기록하세요.");
    expect(hints).toHaveTextContent("짧은 문제는 정답 확인 후 바로 복습 결과를 남겨도 좋습니다.");
  });

  it("handles keyboard shortcuts for answers, navigation, review, and modes", async () => {
    const onReview = vi.fn().mockResolvedValue(undefined);
    const onQuestionMetaChange = vi.fn().mockResolvedValue(undefined);
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          question: "1. 첫 문제\n① 첫 보기\n\n2. 둘째 문제\n① 둘째 보기",
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onReview={onReview}
        onQuestionMetaChange={onQuestionMetaChange}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    fireEvent.keyDown(window, { key: " " });
    await waitFor(() => expect(localStorage.getItem("wrong-answer-answer-hidden")).toBe("true"));

    fireEvent.keyDown(window, { key: "k" });
    expect(screen.getByLabelText("학습 빠른 조작")).toHaveTextContent("2 / 2");

    fireEvent.keyDown(window, { key: "j" });
    expect(screen.getByLabelText("학습 빠른 조작")).toHaveTextContent("1 / 2");

    const bar = screen.getByLabelText("학습 빠른 조작");
    fireEvent.click(within(bar).getByRole("button", { name: "하단 도구 열기" }));
    openSecondaryAction("집중 보기");
    fireEvent.keyDown(window, { key: "1" });
    await waitFor(() => expect(onQuestionMetaChange).toHaveBeenCalledWith(expect.objectContaining({ id: "sheet-1" }), expect.any(Function)));
    expect(onReview).not.toHaveBeenCalled();
    await waitFor(() => expect(within(bar).getByRole("button", { name: "하단 어려웠음 평가" })).not.toBeDisabled());

    fireEvent.keyDown(window, { key: "2" });
    await waitFor(() => expect(onQuestionMetaChange).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(bar).getByRole("button", { name: "하단 맞음" })).not.toBeDisabled());

    fireEvent.keyDown(window, { key: "3" });
    await waitFor(() => expect(onQuestionMetaChange).toHaveBeenCalledTimes(3));

    fireEvent.click(within(screen.getByLabelText("집중 보기 빠른 조작")).getByRole("button", { name: "나가기" }));

    fireEvent.keyDown(window, { key: "s" });
    expect(screen.getByText("교재형 해설지")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "a" });
    expect(screen.getByText("학습 분석")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "p" });
    expect(screen.getByRole("tabpanel", { name: "paper 학습 패널" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "문항별" })).toHaveAttribute("aria-pressed", "true");
  });

  it("ignores keyboard shortcuts while typing in quick memo", () => {
    const onReview = vi.fn();
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onReview={onReview}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    const bar = screen.getByLabelText("학습 빠른 조작");
    fireEvent.click(within(bar).getByRole("button", { name: "하단 도구 열기" }));
    fireEvent.click(within(bar).getByRole("button", { name: "하단 빠른 메모" }));
    const textarea = screen.getByLabelText("빠른 메모 입력");

    fireEvent.keyDown(textarea, { key: "1" });
    fireEvent.keyDown(textarea, { key: " " });

    expect(onReview).not.toHaveBeenCalled();
    expect(localStorage.getItem("wrong-answer-answer-hidden")).toBe("false");
  });

  it("saves quick memo and toggles difficult marker from the study control bar", async () => {
    const onQuickMemo = vi.fn().mockResolvedValue(undefined);
    const onToggleDifficult = vi.fn();
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={onToggleDifficult}
        onAnnotationsChange={vi.fn()}
        onQuickMemo={onQuickMemo}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    const bar = screen.getByLabelText("학습 빠른 조작");
    fireEvent.click(within(bar).getByRole("button", { name: "하단 도구 열기" }));
    fireEvent.click(within(bar).getByRole("button", { name: "하단 빠른 메모" }));
    fireEvent.change(screen.getByLabelText("빠른 메모 입력"), {
      target: { value: "조건을 다시 확인" },
    });
    fireEvent.click(screen.getByRole("button", { name: "메모 저장" }));

    await waitFor(() => expect(onQuickMemo).toHaveBeenCalledWith(sheetEntry, "조건을 다시 확인"));
    expect(await screen.findByText("빠른 메모를 추가했습니다.")).toBeInTheDocument();

    fireEvent.click(within(bar).getByRole("button", { name: "하단 어려운 문제로 표시" }));
    expect(onToggleDifficult).toHaveBeenCalledTimes(1);
  });

  it("persists answer hiding and table view preferences", () => {
    render(
      <EntryDetail
        entry={{
          ...sheetEntry,
          answerKey: [
            {
              id: "answer-1",
              questionNumber: "1",
              answer: "③",
              explanation: "조건을 확인한다.",
              importantPoints: [],
            },
          ],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /답안지/ }));
    fireEvent.click(screen.getByRole("button", { name: "답 가리기" }));
    fireEvent.click(screen.getByRole("button", { name: "표" }));

    expect(screen.getByRole("button", { name: "정답 보이기" })).toBeInTheDocument();
    expect(localStorage.getItem("wrong-answer-answer-hidden")).toBe("true");
    expect(localStorage.getItem("wrong-answer-answer-view")).toBe("table");
  });

  it("opens share hub for markdown and print/PDF actions", async () => {
    downloadMarkdown.mockClear();
    printExamDocument.mockClear();
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        examPrintPreferences={DEFAULT_EXAM_PRINT_PREFERENCES}
        onExamPrintPreferencesChange={vi.fn()}
        chatGptPreferences={DEFAULT_CHATGPT_MCP_PREFERENCES}
        onChatGptPreferencesChange={vi.fn()}
        onSyncExportContext={vi.fn(async () => undefined)}
      />,
    );

    openSecondaryAction("공유·내보내기");
    expect(screen.getByRole("dialog", { name: "공유·내보내기" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("기타 내보내기"));
    fireEvent.click(screen.getByRole("button", { name: "Markdown 내보내기" }));
    expect(downloadMarkdown).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /다시 풀기용 시험지 만들기/ }));
    fireEvent.click(screen.getByRole("button", { name: "미리보기" }));
    fireEvent.click(screen.getByRole("button", { name: "시스템 인쇄창 열기" }));
    await waitFor(() => expect(printExamDocument).toHaveBeenCalledTimes(1));
  });
});

describe("EntryDetail view settings integration", () => {
  beforeEach(() => {
    localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("groups sheet actions and restores the trigger after keyboard navigation", () => {
    render(<EntryDetail entry={sheetEntry} onEdit={vi.fn()} onDelete={vi.fn()} onToggleMastered={vi.fn()}
      onToggleDifficult={vi.fn()} onAnnotationsChange={vi.fn()} onWikiLinkClick={vi.fn()} existingTargets={new Set()} />);
    const trigger = screen.getByRole("button", { name: "문제지 더보기" });
    trigger.focus();
    fireEvent.click(trigger);
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("group").map(group => group.getAttribute("aria-label")))
      .toEqual(["보기", "내보내기", "편집", "학습 상태", "삭제"]);
    expect(within(menu).queryByRole("menuitem", { name: "문제로 돌아가기" })).not.toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "해설지" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(within(menu).getByRole("menuitem", { name: "특강" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(within(within(menu).getByRole("group", { name: "삭제" })).getByRole("menuitem", { name: "삭제" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(within(menu).getByRole("menuitem", { name: "해설지" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(menu).not.toBeInTheDocument();
  });

  it("keeps subject metadata under the title instead of the top toolbar", () => {
    const { container } = render(
      <EntryDetail
        entry={{ ...sheetEntry, tags: ["문법"], difficulty: "high" }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    const toolbar = container.querySelector(".problem-sheet-primary-toolbar");
    const meta = container.querySelector(".detail-meta-row");
    expect(toolbar).not.toBeNull();
    expect(meta).not.toBeNull();
    expect(toolbar?.querySelector(".subject-badge")).toBeNull();
    expect(meta?.querySelector(".subject-badge")).toHaveTextContent("국어");
    expect(meta?.textContent).toContain("문법");
    expect(meta?.textContent).toContain("난이도");
    expect(screen.queryByRole("button", { name: "보기 설정" })).not.toBeInTheDocument();
  });

  it("opens the shared view settings tab from quick view and the settings button", () => {
    const onOpenSettings = vi.fn();
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        onOpenSettings={onOpenSettings}
      />,
    );

    openViewSettings();
    fireEvent.click(screen.getByRole("button", { name: "더 많은 보기 설정" }));
    fireEvent.click(screen.getByRole("button", { name: "전체 설정 열기" }));
    expect(onOpenSettings).toHaveBeenCalledWith("view");
  });

  it("hides answer-hiding controls for concept entries", () => {
    render(
      <EntryDetail
        entry={{ ...sheetEntry, entryKind: "concept", title: "개념 노트" }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
      />,
    );

    openViewSettings();
    expect(screen.queryByLabelText("정답 가리기")).not.toBeInTheDocument();
    expect(screen.queryByText("정답 가리기")).not.toBeInTheDocument();
  });

  it("notifies parent when quick view preferences change", () => {
    const onViewPreferencesChange = vi.fn();
    render(
      <EntryDetail
        entry={sheetEntry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleMastered={vi.fn()}
        onToggleDifficult={vi.fn()}
        onAnnotationsChange={vi.fn()}
        onWikiLinkClick={vi.fn()}
        existingTargets={new Set()}
        viewPreferences={{
          sheetLayout: "single",
          fontSize: "normal",
          hideAnswers: false,
          showDifficulty: true,
          showOriginalPages: true,
          showLearningVisuals: true,
          compactToolbar: false,
          problemSheetDisplayMode: "questions",
          questionSolutionPresentation: "split",
          lectureBlockDefaultState: "first",
        }}
        onViewPreferencesChange={onViewPreferencesChange}
      />,
    );

    openViewSettings();
    fireEvent.click(screen.getByRole("button", { name: "2단" }));
    expect(onViewPreferencesChange).toHaveBeenCalledWith({ sheetLayout: "columns" });
  });
});


describe("source target navigation", () => {
  it("keeps the requested original question through StrictMode effect replay", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<StrictMode><EntryDetail
      entry={{ ...sheetEntry, question: "1. 첫 문항\n① 하나\n② 둘\n2. 둘째 문항\n① 셋\n② 넷", sourcePageImages: ["page.png"] }}
      initialQuestionTarget={{ questionNumber: "2", requestId: 42 }}
      onEdit={vi.fn()} onDelete={vi.fn()} onToggleMastered={vi.fn()} onToggleDifficult={vi.fn()}
      onAnnotationsChange={vi.fn()} onWikiLinkClick={vi.fn()} existingTargets={new Set()}
    /></StrictMode>);
    const theater = await screen.findByRole("dialog", { name: "문제 크게 보기" });
    expect(theater).toHaveTextContent("둘째 문항");
    expect(theater).toHaveTextContent("문제 2");
    expect(screen.queryByRole("combobox", { name: "학습할 현재 문항" })).not.toBeInTheDocument();
    fireEvent.click(within(theater).getByRole("button", { name: "문제 크게 보기 닫기" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "학습할 현재 문항" })).toHaveValue(JSON.stringify(["2", ""])));
  });
});
