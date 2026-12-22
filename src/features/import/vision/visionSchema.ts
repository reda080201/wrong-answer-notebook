import schema from "../../../../tools/diagram_pipeline/vision-v1.schema.json";
import schemaV2 from "../../../../tools/diagram_pipeline/vision-v2.schema.json";
import type { StudyAssessment } from "../../../models/studyAssessment";
import { check, fail, validateStudyAssessment, type Rule } from "./studyAssessmentValidation";
export { validateStudyAssessment, validateAssessmentStage } from "./studyAssessmentValidation";

export const ANSWER_EXPOSURE_WARNING = "ANSWER_VISIBLE_ON_PROBLEM_PAGE";

export interface VisionRect { x: number; y: number; width: number; height: number; }
export interface VisionSourceRef { sourceKey: string; page: number; questionRect?: VisionRect; }
export interface VisionQuestion {
  rejectedNotes?: string[];
  studyAssessment?: StudyAssessment;
  questionKey: string; questionNumber: string | null; source: VisionSourceRef; sourceRefs?: VisionSourceRef[];
  questionText: string; contentSegments: Array<Record<string, unknown> & { id: string; type: string; figureKey?: string }>;
  choices: string[]; figureKeys: string[]; extractedAnswer?: string; explanationDraft?: string; uncertainties: Array<{ field: string; reason: string; severity: string }>;
}
export interface VisionFigure {
  figureKey: string; entryKey: string; questionKey: string;
  source: { sourceKey: string; page: number; rect: VisionRect };
  figureType: string; strategyHint: string; observed: Record<string, unknown>;
  proposedSpec: Record<string, unknown> | null; uncertainties: unknown[]; needsReview: boolean;
}
export interface VisionAnalysis {
  schemaVersion: "wrong-answer-notebook-vision-v1" | "wrong-answer-notebook-vision-v2";
  document: { title: string; subject: string; materialKind: string; pageCount?: number };
  sources: Array<{ sourceKey: string; pageCount?: number }>;
  entries: Array<{ entryKey: string; title: string; subject: string; questions: VisionQuestion[]; rejectedNotes?: string[]; importantNotes?: string[] }>;
  figures: VisionFigure[];
  audit: { expectedQuestionNumbers?: string[]; detectedQuestionNumbers: string[]; missingQuestionNumbers: string[]; uncertainQuestionNumbers: string[]; warnings: string[] };
}
/** JSON.parse alone silently overwrites duplicate object keys. Parse the bounded grammar first. */
export function strictJson(text: string): unknown {
  let i = 0;
  const space = () => { while (/[ \t\r\n]/.test(text[i] ?? "") && i < text.length) i++; };
  const string = (): string => {
    const start = i++;
    while (i < text.length) { if (text[i] === "\\") { i += 2; continue; } if (text[i++] === '"') return JSON.parse(text.slice(start, i)) as string; }
    return fail("$", "unterminated string");
  };
  const parse = (depth: number): unknown => {
    if (depth > 40) fail("$", "nesting limit");
    space();
    if (text[i] === '"') return string();
    if (text[i] === "{") {
      i++; space(); const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      if (text[i] === "}") { i++; return result; }
      while (i < text.length) {
        space(); if (text[i] !== '"') fail("$", "object key expected");
        const key = string(); if (Object.hasOwn(result, key)) fail(`$.${key}`, "duplicate JSON key");
        space(); if (text[i++] !== ":") fail("$", "colon expected");
        result[key] = parse(depth + 1); space(); const next = text[i++];
        if (next === "}") return result; if (next !== ",") fail("$", "comma expected");
      }
    } else if (text[i] === "[") {
      i++; space(); const result: unknown[] = [];
      if (text[i] === "]") { i++; return result; }
      while (i < text.length) { result.push(parse(depth + 1)); space(); const next = text[i++]; if (next === "]") return result; if (next !== ",") fail("$", "comma expected"); }
    } else {
      const token = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
      if (!token) return fail("$", "invalid JSON token");
      i += token[0].length; return JSON.parse(token[0]) as unknown;
    }
    return fail("$", "incomplete JSON");
  };
  const value = parse(0); space(); if (i !== text.length) fail("$", "trailing data"); return value;
}
export function parseVisionAnalysis(text: string): VisionAnalysis {
  if (new TextEncoder().encode(text).length > 20 * 1024 * 1024) fail("$", "analysis byte limit");
  const raw = strictJson(text.replace(/^\uFEFF/, ""));
  const version = raw && typeof raw === "object" ? (raw as Record<string, unknown>).schemaVersion : undefined;
  check(raw, (version === "wrong-answer-notebook-vision-v2" ? schemaV2 : schema) as unknown as Rule);
  const value = raw as VisionAnalysis;
  const unique = (keys: string[], path: string) => { if (new Set(keys).size !== keys.length) fail(path, "duplicate identity"); };
  unique(value.sources.map(s => s.sourceKey), "$.sources"); unique(value.entries.map(e => e.entryKey), "$.entries");
  const sources = new Map(value.sources.map(s => [s.sourceKey, s]));
  const questions = new Map<string, VisionQuestion>();
  const scoped = (...parts: string[]) => JSON.stringify(parts);
  for (const entry of value.entries) {
    unique(entry.questions.map(q => q.questionKey), "$.questions");
    for (const q of entry.questions) {
      unique(q.contentSegments.map(s => s.id), "$.contentSegments");
      questions.set(scoped(entry.entryKey, q.questionKey), q);
    }
  }
  const figures = new Map<string, VisionFigure>();
  for (const figure of value.figures) {
    const key = scoped(figure.entryKey, figure.questionKey, figure.figureKey);
    if (figures.has(key) || !questions.has(scoped(figure.entryKey, figure.questionKey))) fail("$.figures", "duplicate or missing owner");
    figures.set(key, figure);
  }
  const source = (ref: VisionSourceRef) => { const bound = sources.get(ref.sourceKey); if (!bound || ref.page > (bound.pageCount ?? 10000)) fail("$.source", "unknown source or page out of range"); };
  for (const entry of value.entries) for (const q of entry.questions) {
    if (q.studyAssessment) {
      validateStudyAssessment(q.studyAssessment);
      const answerSource = q.studyAssessment.sourceAnswer;
      if (answerSource.sourceKey !== undefined) source({ sourceKey: answerSource.sourceKey, page: answerSource.page! });
    }
    const own = value.figures.filter(f => f.entryKey === entry.entryKey && f.questionKey === q.questionKey).map(f => f.figureKey).sort();
    const refs = [...q.contentSegments.filter(s => s.type === "figure").map(s => s.figureKey!), ...q.choices.flatMap(c => [...c.matchAll(/\[FIGURE:([^\]]+)\]/g)].map(m => m[1]))];
    const same = (keys: string[]) => JSON.stringify([...new Set(keys)].sort()) === JSON.stringify(own);
    if (!same(refs) || !same(q.figureKeys)) fail("$.questions", "missing, foreign or unplaced figure reference");
    [q.source, ...(q.sourceRefs ?? [])].forEach(source);
  }
  value.figures.forEach(f => source(f.source));
  return value;
}
