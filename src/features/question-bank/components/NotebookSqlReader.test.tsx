import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import NotebookSqlQuestionBank from "./NotebookSqlReader";

vi.mock("@tauri-apps/api/core", async importOriginal => ({
  ...await importOriginal<typeof import("@tauri-apps/api/core")>(),
  invoke: vi.fn(),
}));

const row = { entryId: "sheet", number: "1", title: "기출 시험", subject: "수학", excerpt: "함수의 값은?" };
const empty = { items: [], total: 0, counts: {}, facets: {}, revision: "1", protected: false };
const results = { ...empty, total: 1, counts: { 수학: 1 }, items: [row] };

function openBank() {
  const onOpenImport = vi.fn();
  const onPreferencesChange = vi.fn().mockResolvedValue(undefined);
  const onReview = vi.fn().mockResolvedValue(undefined);
  render(<NotebookSqlQuestionBank subject={null} hideAnswers={false} writeRevision={0}
    onOpenImport={onOpenImport} onOpenWorkspace={vi.fn()} onCounts={vi.fn()}
    onPreferencesChange={onPreferencesChange} onReview={onReview} />);
  return { onOpenImport, onPreferencesChange, onReview };
}

describe("설치 앱 문제 은행", () => {
  beforeEach(() => { vi.mocked(invoke).mockReset(); });

  it("자료가 없을 때 가져오기를 안내하고 불필요한 추출·복습·페이지 버튼을 숨긴다", async () => {
    vi.mocked(invoke).mockResolvedValue(empty);
    const { onOpenImport } = openBank();
    await screen.findByText("아직 등록된 문항이 없습니다.");
    expect(screen.queryByRole("button", { name: /개 추출|선택한 .*개 복습/ })).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "시험지 가져오기" }));
    expect(onOpenImport).toHaveBeenCalledOnce();
  });

  it("필터를 취소하면 결과를 유지하고 적용한 조건은 목록에서 해제할 수 있다", async () => {
    vi.mocked(invoke).mockImplementation(async (_, args) =>
      (args as { filters: { wrongOnly: boolean } }).filters.wrongOnly ? empty : results);
    const { onPreferencesChange } = openBank();
    await screen.findByText(row.excerpt);
    const openDialog = () => {
      fireEvent.click(screen.getByRole("button", { name: "필터" }));
      return within(screen.getByRole("dialog", { name: "문제 은행 필터" }));
    };
    const draft = openDialog();
    expect(screen.getByText(row.excerpt)).toBeVisible();
    fireEvent.change(draft.getByLabelText("정렬"), { target: { value: "difficulty" } });
    fireEvent.click(draft.getByRole("button", { name: "취소" }));
    expect(onPreferencesChange).not.toHaveBeenCalled();
    const next = openDialog();
    expect(next.getByLabelText("정렬")).toHaveValue("updated");
    fireEvent.click(next.getByLabelText("오답만"));
    fireEvent.click(next.getByRole("button", { name: "적용" }));
    await screen.findByText("조건에 맞는 문항이 없습니다.");
    fireEvent.click(screen.getByRole("button", { name: "오답 해제" }));
    await screen.findByText(row.excerpt);
    expect(onPreferencesChange).toHaveBeenLastCalledWith(expect.objectContaining({
      recentFilters: expect.objectContaining({ wrongOnly: false }),
    }));
  });

  it("한 페이지일 때 페이지 이동은 숨기고 선택한 문항만 복습으로 전달한다", async () => {
    vi.mocked(invoke).mockResolvedValue(results);
    const { onReview } = openBank();
    const checkbox = await screen.findByRole("checkbox", { name: "기출 시험 1번 복습 선택" });
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("button", { name: /선택한 0개/ })).toBeNull();
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "선택한 1개 복습" }));
    expect(onReview).toHaveBeenCalledWith([row]);
    await screen.findByText("선택한 1개 복습");
  });

  it("번호가 어긋난 단일 오답에서 원문과 해설을 보여 주고 창 포커스를 유지한다", async () => {
    const wrong = { ...row, title: "단일 오답", excerpt: "17. 다음 값을 구하시오." };
    vi.mocked(invoke).mockImplementation(async command => command === "browse_notebook_questions"
      ? { ...results, items: [wrong] }
      : { id: wrong.entryId, subject: wrong.subject, title: wrong.title,
        question: wrong.excerpt, entryKind: "wrong_answer", correctAnswer: "42",
        explanationParts: [{ id: "p", text: "검산 과정", images: [] }] });
    openBank();
    fireEvent.click(await screen.findByRole("button", { name: /1번 · 단일 오답/ }));
    const detail = within(await screen.findByRole("region", { name: "자료 상세" }));
    await detail.findByText(wrong.excerpt);
    fireEvent.click(detail.getByRole("button", { name: "정답·해설" }));
    expect(detail.getByText("검산 과정")).toBeVisible();
    fireEvent.focus(window);
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
    expect(detail.getByText("검산 과정")).toBeVisible();
  });

  it("목록의 수식을 브라우저 문제 은행과 같은 방식으로 렌더링한다", async () => {
    vi.mocked(invoke).mockResolvedValue({
      ...results, items: [{ ...row, excerpt: "값은 \\frac{1}{2}입니다. ① 1 ② 2" }],
    });
    openBank();
    await screen.findByRole("checkbox");
    expect(document.querySelector(".question-bank-list .katex")).toBeInTheDocument();
  });
});
