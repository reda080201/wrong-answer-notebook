import type { ExamSession, WrongAnswerEntry } from "../../../types";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";
import { isAnswerReadyForGrading } from "../../../utils/studyAssessment";
import { createExamQuestionSnapshots } from "./examSession";
import { scoreExamSession } from "./examScoring";

export interface ExamCorrection {
  sessionId: string;
  submittedVersion: string;
  questionId: string;
  previousAnswer: string;
  answer: string;
  correctedAt: string;
}

export function applyExamCorrectionsToSessions(sessions: ExamSession[], corrections: ExamCorrection[]): ExamSession[] {
  if (!corrections.length) return sessions;
  const bySession = new Map<string, ExamCorrection[]>();
  for (const item of corrections) {
    const group = bySession.get(item.sessionId);
    if (group) group.push(item);
    else bySession.set(item.sessionId, [item]);
  }
  return sessions.map(session => {
    const applicable = bySession.get(session.id);
    return applicable ? applyExamCorrections(session, applicable) : session;
  });
}

export function applyExamCorrections(session: ExamSession, corrections: ExamCorrection[]): ExamSession {
  if (session.status !== "submitted" || !session.score) return session;
  const applicable = corrections.filter(item => item.sessionId === session.id && item.submittedVersion === session.updatedAt);
  if (!applicable.length) return session;
  const corrected = { ...session, questions: [...session.questions] };
  let changed = false;
  for (const item of applicable) {
    const index = corrected.questions.findIndex(question => question.id === item.questionId);
    const question = corrected.questions[index];
    if (!question || question.correctAnswer !== item.previousAnswer) continue;
    corrected.questions[index] = {
      ...question,
      correctAnswer: item.answer,
      solutionAnswer: question.solutionAnswer && { ...question.solutionAnswer, answer: item.answer },
    };
    changed = true;
  }
  return changed ? { ...corrected, score: scoreExamSession(corrected, new Date(session.score.scoredAt)) } : session;
}

export function previewExamCorrections(
  entry: WrongAnswerEntry,
  number: string,
  sessions: ExamSession[],
  corrections: ExamCorrection[],
  excluded: (item: { id: string; title: string; reason: string }) => void = () => {},
) {
  const normalized = normalizeQuestionNumber(number);
  const sources = createExamQuestionSnapshots(entry).filter(question => normalizeQuestionNumber(question.questionNumber) === normalized);
  const source = sources[0];
  if (sources.length !== 1 || !source.correctAnswer || (source.solutionAnswer?.answerProvenance && !isAnswerReadyForGrading(source.solutionAnswer))) return [];
  const answer = source.correctAnswer;
  return sessions.flatMap(original => {
    const session = applyExamCorrections(original, corrections);
    const matches = session.questions.filter(question => {
      const entryId = question.sourceReference?.sourceEntryId ?? question.sourceEntryId ?? session.entryId;
      const sourceNumber = question.sourceReference?.sourceQuestionNumber ?? question.sourceQuestionNumber ?? question.questionNumber;
      return entryId === entry.id && normalizeQuestionNumber(sourceNumber) === normalized;
    });
    if (!matches.length) return [];
    const skip = (reason: string) => {
      excluded({ id: session.id, title: session.title, reason });
      return [];
    };
    const question = matches[0];
    if (original.status !== "submitted" || !original.score) return skip("제출된 성적이 없습니다.");
    if (!original.updatedAt?.trim()) return skip("제출 기록의 버전을 확인할 수 없습니다.");
    if (matches.length !== 1 || session.questions.filter(item => item.id === question.id || item.questionNumber === question.questionNumber).length !== 1) {
      return skip("시험에서 원본 문항 연결이 중복됩니다.");
    }
    if (!question.correctAnswer) return skip("기존 채점 정답이 비어 있습니다.");
    if (question.correctAnswer === answer) return skip("현재 채점 정답과 같습니다.");
    if (JSON.stringify([question.question, question.choices, question.section, question.conditions, question.equations, question.passage]) !==
      JSON.stringify([source.question, source.choices, source.section, source.conditions, source.equations, source.passage])) {
      return skip("원본 문항의 본문이나 보기가 제출 당시와 다릅니다.");
    }
    const correction: ExamCorrection = {
      sessionId: session.id,
      submittedVersion: original.updatedAt,
      questionId: question.id,
      previousAnswer: question.correctAnswer,
      answer,
      correctedAt: new Date().toISOString(),
    };
    return [{ correction, title: session.title, before: session.score!, after: applyExamCorrections(session, [correction]).score! }];
  });
}
