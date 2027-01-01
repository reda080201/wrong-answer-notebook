import { normalizeQuestionNumber } from "./questionNumber";
import type { SheetAnswerItem, StructuredQuestion } from "../types";

type TextQuestion = {
  questionText: string;
  contentSegments: Array<{ type: string; latex?: unknown; text?: unknown; rows?: unknown }>;
  choices: string[];
  equations?: string[];
  conditions?: string[];
};

function normalizedMath(text: string): string {
  return text.normalize("NFC")
    .replace(/\\(?:left|right)(?![a-z])|\\[()[\],!;:]|\$|\[FIGURE:[^\]]+\]/gu, "")
    .replace(/\\(?:leq?|leqslant)(?![a-z])|<=/gu, "≤")
    .replace(/\\(?:geq?|geqslant)(?![a-z])|>=/gu, "≥")
    .replace(/\\neq?(?![a-z])|!=/gu, "≠")
    .replace(/\\lt(?![a-z])/gu, "<").replace(/\\gt(?![a-z])/gu, ">")
    .replace(/−/gu, "-").replace(/\s+/gu, "")
    .replace(/([_^])\{([a-zA-Z0-9])\}/gu, "$1$2");
}

/** Compare corresponding text only. Figures, tables and extra conditions are not duplicates. */
function inconsistentMath(q: TextQuestion): boolean {
  const original = normalizedMath(q.questionText);
  const rendered = normalizedMath(q.contentSegments.map(s =>
    s.type === "equation" ? s.latex : s.type === "text" || s.type === "condition" ? s.text : "",
  ).join(""));
  if (!original || !rendered || original === rendered || !/[a-zA-Z0-9]/u.test(original)) return false;
  const skeleton = (text: string) => text.replace(/[<>≤≥=≠+\-^_]/gu, "").replace(/\d+/gu, "#");
  return skeleton(original) === skeleton(rendered);
}

// A single JSON backslash can produce a valid control character instead of LaTeX.
// Check raw strings before trimming, without changing the original text or guessing the command.
function escapedCommand(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return value.includes("\f") || value.includes("\b")
    || /\t(?:ext(?:bf|rm|it)?\s*\{|heta|imes|an|o|frac)(?![a-z])|\r(?:ight|ho|angle|oot)(?![a-z])|\n(?:eq?|ot(?:in)?|abla|u)(?![a-z])/u.test(value)
    || /\\\\(?:frac|sqrt|lim|sum|int|theta|times|begin)(?![a-z])/u.test(value);
}

function damagedQuestion(value: Partial<TextQuestion>) {
  return escapedCommand(value.questionText)
    || [value.choices, value.conditions, value.equations].some(list => Array.isArray(list) && list.some(escapedCommand))
    || (Array.isArray(value.contentSegments) && value.contentSegments.some(s =>
      escapedCommand(s?.text) || escapedCommand(s?.latex)
      || (Array.isArray(s?.rows) && s.rows.some(row => Array.isArray(row) && row.some(escapedCommand)))));
}

export function questionMathWarnings(q: TextQuestion, raw?: Partial<TextQuestion>) {
  const reasons: string[] = [];
  if (inconsistentMath(q)) reasons.push("문제 원문과 표시용 본문의 수치 또는 수식 기호가 다릅니다.");
  if (damagedQuestion(q) || (raw && damagedQuestion(raw))) reasons.push("수식 역슬래시가 손상됐을 수 있습니다. 원문과 JSON 표기를 확인하세요.");
  return reasons;
}

function byNumber(raw: unknown) {
  const map = new Map<string, Record<string, unknown>>();
  if (Array.isArray(raw)) for (const item of raw) {
    if (item && typeof item === "object") map.set(normalizeQuestionNumber(item.questionNumber), item);
  }
  return map;
}

/** Only for newly imported external questions. Do not reclassify stored records or manual edits. */
export function flagImportedMath(
  rawQuestions: unknown, rawAnswers: unknown, questions: StructuredQuestion[] | undefined, answers: SheetAnswerItem[],
) {
  if (!Array.isArray(rawQuestions) || !questions?.length) return;
  const rawByNumber = byNumber(rawQuestions), rawKeys = byNumber(rawAnswers);
  const answerByNumber = new Map(answers.map(a => [normalizeQuestionNumber(a.questionNumber), a]));
  for (const question of questions) {
    const key = normalizeQuestionNumber(question.questionNumber);
    const reasons = questionMathWarnings(question, rawByNumber.get(key));
    const answer = answerByNumber.get(key);
    if (answer && (escapedCommand(rawKeys.get(key)?.answer) || escapedCommand(answer.answer))) {
      reasons.push("정답의 수식 역슬래시가 손상됐을 수 있습니다.");
    }
    if (!reasons.length) continue;
    question.warning = appendReasons(question.warning, reasons);
    question.needsReview = true;
    question.processingStatus = "needs_review";
    if (!answer) continue;
    answer.needsReview = true;
    answer.processingStatus = "needs_review";
    answer.sourceNote = appendReasons(answer.sourceNote, reasons);
    answer.answerProvenance ??= { kind: "unverified_import", proposedAnswer: null, independent: false };
  }
}

function appendReasons(previous: string | undefined, reasons: string[]): string {
  return [previous, ...reasons.filter(reason => !previous?.includes(reason))].filter(Boolean).join("\n");
}
