import type { ExamSession, ReviewSession } from "../../../types";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";
import { isAnswerReadyForGrading } from "../../../utils/studyAssessment";

function localDay(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, "0")).join("-");
}

export function buildStudyStatistics(exams: ExamSession[], reviews: ReviewSession[], days: number, now = new Date()) {
  const activity = Array.from({ length: days }, (_, index) => {
    const date = new Date(now);
    date.setDate(date.getDate() - (days - index - 1));
    return { day: localDay(date), examAnswers: 0, reviewRatings: 0 };
  });
  const byDay = new Map(activity.map(day => [day.day, day]));
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const end = new Date(now);
  end.setHours(0, 0, 0, 0);
  end.setDate(end.getDate() + 1);
  const startTime = start.getTime();
  const endTime = end.getTime();
  const findDay = (timestamp: string) => {
    const time = Date.parse(timestamp);
    return time >= startTime && time < endTime ? byDay.get(localDay(new Date(time))) : undefined;
  };
  const subjects = new Map<string, { subject: string; graded: number; correct: number }>();
  const units = new Map<string, { label: string; graded: number; wrong: number }>();
  const mistakes = new Map<string, { key: string; title: string; number: string; wrong: number }>();
  const testIds = new Set<string>();
  const reviewIds = new Set<string>();
  let graded = 0;
  let correct = 0;
  let completedReviews = 0;
  for (const exam of exams) {
    if (exam.status !== "submitted" || !exam.score || testIds.has(exam.id)) continue;
    const day = findDay(exam.submittedAt ?? exam.score.scoredAt);
    if (!day) continue;
    testIds.add(exam.id);
    const questions = new Map(exam.questions.map(question => [normalizeQuestionNumber(question.questionNumber), question]));
    for (const result of exam.score.questionResults) {
      const question = questions.get(normalizeQuestionNumber(result.questionNumber));
      if (!result.hasResponse) continue;
      day.examAnswers++;
      if (!question?.correctAnswer?.trim()
          || (question.solutionAnswer?.answerProvenance && !isAnswerReadyForGrading(question.solutionAnswer))) continue;
      graded++;
      if (result.correct) correct++;
      const classification = question.questionMeta?.classification;
      const subject = classification?.subject || exam.subject || "미분류";
      const totals = subjects.get(subject) ?? { subject, graded: 0, correct: 0 };
      totals.graded++;
      if (result.correct) totals.correct++;
      subjects.set(subject, totals);
      if (classification?.unit) {
        const label = `${subject} · ${classification.unit}`;
        const unit = units.get(label) ?? { label, graded: 0, wrong: 0 };
        unit.graded++;
        if (!result.correct) unit.wrong++;
        units.set(label, unit);
      }
      if (!result.correct) {
        const number = normalizeQuestionNumber(question.sourceReference?.sourceQuestionNumber ?? question.sourceQuestionNumber ?? result.questionNumber);
        const entryId = question.sourceReference?.sourceEntryId ?? question.sourceEntryId ?? exam.entryId;
        const key = JSON.stringify([entryId, number]);
        const item = mistakes.get(key) ?? { key, title: question.sourceReference?.sourceEntryTitle || exam.title, number, wrong: 0 };
        item.wrong++;
        mistakes.set(key, item);
      }
    }
  }
  for (const review of reviews) {
    if (review.completedAt && findDay(review.completedAt)) completedReviews++;
    for (const event of review.reviewEvents) {
      const day = findDay(event.reviewedAt);
      if (!day || reviewIds.has(event.id)) continue;
      reviewIds.add(event.id);
      day.reviewRatings++;
    }
  }
  return {
    activity, graded, correct, completedReviews, submittedExams: testIds.size,
    subjects: [...subjects.values()].sort((a, b) => b.graded - a.graded || a.subject.localeCompare(b.subject, "ko")),
    units: [...units.values()].filter(unit => unit.wrong > 0).sort((a, b) => b.wrong - a.wrong || b.graded - a.graded).slice(0, 8),
    repeatedMistakes: [...mistakes.values()].filter(item => item.wrong >= 2).sort((a, b) => b.wrong - a.wrong).slice(0, 8),
  };
}
