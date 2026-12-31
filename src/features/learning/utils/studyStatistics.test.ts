import { expect, it } from "vitest";
import type { ExamSession, ReviewSession } from "../../../types";
import { scoreExamSession } from "../../exam/services/examScoring";
import { buildStudyStatistics } from "./studyStatistics";

it("counts submitted graded answers and unique review events in the selected days", () => {
  const now = new Date(2026, 5, 20, 12);
  const date = now.toISOString();
  const questions = ["1", "2", "3"].map(number => ({
    id: number, questionNumber: number, question: "문제", choices: [], figures: [], questionImages: [],
    correctAnswer: number === "1" ? "정답" : number === "3" ? "미응답 정답" : undefined,
  }));
  const exam: ExamSession = {
    id: "first", entryId: "sheet", title: "시험지", subject: "수학", status: "submitted",
    startedAt: date, updatedAt: date, submittedAt: date, currentQuestionIndex: 0, questions,
    responses: ["1", "2"].map(questionNumber => ({
      questionNumber, response: "틀린 답", scratchNote: "", markedForReview: false, updatedAt: date,
    })),
  };
  exam.score = scoreExamSession(exam, now);
  const review: ReviewSession = {
    id: "review", mode: "today", itemRefs: [], currentIndex: 0, completedItemKeys: [],
    createdAt: date, updatedAt: date, completedAt: date,
    reviewEvents: [{ id: "one-rating", reviewedAt: date, result: "good", nextDueAt: null, intervalDays: 1 }],
  };
  const old = { ...exam, id: "old", submittedAt: new Date(2026, 5, 1, 12).toISOString() };
  const stats = buildStudyStatistics([exam, { ...exam, id: "second" }, old, { ...exam, id: "draft", status: "in_progress" }], [review], 7, now);
  expect(stats.submittedExams).toBe(2);
  expect(stats.activity.at(-1)).toMatchObject({ examAnswers: 4, reviewRatings: 1 });
  expect(stats.graded).toBe(2);
  expect(stats.correct).toBe(0);
  expect(stats.repeatedMistakes).toEqual([expect.objectContaining({ number: "1", wrong: 2 })]);
  expect(stats.completedReviews).toBe(1);
});
