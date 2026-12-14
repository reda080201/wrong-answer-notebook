import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useNotebookNavigationController } from "./useNotebookNavigationController";

describe("useNotebookNavigationController", () => {
  it("closes an active exam before changing section", async () => {
    const closeExamSession = vi.fn(async () => true);
    const setActiveSection = vi.fn();
    const setSelectedId = vi.fn();
    const setDestination = vi.fn();
    const setQuestionTarget = vi.fn();
    const setExamSaveError = vi.fn();
    const { result } = renderHook(() => useNotebookNavigationController({
      activeSection: "problem_sheet",
      examSubmitting: false,
      examSession: { entryId: "entry-1" },
      closeExamSession,
      setActiveSection,
      setSelectedId,
      setDestination,
      setQuestionTarget,
      setExamSaveError,
    }));

    await expect(result.current.requestNavigation({ section: "lecture", entryId: "entry-2" })).resolves.toBe(true);

    expect(closeExamSession).toHaveBeenCalledOnce();
    expect(setActiveSection).toHaveBeenCalledWith("lecture");
    expect(setSelectedId).toHaveBeenCalledWith("entry-2");
    expect(setDestination).toHaveBeenCalledWith("section");
  });

  it("keeps the destination if closing an active exam is declined", async () => {
    const closeExamSession = vi.fn(async () => false);
    const setDestination = vi.fn();
    const setSelectedId = vi.fn();
    const { result } = renderHook(() => useNotebookNavigationController({
      activeSection: "problem_sheet",
      examSubmitting: false,
      examSession: { entryId: "entry-1" },
      closeExamSession,
      setActiveSection: vi.fn(),
      setSelectedId,
      setDestination,
      setQuestionTarget: vi.fn(),
      setExamSaveError: vi.fn(),
    }));
    await expect(result.current.requestNavigation({ entryId: null, destination: "question_bank" })).resolves.toBe(false);
    expect(closeExamSession).toHaveBeenCalledOnce();
    expect(setDestination).not.toHaveBeenCalled();
    expect(setSelectedId).not.toHaveBeenCalled();
  });

  it("blocks navigation while an exam is submitting", async () => {
    const setExamSaveError = vi.fn();
    const { result } = renderHook(() => useNotebookNavigationController({
      activeSection: "problem_sheet",
      examSubmitting: true,
      examSession: null,
      closeExamSession: vi.fn(async () => true),
      setActiveSection: vi.fn(),
      setSelectedId: vi.fn(),
      setDestination: vi.fn(),
      setQuestionTarget: vi.fn(),
      setExamSaveError,
    }));

    await expect(result.current.requestNavigation({ section: "lecture" })).resolves.toBe(false);
    expect(setExamSaveError).toHaveBeenCalledWith("시험 제출 중에는 이동할 수 없습니다.");
  });
});
