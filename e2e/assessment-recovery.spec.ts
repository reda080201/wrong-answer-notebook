import { expect, test } from "@playwright/test";
import type { WrongAnswerEntry } from "../src/types";
import { openSyntheticSheet, seedBrowserStorage, syntheticLifecycleEntry } from "./fixtures/syntheticLifecycle";

test("restore an assessment and regrade separately from the original submission", async ({ page }) => {
  const meta = { questionNumber: "1", important: true, updatedAt: syntheticLifecycleEntry.updatedAt };
  const entry = {
    ...syntheticLifecycleEntry,
    questionMeta: [meta],
    assessmentAlternatives: [{
      questionId: "one",
      questionNumber: "1",
      activeId: "current",
      archived: [{ id: "archived", meta: { ...meta, important: false } }],
    }],
  } as WrongAnswerEntry;
  const now = new Date().toISOString();
  const question = syntheticLifecycleEntry.structuredQuestions[0];
  const original = {
    id: "submitted-synthetic", entryId: entry.id, title: entry.title, subject: entry.subject,
    status: "submitted", mode: "practice", startedAt: now, updatedAt: now, submittedAt: now,
    currentQuestionIndex: 0,
    questions: [{
      id: `${entry.id}-1`, questionNumber: "1", question: question.questionText, choices: question.choices,
      conditions: question.conditions, equations: question.equations, questionType: question.questionType,
      correctAnswer: "①", questionImages: [], figures: [], points: 1,
    }],
    responses: [{ questionNumber: "1", response: "②", scratchNote: "", markedForReview: false, updatedAt: now }],
    score: {
      totalQuestions: 1, answeredCount: 1, correctCount: 0, wrongCount: 1, unansweredCount: 0,
      earnedPoints: 0, maxPoints: 1, pointsComplete: true, markedForReviewCount: 0, percentCorrect: 0,
      questionResults: [{ questionNumber: "1", correct: false, hasResponse: true, markedForReview: false }], scoredAt: now,
    },
  };
  await seedBrowserStorage(page, [entry]);
  await page.goto("/");
  await page.evaluate(item => localStorage.setItem("wrong-answer-exam-sessions", JSON.stringify([item])), original);
  await page.reload();
  await openSyntheticSheet(page);
  await page.getByText("보관된 평가와 재채점", { exact: true }).click();
  await page.getByText(/보관 후보 1/).click();
  await page.getByRole("button", { name: "이 평가 복구", exact: true }).click();
  await expect(page.getByText(/평가를 복구했습니다/)).toBeVisible();
  await page.getByLabel("새 확정 정답").fill("②");
  await page.getByRole("button", { name: "이 정답 확인", exact: true }).click();
  await expect(page.getByText(/새 정답을 확정했습니다/)).toBeVisible();
  await page.getByRole("button", { name: "재채점 대상 보기" }).click();
  await page.getByRole("checkbox", { name: /0\/1 → 1\/1/ }).check();
  await page.getByRole("button", { name: "선택한 시험 재채점" }).click();
  await expect(page.getByText("선택한 시험을 재채점했습니다.", { exact: true })).toBeVisible();
  const [submissions, corrections] = await page.evaluate(() => [
    JSON.parse(localStorage.getItem("wrong-answer-exam-sessions")!),
    JSON.parse(localStorage.getItem("wrong-answer-exam-corrections")!),
  ]);
  expect(submissions[0].score.correctCount).toBe(0);
  expect(corrections).toEqual([expect.objectContaining({ sessionId: original.id, previousAnswer: "①", answer: "②" })]);
  await page.reload();
  const studyTools = page.locator(".sidebar-secondary-navigation");
  if (await studyTools.getAttribute("open") === null) await studyTools.locator("summary").click();
  await studyTools.getByRole("button", { name: "학습 통계", exact: true }).click();
  const totals = page.getByRole("dialog", { name: "학습 통계", exact: true }).locator(".study-statistics-totals");
  await expect(totals).toContainText("채점 문항 정답률100%");
  await expect(totals).toContainText("제출한 시험1회");
});
