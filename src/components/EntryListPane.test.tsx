import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import EntryListPane from "./EntryListPane";
import type { EntryKind, WrongAnswerEntry } from "../types";
import * as questionMeta from "../utils/questionMeta";

function entry(
  id: string,
  entryKind: EntryKind,
  title: string,
  extra: Partial<WrongAnswerEntry> = {},
): WrongAnswerEntry {
  return {
    id,
    subject: "수학",
    title,
    question: "",
    questionImages: [],
    entryKind,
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
    ...extra,
  };
}

describe("EntryListPane", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders compact type and title metadata for every entry kind", () => {
    const entries = [
      entry("sheet", "problem_sheet", "시험지"),
      entry("concept", "concept", "개념", { question: "개념 요약" }),
      entry("lecture", "lecture", "특강", {
        learningBlocks: [{ id: "b", type: "concept", title: "함수", content: "그래프" }],
      }),
      entry("wrong", "wrong_answer", "오답"),
    ];

    render(
      <EntryListPane
        activeSection="lecture"
        loading={false}
        entries={entries}
        filtered={entries}
        selectedId="lecture"
        setSelectedId={vi.fn()}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
      />,
    );

    expect(screen.getAllByText("시험지").length).toBeGreaterThan(0);
    expect(screen.getAllByText("개념").length).toBeGreaterThan(0);
    expect(screen.getAllByText("특강").length).toBeGreaterThan(0);
    expect(screen.queryByText("함수 그래프")).not.toBeInTheDocument();
    expect(screen.getAllByText("오답").length).toBeGreaterThan(0);
  });

  it("selects an entry from click; native keyboard activation is checked in browser", () => {
    const setSelectedId = vi.fn();
    render(
      <EntryListPane
        activeSection="wrong_answer"
        loading={false}
        entries={[entry("wrong", "wrong_answer", "오답")]}
        filtered={[entry("wrong", "wrong_answer", "오답")]}
        selectedId={null}
        setSelectedId={setSelectedId}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
      />,
    );

    const card = screen.getByRole("button", { name: /오답/ });
    fireEvent.click(card);

    expect(setSelectedId).toHaveBeenCalledWith("wrong");
    expect(setSelectedId).toHaveBeenCalledTimes(1);
  });

  it("shows only important sheet questions and opens the selected question", () => {
    const onOpenImportantQuestion = vi.fn();
    render(
      <EntryListPane
        activeSection="problem_sheet"
        loading={false}
        entries={[
          entry("sheet", "problem_sheet", "시험지", {
            questionMeta: [
              { questionNumber: "2", important: true, note: "다시 보기", updatedAt: "2026-01-01T00:00:00.000Z" },
              { questionNumber: "3", important: false, updatedAt: "2026-01-01T00:00:00.000Z" },
            ],
          }),
        ]}
        filtered={[]}
        selectedId={null}
        setSelectedId={vi.fn()}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
        onOpenImportantQuestion={onOpenImportantQuestion}
      />,
    );

    expect(screen.getByRole("button", { name: "중요 문제만 복습 시작" })).toBeInTheDocument();
    expect(screen.getByText("문제 2")).toBeInTheDocument();
    expect(screen.queryByText("문제 3")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "바로 보기" }));
    expect(onOpenImportantQuestion).toHaveBeenCalledWith("sheet", "2");
  });

  it("memoizes important question derivation when entries are unchanged", () => {
    const normalizeSpy = vi.spyOn(questionMeta, "normalizeQuestionMeta");
    const entries = [
      entry("sheet", "problem_sheet", "시험지", {
        questionMeta: [
          { questionNumber: "2", important: true, updatedAt: "2026-01-01T00:00:00.000Z" },
        ],
      }),
    ];

    const { rerender } = render(
      <EntryListPane
        activeSection="problem_sheet"
        loading={false}
        entries={entries}
        filtered={[]}
        selectedId={null}
        setSelectedId={vi.fn()}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
      />,
    );

    expect(normalizeSpy).toHaveBeenCalledTimes(1);

    rerender(
      <EntryListPane
        activeSection="problem_sheet"
        loading={false}
        entries={entries}
        filtered={[]}
        selectedId="sheet"
        setSelectedId={vi.fn()}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
      />,
    );

    expect(normalizeSpy).toHaveBeenCalledTimes(1);
  });

  it("groups sheet parts into a folder card", () => {
    const setSelectedId = vi.fn();
    const part1 = entry("p1", "problem_sheet", "1~20", {
      question: "1. 하나\n\n2. 둘",
      sheetGroup: {
        groupId: "alpha",
        groupTitle: "ALPHA 모의고사 6회",
        partTitle: "1~20",
        partOrder: 1,
      },
    });
    const part2 = entry("p2", "problem_sheet", "21~40", {
      question: "1. 셋",
      sheetGroup: {
        groupId: "alpha",
        groupTitle: "ALPHA 모의고사 6회",
        partTitle: "21~40",
        partOrder: 2,
      },
    });

    render(
      <EntryListPane
        activeSection="problem_sheet"
        loading={false}
        entries={[part1, part2]}
        filtered={[part1, part2]}
        selectedId={null}
        setSelectedId={setSelectedId}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
      />,
    );

    expect(screen.getByText("ALPHA 모의고사 6회")).toBeInTheDocument();
    expect(screen.getByText(/2개 파트/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "1~20" }));
    expect(setSelectedId).toHaveBeenCalledWith("p1");
  });

  it("does not rewrite expanded groups on metadata rerender and persists one user toggle", () => {
    const storageKey = "wrong-answer-expanded-sheet-groups";
    localStorage.removeItem(storageKey);
    const part1 = entry("p1", "problem_sheet", "1~20", {
      sheetGroup: { groupId: "alpha", groupTitle: "ALPHA 모의고사 6회", partTitle: "1~20", partOrder: 1 },
    });
    const part2 = entry("p2", "problem_sheet", "21~40", {
      sheetGroup: { groupId: "alpha", groupTitle: "ALPHA 모의고사 6회", partTitle: "21~40", partOrder: 2 },
    });
    const renderList = (entries: WrongAnswerEntry[]) => (
      <EntryListPane
        activeSection="problem_sheet"
        loading={false}
        entries={entries}
        filtered={entries}
        selectedId={null}
        setSelectedId={vi.fn()}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
      />
    );
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { rerender } = render(renderList([part1, part2]));

    const updatedParts = [
      { ...part1, memo: "새 메모", sheetGroup: { ...part1.sheetGroup!, groupTitle: "ALPHA 제목 수정" } },
      { ...part2, memo: "새 메모", sheetGroup: { ...part2.sheetGroup!, groupTitle: "ALPHA 제목 수정" } },
    ];
    rerender(renderList(updatedParts));

    expect(setItem.mock.calls.filter(([key]) => key === storageKey)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /ALPHA 제목 수정/ }));
    expect(setItem.mock.calls.filter(([key]) => key === storageKey)).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(storageKey) ?? "null")).toEqual(["alpha"]);
  });

  it("shows supplemental menu only for problem sheets and keeps card selection isolated", () => {
    const setSelectedId = vi.fn();
    const onAddSupplemental = vi.fn();
    render(
      <EntryListPane
        activeSection="problem_sheet"
        loading={false}
        entries={[entry("sheet", "problem_sheet", "시험지"), entry("wrong", "wrong_answer", "오답")]}
        filtered={[entry("sheet", "problem_sheet", "시험지")]}
        selectedId={null}
        setSelectedId={setSelectedId}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
        onAddSupplemental={onAddSupplemental}
      />,
    );
    const menuTrigger = screen.getByRole("button", { name: "시험지 추가 자료 및 관리" });
    fireEvent.click(menuTrigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "답지와 해설 추가" }));
    expect(onAddSupplemental).toHaveBeenCalledWith("sheet", "answer_and_solution");
    expect(setSelectedId).not.toHaveBeenCalled();
  });

  it("collapses independently and restores the pane", () => {
    const onCollapsedChange = vi.fn();
    const props = {
      activeSection: "wrong_answer" as const,
      loading: false,
      entries: [entry("wrong", "wrong_answer", "오답")],
      filtered: [entry("wrong", "wrong_answer", "오답")],
      selectedId: "wrong",
      setSelectedId: vi.fn(),
      quickConceptSubject: "수학" as const,
      onQuickConceptCreate: vi.fn(),
      onCollapsedChange,
    };
    const { rerender } = render(<EntryListPane {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "항목 목록 접기" }));
    expect(onCollapsedChange).toHaveBeenCalledWith(true);

    rerender(<EntryListPane {...props} collapsed />);
    fireEvent.click(screen.getByRole("button", { name: "항목 목록 펼치기" }));
    expect(onCollapsedChange).toHaveBeenLastCalledWith(false);
    expect(props.setSelectedId).not.toHaveBeenCalled();
  });

  it("adjusts the entry pane width from the keyboard", () => {
    const onWidthChange = vi.fn();
    render(
      <EntryListPane
        activeSection="wrong_answer"
        loading={false}
        entries={[]}
        filtered={[]}
        selectedId={null}
        setSelectedId={vi.fn()}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
        width={300}
        onWidthChange={onWidthChange}
      />,
    );

    const separator = screen.getByRole("separator", { name: "항목 목록 너비 조절" });
    fireEvent.keyDown(separator, { key: "ArrowRight" });
    fireEvent.keyDown(separator, { key: "ArrowLeft" });
    expect(onWidthChange).toHaveBeenNthCalledWith(1, 316);
    expect(onWidthChange).toHaveBeenNthCalledWith(2, 284);
  });

  it("cleans up a pointer resize when the pointer is cancelled", () => {
    const addListener = vi.spyOn(window, "addEventListener");
    render(
      <EntryListPane
        activeSection="wrong_answer"
        loading={false}
        entries={[]}
        filtered={[]}
        selectedId={null}
        setSelectedId={vi.fn()}
        quickConceptSubject="수학"
        onQuickConceptCreate={vi.fn()}
        width={300}
        onWidthChange={vi.fn()}
      />,
    );

    fireEvent.pointerDown(screen.getByRole("separator", { name: "항목 목록 너비 조절" }), { clientX: 300 });
    const resizeOptions = addListener.mock.calls
      .filter(([type]) => type === "pointermove" || type === "pointercancel")
      .map(([, , options]) => options)
      .filter((options): options is AddEventListenerOptions => typeof options === "object" && options !== null);

    expect(resizeOptions).toHaveLength(2);
    expect(resizeOptions.every(options => options.signal?.aborted === false)).toBe(true);
    fireEvent.pointerCancel(window);

    expect(resizeOptions.every(options => options.signal?.aborted === true)).toBe(true);
  });
});

