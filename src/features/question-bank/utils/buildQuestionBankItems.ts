import { parseQuestionText, type QuestionBlock } from "../../../utils/textLayout";
import { getEntryQuestions } from "../../../utils/entryQuestions";
import { normalizeQuestionMeta, normalizeQuestionNumber } from "../../../utils/questionMeta";
import { resolveQuestionClassification } from "../../../utils/questionClassification";
import { isDueForReview, isQuestionDue } from "../../../utils/review";
import { resolveProblemSource } from "../../../utils/problemSource";
import { resolveQuestionAssets, resolveQuestionFigures } from "../../../utils/questionAssets";
import type { ResolvedEntryQuestion } from "../../../utils/entryQuestions";
import type { QuestionMeta, SheetAnswerItem, WrongAnswerEntry } from "../../../types";
import type { QuestionBankItem } from "../model/questionBankTypes";

const unique = (values: Array<string | undefined>) => [...new Set(values.filter((value): value is string => Boolean(value?.trim())).map((value) => value.trim()))];

function indexByNumber<T extends { questionNumber: string }>(rows: readonly T[]): ReadonlyMap<string, T> {
  const index = new Map<string, T>();
  for (const row of rows) {
    const number = normalizeQuestionNumber(row.questionNumber);
    if (!index.has(number)) index.set(number, row);
  }
  return index;
}

interface QuestionLookup {
  meta: ReadonlyMap<string, QuestionMeta>;
  answers: ReadonlyMap<string, SheetAnswerItem>;
}

function isWrong(entry: WrongAnswerEntry, number: string, meta?: QuestionMeta): boolean {
  return Boolean(
    entry.entryKind === "wrong_answer" ||
    meta?.mistakeAnalysis?.causes.length ||
    meta?.needsReview ||
    entry.reviewAttempts?.some((attempt) => normalizeQuestionNumber(attempt.questionNumber) === number && !attempt.correct),
  );
}

function isMastered(entry: WrongAnswerEntry, meta?: QuestionMeta): boolean {
  return meta?.review?.phase === "archived" || (!meta && entry.mastered);
}

function makeItem(entry: WrongAnswerEntry, number: string, text: string, choices: number, now: Date, lookup: QuestionLookup, source?: { page?: number }, figureIds: string[] = [], questionStatus?: ResolvedEntryQuestion["processingStatus"], questionNeedsReview = false, questionWarning?: string, question?: ResolvedEntryQuestion): QuestionBankItem {
  const key = normalizeQuestionNumber(number);
  const meta = lookup.meta.get(key);
  const answer = lookup.answers.get(key);
  const classification = resolveQuestionClassification(entry, meta);
  const resolvedAnswerType = classification.answerType ?? (choices ? "multiple_choice" : "unknown");
  const resolvedQuestion = {
    questionNumber: number,
    figureIds,
    source,
    processingStatus: questionStatus,
  } satisfies Pick<ResolvedEntryQuestion, "questionNumber" | "figureIds" | "source" | "processingStatus">;
  const assets = resolveQuestionAssets(entry, resolvedQuestion);
  const images = unique([...assets.sourceCrops.map((crop) => crop.image), ...assets.figureAssets]);
  const sourcePages = assets.sourcePages;
  const figuresNeedReview = resolveQuestionFigures(entry, resolvedQuestion).some((figure) => figure.processingStatus === "needs_review" || figure.processingStatus === "rejected" || figure.needsReview);
  const answerText = answer?.answer?.trim() || (entry.entryKind === "wrong_answer" ? entry.correctAnswer.trim() : "");
  const explanation = [answer?.explanation, answer?.strategy, ...(answer?.steps ?? []), ...(entry.entryKind === "wrong_answer" ? entry.explanationParts.map((part) => part.text) : [])]
    .filter((part): part is string => Boolean(part?.trim()))
    .join("\n")
    .trim();
  return {
    id: `${entry.id}:${normalizeQuestionNumber(number) || "entry"}`,
    entryId: entry.id,
    entryTitle: entry.title || "(제목 없음)",
    entryKind: entry.entryKind,
    questionNumber: normalizeQuestionNumber(number) || number,
    questionId: answer?.id,
    subject: classification.subject,
    questionText: text,
    presentation: question?.contentSegments?.length ? { passage: question.passage?.text, text: question.questionText, segments: question.contentSegments, choices: question.choices, figures: resolveQuestionFigures(entry, question) } : undefined,

    source: resolveProblemSource(entry.problemSource),
    classification: { ...classification, answerType: resolvedAnswerType },
    answer: answerText || undefined,
    explanation: explanation || undefined,
    questionImages: images,
    sourcePageImages: sourcePages,
    hasAnswer: Boolean(answerText),
    hasExplanation: Boolean(explanation),
    hasImages: images.length > 0 || sourcePages.length > 0,
    isWrong: isWrong(entry, normalizeQuestionNumber(number), meta),
    isImportant: meta?.important === true,
    needsReview: Boolean(meta?.needsReview || answer?.needsReview || answer?.processingStatus === "needs_review" || answer?.processingStatus === "rejected" || questionNeedsReview || questionWarning?.trim() || questionStatus === "needs_review" || questionStatus === "rejected" || figuresNeedReview),
    isMastered: isMastered(entry, meta),
    reviewDue: entry.entryKind === "wrong_answer" ? isDueForReview(entry, now) : isQuestionDue(meta?.review, now),
    reviewDueAt: (entry.entryKind === "wrong_answer" ? entry.review?.dueAt : meta?.review?.dueAt) ?? undefined,
    updatedAt: entry.updatedAt,
    lastReviewedAt: meta?.review?.lastReviewedAt ?? entry.review?.lastReviewedAt,
  };
}

export function buildQuestionBankItems(entries: WrongAnswerEntry[], now = new Date()): QuestionBankItem[] {
  return entries.flatMap((entry) => {
    if (entry.entryKind !== "problem_sheet" && (entry.entryKind !== "wrong_answer" || !entry.question.trim())) return [];
    const metadata = normalizeQuestionMeta(entry.questionMeta);
    const lookup = { meta: indexByNumber(metadata), answers: indexByNumber(entry.answerKey ?? []) };
    if (entry.entryKind === "problem_sheet") {
      return getEntryQuestions(entry)
        .map((block) => makeItem(entry, block.questionNumber, [block.questionText, ...block.choices].filter(Boolean).join("\n"), block.choices.length, now, lookup, block.source, block.figureIds, block.processingStatus, block.needsReview, block.warning, block));
    }
    const number = entry.generatedFromQuestionNumber ?? metadata[0]?.questionNumber
      ?? entry.answerKey?.[0]?.questionNumber
      ?? "1";
    const parsed = parseQuestionText(entry.question).find((block): block is QuestionBlock => block.kind === "question");
    const matches = getEntryQuestions(entry).filter((question) => normalizeQuestionNumber(question.questionNumber) === normalizeQuestionNumber(number));
    const question = matches.length === 1 ? matches[0] : undefined;
    return [makeItem(entry, number, entry.question.trim(), question?.choices.length ?? parsed?.choices.length ?? 0, now, lookup, question?.source, question?.figureIds, question?.processingStatus, question?.needsReview, question?.warning, question)];
  });
}
