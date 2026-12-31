import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WrongAnswerEntry } from "../../../types";
import QuestionBankView from "./QuestionBankView";

const entry: WrongAnswerEntry = {
  id: "sheet", subject: "수학", title: "기출 시험", entryKind: "problem_sheet", question: "1. 함수의 값은?\n① 1\n② 2", questionImages: [],
  problemSource: { type: "past_exam" }, difficult: false, myAnswer: "", correctAnswer: "", explanationParts: [], memo: "", annotations: [], tags: [],
  answerKey: [{ id: "a1", questionNumber: "1", answer: "②", explanation: "풀이", importantPoints: [] }],
  questionMeta: [{ questionNumber: "1", important: false, difficultyScore: 72, classification: { unit: "함수" }, updatedAt: "2026-01-01T00:00:00.000Z" }],
  figures: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", mastered: false,
};

describe("QuestionBankView", () => {
  it("clears previous extractions and counts only questions in the selected view", () => {
    render(<QuestionBankView entries={[entry]} onOpenQuestion={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "1개 추출" }));
    expect(screen.getByRole("button", { name: "이 1개 복습 시작" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("보기 기준"), { target: { value: "important" } });
    expect(screen.getByText("문항 0개")).toBeInTheDocument();
    expect(screen.getByText("조건에 맞는 중요 문제가 없습니다.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /추출|복습 시작/ })).not.toBeInTheDocument();
  });

  it("filters projected questions and opens the exact question target", () => {
    const onOpenQuestion = vi.fn();
    render(<QuestionBankView entries={[entry]} onOpenQuestion={onOpenQuestion} />);
    expect(screen.getByRole("button", { name: "기출 시험 1번 문항 미리보기" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "필터" }));
    fireEvent.change(screen.getByLabelText("문제 은행 검색"), { target: { value: "없는 개념" } });
    expect(screen.queryByText("조건에 맞는 문항이 없습니다.")).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "필터" }));
    fireEvent.change(screen.getByLabelText("해설"), { target: { value: "missing" } });
    fireEvent.click(screen.getByRole("button", { name: "적용" }));
    expect(screen.getByRole("button", { name: "해설 없음 해제" })).toBeInTheDocument();
    expect(screen.getByText("조건에 맞는 문항이 없습니다.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "필터" }));
    fireEvent.click(screen.getByRole("button", { name: "초기화" }));
    fireEvent.click(screen.getByRole("button", { name: "적용" }));
    fireEvent.click(screen.getByRole("button", { name: "기출 시험 1번 문제 열기" }));
    expect(onOpenQuestion).toHaveBeenCalledWith(expect.objectContaining({ entryId: "sheet", questionNumber: "1" }));
  });

  it("renders 30 questions at a time, appends another 30, and resets after search", async () => {
    const manyQuestions: WrongAnswerEntry = {
      ...entry,
      id: "large-sheet",
      title: "대량 문제지",
      question: Array.from({ length: 65 }, (_, index) => `${index + 1}. 항목내용 ${index + 1}`).join("\n"),
      answerKey: Array.from({ length: 65 }, (_, index) => ({ id: `a${index + 1}`, questionNumber: String(index + 1), answer: "1", explanation: "", importantPoints: [] })),
      questionMeta: [],
    };
    const { container } = render(<QuestionBankView entries={[manyQuestions]} onOpenQuestion={vi.fn()} />);

    expect(screen.getAllByRole("button", { name: /문항 미리보기/ })).toHaveLength(30);
    fireEvent.click(screen.getByRole("button", { name: "대량 문제지 1번 문항 미리보기" }));
    fireEvent.click(screen.getByRole("button", { name: "더 보기 (30 / 65)" }));
    expect(screen.getAllByRole("button", { name: /문항 미리보기/ })).toHaveLength(60);
    expect(container.querySelector('.question-bank-card[aria-current="true"]')).toHaveTextContent("1번");

    fireEvent.change(screen.getByLabelText("문제 은행 빠른 검색"), { target: { value: "항목내용 65" } });
    await waitFor(() => expect(screen.getAllByRole("button", { name: /문항 미리보기/ })).toHaveLength(1));
    expect(screen.queryByRole("button", { name: /더 보기/ })).not.toBeInTheDocument();
  });

  it("다시 추출 button rerolls picked items and 선택 지우기 clears them", async () => {
    const multiEntry: WrongAnswerEntry = {
      ...entry,
      id: "sheet-multi",
      answerKey: [
        { id: "a1", questionNumber: "1", answer: "②", explanation: "풀이1", importantPoints: [] },
        { id: "a2", questionNumber: "2", answer: "③", explanation: "풀이2", importantPoints: [] },
        { id: "a3", questionNumber: "3", answer: "①", explanation: "풀이3", importantPoints: [] },
      ],
      questionMeta: [
        { questionNumber: "1", important: false, difficultyScore: 72, classification: { unit: "함수" }, updatedAt: "2026-01-01T00:00:00.000Z" },
        { questionNumber: "2", important: false, difficultyScore: 60, classification: { unit: "미분" }, updatedAt: "2026-01-01T00:00:00.000Z" },
        { questionNumber: "3", important: false, difficultyScore: 55, classification: { unit: "적분" }, updatedAt: "2026-01-01T00:00:00.000Z" },
      ],
    };

    render(<QuestionBankView entries={[multiEntry]} onOpenQuestion={vi.fn()} />);

    // Extract from the current results
    fireEvent.click(screen.getByRole("button", { name: "1개 추출" }));

    // Should show picked status
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "이 1개 복습 시작" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 추출" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "선택 지우기" })).toBeInTheDocument();

    // Reroll — just verify button is still there after click (different seed)
    fireEvent.click(screen.getByRole("button", { name: "다시 추출" }));
    expect(screen.getByRole("button", { name: "다시 추출" })).toBeInTheDocument();

    // Clear picked
    fireEvent.click(screen.getByRole("button", { name: "선택 지우기" }));
    expect(screen.queryByRole("button", { name: "다시 추출" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "선택 지우기" })).not.toBeInTheDocument();
  });


  it("does not persist hydrated preferences and saves a user sort change once", async () => {
    vi.useFakeTimers();
    const onPreferencesChange = vi.fn().mockResolvedValue(undefined);
    const preferences = { recentFilters: { subject: "수학" }, lastSort: "updated" as const };
    const { rerender } = render(<QuestionBankView entries={[entry]} onOpenQuestion={vi.fn()} preferences={preferences} onPreferencesChange={onPreferencesChange} />);
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(onPreferencesChange).not.toHaveBeenCalled();
    rerender(<QuestionBankView entries={[entry]} onOpenQuestion={vi.fn()} preferences={{ ...preferences, recentFilters: { ...preferences.recentFilters } }} onPreferencesChange={onPreferencesChange} />);
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(onPreferencesChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("정렬"), { target: { value: "difficulty" } });
    await act(async () => { vi.advanceTimersByTime(299); });
    expect(onPreferencesChange).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(onPreferencesChange).toHaveBeenCalledTimes(1);
    expect(onPreferencesChange).toHaveBeenCalledWith(expect.objectContaining({ lastSort: "difficulty" }));
    vi.useRealTimers();
  });

  it("flushes a pending preference change when it unmounts", async () => {
    vi.useFakeTimers();
    const onPreferencesChange = vi.fn().mockResolvedValue(undefined);
    const onRegisterPreferenceFlush = vi.fn();
    const { unmount } = render(<QuestionBankView entries={[entry]} onOpenQuestion={vi.fn()} onPreferencesChange={onPreferencesChange} onRegisterPreferenceFlush={onRegisterPreferenceFlush} />);
    fireEvent.change(screen.getByLabelText("정렬"), { target: { value: "difficulty" } });
    unmount();
    await act(async () => undefined);
    expect(onPreferencesChange).toHaveBeenCalledWith(expect.objectContaining({ lastSort: "difficulty" }));
    expect(onRegisterPreferenceFlush).toHaveBeenLastCalledWith(null);
    vi.useRealTimers();
  });

  it("reports a preference write failure after leaving the question bank", async () => {
    const onPreferencesChange = vi.fn().mockRejectedValue(new Error("disk unavailable"));
    const onPreferenceExitError = vi.fn();
    const { unmount } = render(
      <QuestionBankView entries={[entry]} onOpenQuestion={vi.fn()}
        onPreferencesChange={onPreferencesChange} onPreferenceExitError={onPreferenceExitError} />,
    );
    fireEvent.change(screen.getByLabelText("정렬"), { target: { value: "difficulty" } });
    unmount();
    await act(async () => undefined);
    expect(onPreferenceExitError).toHaveBeenCalledTimes(1);
  });

  it("shows a retry affordance when persisting preferences fails", async () => {
    vi.useFakeTimers();
    const onPreferencesChange = vi
      .fn()
      .mockRejectedValueOnce(new Error("disk unavailable"))
      .mockResolvedValueOnce(undefined);
    render(<QuestionBankView entries={[entry]} onOpenQuestion={vi.fn()} onPreferencesChange={onPreferencesChange} />);
    fireEvent.change(screen.getByLabelText("정렬"), { target: { value: "difficulty" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });

    expect(screen.getByRole("alert")).toHaveTextContent("문제 은행 설정을 저장하지 못했습니다.");
    fireEvent.click(screen.getByRole("button", { name: "다시 저장" }));
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });
    expect(onPreferencesChange).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it("keeps a failed preference when a different setting changes during the write", async () => {
    vi.useFakeTimers();
    let rejectFirst: (error: Error) => void = () => undefined;
    const onPreferencesChange = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectFirst = reject; }))
      .mockResolvedValueOnce(undefined);
    render(<QuestionBankView entries={[entry]} onOpenQuestion={vi.fn()} onPreferencesChange={onPreferencesChange} />);
    fireEvent.change(screen.getByLabelText("보기 기준"), { target: { value: "source" } });
    await act(async () => { vi.advanceTimersByTime(300); });
    fireEvent.change(screen.getByLabelText("정렬"), { target: { value: "difficulty" } });
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(onPreferencesChange).toHaveBeenCalledTimes(1);
    await act(async () => { rejectFirst(new Error("disk unavailable")); });
    expect(onPreferencesChange).toHaveBeenLastCalledWith(expect.objectContaining({
      lastViewMode: "source",
      lastSort: "difficulty",
    }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it("retries the failed preset snapshot instead of dropping it", async () => {
    vi.useFakeTimers();
    const onPreferencesChange = vi.fn().mockRejectedValueOnce(new Error("disk")).mockResolvedValueOnce(undefined);
    render(<QuestionBankView entries={[entry]} onOpenQuestion={vi.fn()} onPreferencesChange={onPreferencesChange} />);
    fireEvent.click(screen.getByRole("button", { name: "필터" }));
    fireEvent.click(screen.getByText("저장한 필터"));
    fireEvent.change(screen.getByPlaceholderText("필터 이름"), { target: { value: "함수 모음" } });
    fireEvent.click(screen.getByRole("button", { name: "현재 필터 저장" }));
    await act(async () => { vi.advanceTimersByTime(300); await Promise.resolve(); });
    expect(onPreferencesChange.mock.calls[0][0].savedPresets).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "다시 저장" }));
    await act(async () => { vi.advanceTimersByTime(300); await Promise.resolve(); });
    expect(onPreferencesChange.mock.calls[1][0].savedPresets).toHaveLength(1);
    expect(onPreferencesChange.mock.calls[1][0].savedPresets[0].name).toBe("함수 모음");
    vi.useRealTimers();
  });

  it("flushes an accepted preference before maintenance and blocks new persisted changes", async () => {
    vi.useFakeTimers();
    const onPreferencesChange = vi.fn().mockResolvedValue(undefined);
    let registration: { flush: () => Promise<void>; setMaintenanceBlocked?: (blocked: boolean) => void } | null = null;
    render(<QuestionBankView
      entries={[entry]}
      onOpenQuestion={vi.fn()}
      onPreferencesChange={onPreferencesChange}
      onRegisterPreferenceFlush={(next) => { if (next) registration = next; }}
    />);
    fireEvent.click(screen.getByRole("button", { name: "필터" }));
    fireEvent.click(screen.getByText("저장한 필터"));

    fireEvent.change(screen.getByLabelText("정렬"), { target: { value: "difficulty" } });
    await act(async () => { await registration!.flush(); });
    expect(onPreferencesChange).toHaveBeenCalledTimes(1);

    act(() => registration?.setMaintenanceBlocked?.(true));
    expect(screen.getByLabelText("정렬")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "필터" }));
    fireEvent.click(screen.getByText("저장한 필터"));
    expect(screen.getByRole("button", { name: "현재 필터 저장" })).toBeDisabled();
    expect(screen.getByLabelText("보기 기준")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("문제 은행 검색"), { target: { value: "함수" } });
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(onPreferencesChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("백업 또는 복원 중");
    vi.useRealTimers();
  });
});