it("renders thirty entries, preserves the limit on edits and resets it on filter changes", () => {
  const entries = Array.from({ length: 300 }, (_, i) => entry(String(i), "wrong_answer", `합성 ${i}`));
  const props = { activeSection: "wrong_answer" as const, loading: false, entries, filtered: entries, selectedId: null, setSelectedId: vi.fn(), quickConceptSubject: "수학" as const, onQuickConceptCreate: vi.fn(), viewKey: "all" };
  const { container, rerender } = render(<EntryListPane {...props} />);
  expect(container.querySelectorAll(".entry-card")).toHaveLength(30);
  fireEvent.click(screen.getByRole("button", { name: "30개 더 보기" }));
  expect(container.querySelectorAll(".entry-card")).toHaveLength(60);
  rerender(<EntryListPane {...props} entries={entries.map(e => ({ ...e, memo: "edited" }))} />);
  expect(container.querySelectorAll(".entry-card")).toHaveLength(60);
  rerender(<EntryListPane {...props} viewKey="search" />);
  expect(container.querySelectorAll(".entry-card")).toHaveLength(30);
  rerender(<EntryListPane {...props} />);
  expect(container.querySelectorAll(".entry-card")).toHaveLength(30);
  rerender(<EntryListPane {...props} viewKey="search" selectedId="299" />);
  expect(container.querySelectorAll(".entry-card")).toHaveLength(300);
  rerender(<EntryListPane {...props} selectedId="299" />);
  expect(container.querySelectorAll(".entry-card")).toHaveLength(30);
  rerender(<EntryListPane {...props} selectedId={null} />);
  rerender(<EntryListPane {...props} selectedId="299" />);
  expect(container.querySelectorAll(".entry-card")).toHaveLength(300);
});

it("bounds group chips and sends part navigation through the guarded callback", () => {
  const entries = Array.from({ length: 40 }, (_, i) => entry(String(i), "problem_sheet", `파트 ${i}`, { sheetGroup: { groupId: "group", groupTitle: "합성 묶음", partTitle: `파트 ${i}`, partOrder: i } }));
  const guarded = vi.fn(); const direct = vi.fn();
  const { container } = render(<EntryListPane activeSection="problem_sheet" loading={false} entries={entries} filtered={entries} selectedId={null} setSelectedId={direct} onSelectEntry={guarded} quickConceptSubject="수학" onQuickConceptCreate={vi.fn()} />);
  expect(container.querySelectorAll(".sheet-group-part-chips button")).toHaveLength(30);
  fireEvent.click(screen.getByRole("button", { name: /^파트 0$/ }));
  expect(guarded).toHaveBeenCalledExactlyOnceWith("0");
  expect(direct).not.toHaveBeenCalled();
  expect(screen.getByText(/40개 파트/)).toBeInTheDocument();
});
