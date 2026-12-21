import type { SheetAnswerItem } from "../../../types";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";
import type { QuestionBlock } from "../../../utils/textLayout";

export function entryQuestionNavigation(
  questionAnchors: readonly QuestionBlock[],
  sheetAnswerKey: readonly SheetAnswerItem[],
  questionIdentifier: (question?: QuestionBlock) => string | null,
  hasStructuredQuestions: boolean,
) {
  const findQuestionTarget = (questionNumber: string) => {
    const normalized = normalizeQuestionNumber(questionNumber);
    const matches = questionAnchors.filter(
      (block) =>
        block.kind === "question" &&
        questionIdentifier(block) === normalized,
    );
    return matches.length === 1 ? matches[0] : undefined;
  };

  const answerMatchesQuestion = (item: SheetAnswerItem, question: QuestionBlock) => {
    const normalized = normalizeQuestionNumber(item.questionNumber);
    if (normalized === questionIdentifier(question)) {
      const sameNumberQuestions = questionAnchors.filter(block => questionIdentifier(block) === normalized);
      const sameNumberAnswers = sheetAnswerKey.filter(answer => normalizeQuestionNumber(answer.questionNumber) === normalized);
      return sameNumberQuestions.length === 1 && sameNumberQuestions[0] === question && sameNumberAnswers.length === 1 && sameNumberAnswers[0] === item;
    }
    // Legacy OCR imports can retain a positional label alongside the printed
    // number. Preserve both aliases until they have structured canonical data.
    if (hasStructuredQuestions) return false;
    const legacyAliases = new Set([
      normalizeQuestionNumber(String(question.numberLabel ?? "")),
      normalizeQuestionNumber(String(question.displayNumber ?? "")),
    ].filter(Boolean));
    if (!legacyAliases.has(normalized)) return false;
    const sameAliasQuestions = questionAnchors.filter(block => legacyAliases.has(questionIdentifier(block) ?? "") || legacyAliases.has(normalizeQuestionNumber(String(block.numberLabel ?? ""))));
    const sameAliasAnswers = sheetAnswerKey.filter(answer => normalizeQuestionNumber(answer.questionNumber) === normalized);
    return sameAliasQuestions.length === 1 && sameAliasQuestions[0] === question && sameAliasAnswers.length === 1 && sameAliasAnswers[0] === item;
  };

  const findAnswer = (question?: QuestionBlock) => {
    if (!question) return undefined;
    const matches = sheetAnswerKey.filter(item => answerMatchesQuestion(item, question));
    return matches.length === 1 ? matches[0] : undefined;
  };
  return { findQuestionTarget, findAnswer };
}
