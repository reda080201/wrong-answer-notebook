import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LibraryFolder, WrongAnswerEntry } from "../../../types";
import LibraryExplorer from "./LibraryExplorer";

const folders: LibraryFolder[] = [{ id: "math", name: "수학 폴더", sortOrder: 0, createdAt: "2026-01-01", updatedAt: "2026-01-01" }];
const entry = (id: string, title: string, partial: Partial<WrongAnswerEntry> = {}): WrongAnswerEntry => ({ id, title, subject: "수학", question: "문제", questionImages: [], entryKind: "problem_sheet", difficult: false, myAnswer: "", correctAnswer: "", explanationParts: [], memo: "", annotations: [], tags: [], createdAt: "2026-01-01", updatedAt: "2026-01-02", mastered: false, ...partial });

function props(entries: WrongAnswerEntry[] = [entry("one", "미분", { resourceClassification: { subject: "수학", course: "수학 II", unit: "미분", resourceType: "nset" } })]) {
  return { folders, entries, onOpenEntry: vi.fn(), onCreateFolder: vi.fn(), onRenameFolder: vi.fn(), onMoveFolder: vi.fn(), onMoveEntries: vi.fn(), onDeleteFolder: vi.fn() };
}

describe("LibraryExplorer", () => {
  it("counts a standalone wrong answer even when its stored answer key is empty", () => {
    const note = entry("note", "단일 오답", { entryKind: "wrong_answer", answerKey: [] });
    const projection = { ...note, libraryQuestionCount: 0 };
    render(<LibraryExplorer {...props([projection])} />);
    expect(screen.getByText("1문항")).toBeInTheDocument();
  });

  it("keeps the root uncluttered with no empty navigation groups", () => {
    render(<LibraryExplorer {...props([])} folders={[]} />);
    expect(screen.getAllByRole("heading", { name: "보관함" })).toHaveLength(1);
    expect(screen.queryByRole("navigation", { name: "보관함 경로" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "과목" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "사용자 폴더" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "새 폴더" })).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("이 위치에 표시할 자료가 없습니다.");
  });

  it("sorts by the displayed ordering and clears search without leaving a folder", () => {
    render(<LibraryExplorer {...props([
      entry("a", "과학", { folderId: "math" }),
      entry("b", "함수", { folderId: "math", updatedAt: "2026-02-01" }),
      entry("c", "미분"),
    ])} />);
    fireEvent.click(screen.getByRole("button", { name: "수학 폴더" }));
    const list = within(screen.getByRole("region", { name: "자료 목록" }));
    expect(list.getAllByRole("button")[0]).toHaveTextContent("함수");
    fireEvent.change(screen.getByRole("combobox", { name: "정렬" }), { target: { value: "name" } });
    expect(list.getAllByRole("button")[0]).toHaveTextContent("과학");
    const search = screen.getByRole("searchbox", { name: "보관함 검색" });
    fireEvent.change(search, { target: { value: "미분" } });
    expect(list.getByRole("status")).toHaveTextContent("검색 조건에 맞는 자료가 없습니다.");
    fireEvent.click(screen.getByRole("button", { name: "검색어 지우기" }));
    expect(search).toHaveValue("");
    expect(list.getAllByRole("button")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /전체 자료/ }));
    expect(list.getAllByRole("button")).toHaveLength(3);
  });

  it("returns to the list when leaving the unit home via the breadcrumb", () => {
    render(<LibraryExplorer {...props()} navigation={{ subject: "수학", course: "수학 II", unit: "미분" }} />);
    expect(screen.getByRole("region", { name: "미분 단원 홈" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "보관함" }));
    expect(screen.getByRole("heading", { name: "최근 자료" })).toBeVisible();
    expect(screen.getByRole("region", { name: "자료 목록" })).toBeVisible();
  });

  it("navigates subject, course, unit and resource group as lists", () => {
    render(<LibraryExplorer {...props()} />);
    fireEvent.click(screen.getByRole("navigation", { name: "과목 목록" }).querySelector("button")!);
    fireEvent.click(screen.getByRole("button", { name: /수학 II/ }));
    fireEvent.click(screen.getByRole("button", { name: /^미분\s*1개 자료$/ }));
    fireEvent.click(screen.getByRole("button", { name: "전체 자료 보기" }));
    expect(screen.getByRole("button", { name: /미분.*N제/ })).toBeInTheDocument();
  });

  it("keeps metadata-free legacy entries visible as unclassified", () => {
    render(<LibraryExplorer {...props([entry("legacy", "옛 자료", { resourceClassification: undefined })])} />);
    expect(screen.getByText("옛 자료")).toBeInTheDocument();
    expect(screen.getByText("미분류")).toBeInTheDocument();
  });

  it("preserves folder navigation and actions", () => {
    const handlers = props();
    render(<LibraryExplorer {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: "수학 폴더" }));
    expect(screen.getByText("단원 탐색으로 돌아가기")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "새 폴더" }));
    expect(handlers.onCreateFolder).toHaveBeenCalledWith("math");
  });

  it("returns to the library when the active folder is removed", () => {
    const handlers = props();
    const { rerender } = render(<LibraryExplorer {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: "수학 폴더" }));
    rerender(<LibraryExplorer {...handlers} folders={[]} />);
    expect(screen.queryByText("단원 탐색으로 돌아가기")).not.toBeInTheDocument();
    expect(screen.getByText("미분")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "새 폴더" }));
    expect(handlers.onCreateFolder).toHaveBeenCalledWith(undefined);
  });

  it("renders file mode and persists favorite without opening the entry", async () => {
    const handlers = { ...props(), onUpdateEntries: vi.fn().mockResolvedValue(undefined) };
    render(<LibraryExplorer {...handlers} preferences={{ separateMockExams: false, defaultUnitView: "home", listDensity: "standard", showUserFolders: true, displayMode: "file" }} />);
    expect(screen.getByText("미분").closest(".library-file-open")).toHaveAttribute("title", "미분");
    fireEvent.click(screen.getByRole("button", { name: "즐겨찾기에 추가" }));
    expect(handlers.onOpenEntry).not.toHaveBeenCalled();
    await waitFor(() => expect(handlers.onUpdateEntries).toHaveBeenCalledWith(["one"], { libraryFavorite: true }));
  });

  it("persists removing a favorite and keeps the row closed when secondary controls are used", async () => {
    const handlers = { ...props([entry("one", "미분", { libraryFavorite: true })]), onUpdateEntries: vi.fn().mockResolvedValue(undefined) };
    render(<LibraryExplorer {...handlers} preferences={{ separateMockExams: false, defaultUnitView: "home", listDensity: "standard", showUserFolders: true, displayMode: "file" }} />);
    fireEvent.click(screen.getByRole("button", { name: "즐겨찾기에서 제거" }));
    await waitFor(() => expect(handlers.onUpdateEntries).toHaveBeenCalledWith(["one"], { libraryFavorite: false }));
    fireEvent.click(screen.getByRole("button", { name: "미분 더보기" }));
    expect(screen.getByRole("menu")).toBeVisible();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(handlers.onOpenEntry).not.toHaveBeenCalled();
  });

  it("does not leave an optimistic favorite state after a failed patch", async () => {
    const handlers = { ...props(), onUpdateEntries: vi.fn().mockRejectedValue(new Error("save failed")) };
    render(<LibraryExplorer {...handlers} preferences={{ separateMockExams: false, defaultUnitView: "home", listDensity: "standard", showUserFolders: true, displayMode: "file" }} />);
    fireEvent.click(screen.getByRole("button", { name: "즐겨찾기에 추가" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("저장하지 못했습니다"));
    expect(screen.getByRole("button", { name: "즐겨찾기에 추가" })).toHaveAttribute("aria-pressed", "false");
    expect(handlers.onOpenEntry).not.toHaveBeenCalled();
  });

  it("defaults to standard mode for legacy preferences", () => {
    render(<LibraryExplorer {...props()} preferences={{ separateMockExams: false, defaultUnitView: "home", listDensity: "standard", showUserFolders: true }} />);
    expect(screen.queryByRole("button", { name: "즐겨찾기에 추가" })).not.toBeInTheDocument();
  });

  it("persists the selected unit and section through the navigation callback", () => {
    const handlers = { ...props(), onNavigationChange: vi.fn() };
    render(<LibraryExplorer {...handlers} navigation={{ subject: "수학", course: "수학 II" }} />);
    fireEvent.click(screen.getByRole("button", { name: /^미분\s*1개 자료$/ }));
    expect(handlers.onNavigationChange).toHaveBeenLastCalledWith({
      subject: "수학",
      course: "수학 II",
      unit: "미분",
      group: "all",
    });
  });
});
