import { snapshotQuestionMeta } from "../../exam/services/examSession";
import { isAnswerReadyForGrading } from "../../../utils/studyAssessment";
import { confirmedQuestionHotspots, solutionFigures } from "../../solutions/solutionModel";
import { getEntryQuestions } from "../../../utils/entryQuestions";
import { createExamQuestionSnapshots } from "../../exam/services/examSession";
import { v4 as uuidv4 } from "uuid";
import type { ExamBlueprint, ExamGenerationReport, ExamQuestionSnapshot, GeneratedExam, GeneratedExamPreset, GeneratedExamQuestion, QuestionMeta, WrongAnswerEntry } from "../../../types";
import { normalizeQuestionMeta, normalizeQuestionNumber } from "../../../utils/questionMeta";
import { parseQuestionText, type QuestionBlock } from "../../../utils/textLayout";
import { resolveQuestionDifficultyScore } from "../../../utils/difficulty";
import { createQuestionSource, migrateQuestionSource } from "./questionSource";
import type { QuestionSourceReference } from "../../../types";

export interface ExamBuilderFilters {
  entryIds?: string[];
  subject?: string;
  units?: string[];
  tags?: string[];
  importantOnly?: boolean;
  wrongOnly?: boolean;
  dueOnly?: boolean;
  excludeNeedsReview?: boolean;
  requireAnswers?: boolean;
  requireExplanations?: boolean;
  excludeRecentDays?: number;
  maxPerSource?: number;
  similarity?: "strict" | "some" | "unlimited";
}

export interface GenerateExamInput {
  entries: WrongAnswerEntry[];
  title: string;
  preset: GeneratedExamPreset;
  blueprint: ExamBlueprint;
  seed: string;
  filters?: ExamBuilderFilters;
  lockedQuestions?: GeneratedExamQuestion[];
  now?: Date;
}

export interface ExamCandidate {
  entry: WrongAnswerEntry;
  number: string;
  meta?: QuestionMeta;
  snapshot: ExamQuestionSnapshot;
  difficulty: number;
  difficultyRated?: boolean;
  importance: number;
  importanceRated?: boolean;
  quality: number;
  weakness: number;
  hash: string;
}

type BuilderQuestion = Pick<QuestionBlock, "numberLabel" | "displayNumber" | "body"> & {
  choices: string[];
  choiceText: string[];
};

function builderQuestions(entry: WrongAnswerEntry): BuilderQuestion[] {
  const legacy = parseQuestionText(entry.question)
    .filter((item): item is QuestionBlock => item.kind === "question")
    .map(item => ({
      numberLabel: item.numberLabel, displayNumber: item.displayNumber, body: item.body,
      choices: item.choices.map(choice => `${choice.marker} ${choice.text}`),
      choiceText: item.choices.map(choice => choice.text),
    }));
  if (!entry.structuredQuestions?.length) return legacy;
  const structured = entry.structuredQuestions.map(question => ({
    numberLabel: question.questionNumber,
    displayNumber: Number(question.questionNumber),
    body: question.questionText,
    choices: question.choices,
    choiceText: question.choices.map(text => text.replace(/^\s*(?:[①②③④⑤⑥⑦⑧⑨⑩]|\(\d+\))\s*/, "")),
  }));
  const structuredNumbers = new Set(structured.map(question => normalizeQuestionNumber(question.numberLabel)));
  return [...structured, ...legacy.filter(question => !structuredNumbers.has(normalizeQuestionNumber(question.numberLabel)))];
}

type RankedCandidate = Pick<ExamCandidate, "number" | "difficulty" | "difficultyRated" | "importance" | "importanceRated" | "quality" | "weakness" | "hash"> & {
  important?: boolean;
  source: QuestionSourceReference;
};

export function rankableExamCandidate(candidate: ExamCandidate): RankedCandidate {
  const { number, difficulty, difficultyRated, importance, importanceRated, quality, weakness, hash } = candidate;
  return { number, difficulty, difficultyRated, importance, importanceRated, quality, weakness, hash,
    important: candidate.meta?.important, source: createQuestionSource(candidate.entry, number, candidate.snapshot) };
}

const clamp = (value: number) => Math.max(0, Math.min(100, Math.round(value)));

function stringHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(36);
}

function seeded(seed: string) {
  let state = Number.parseInt(stringHash(seed), 36) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function questionQualityScore(entry: WrongAnswerEntry, number: string, meta?: QuestionMeta): number {
  const answer = entry.answerKey?.find((item) => normalizeQuestionNumber(item.questionNumber) === number);
  if (meta?.rating?.userQualityScore !== undefined) return clamp(meta.rating.userQualityScore);
  if (meta?.rating?.qualityScore !== undefined) return clamp(meta.rating.qualityScore);
  let score = 35;
  if (entry.question.trim()) score += 15;
  if (answer?.answer.trim()) score += 15;
  if (answer?.explanation.trim()) score += 12;
  if (!answer?.needsReview && !meta?.needsReview) score += 10;
  if ((entry.figures ?? []).filter((figure) => normalizeQuestionNumber(figure.questionNumber) === number).every((figure) => !figure.needsReview)) score += 6;
  if (meta?.important) score += 5;
  if (entry.importAudit?.missingQuestionNumbers?.length) score -= 15;
  return clamp(score);
}

function snapshot(entry: WrongAnswerEntry, block: BuilderQuestion, number: string, snapshots: ExamQuestionSnapshot[]): ExamQuestionSnapshot {
  const answer = entry.answerKey?.find((item) => normalizeQuestionNumber(item.questionNumber) === number);
  const matched = getEntryQuestions(entry).filter(question => normalizeQuestionNumber(question.questionNumber) === number);
  const hotspots = matched.length === 1 ? confirmedQuestionHotspots(entry, matched[0]) : [];
  const structuredMatches = (entry.structuredQuestions ?? []).filter((item) => normalizeQuestionNumber(item.questionNumber) === number);
  const structuredSource = structuredMatches.length === 1 ? structuredMatches[0]?.source : undefined;
  const canonicalMatches = snapshots.filter(question => normalizeQuestionNumber(question.questionNumber) === number);
  const canonical = canonicalMatches.length === 1 ? canonicalMatches[0] : undefined;
  const sourcePages = entry.sourcePageImages ?? [];
  const linkedSourcePageImages = [...new Set((entry.questionSourceCrops ?? [])
    .filter((crop) => normalizeQuestionNumber(crop.questionNumber) === number)
    .flatMap((crop) => {
      const explicitName = crop.sourcePageImage && sourcePages.includes(crop.sourcePageImage) ? [crop.sourcePageImage] : [];
      const explicitPage = Number.isInteger(crop.page) && (crop.page ?? 0) > 0 && (crop.page ?? 0) <= sourcePages.length
        ? [sourcePages[(crop.page ?? 1) - 1]]
        : [];
      return [...explicitName, ...explicitPage].filter((filename): filename is string => Boolean(filename));
    }))];
  return {
    questionSolutionHotspots: hotspots.map(hotspot => ({ ...hotspot, questionKey: `${entry.id}-${number}` })),
    questionMeta: snapshotQuestionMeta(entry, number),
    solutionAnswer: answer ? structuredClone(answer) : undefined,
    solutionFigures: solutionFigures(answer, entry.figures ?? []),
    id: `${entry.id}-${number}`,
    questionNumber: String(block.numberLabel ?? block.displayNumber),
    question: block.body,
    choices: block.choices,
    questionImages: [],
    figures: (entry.figures ?? []).filter((figure) => normalizeQuestionNumber(figure.questionNumber) === number),
    contentSegments: Object.entries(entry.questionContentSegments ?? {}).find(([key]) => normalizeQuestionNumber(key) === number)?.[1],
    source: structuredSource ? structuredClone(structuredSource) : undefined,
    correctAnswer: isAnswerReadyForGrading(answer) ? answer?.answer : undefined,
    explanation: answer?.explanation,
    ...structuredClone(canonical ?? {}),
    // source.page is an index in the complete original asset list.
    sourcePageImages: structuredClone(sourcePages),
    linkedSourcePageImages,
    // A complete new snapshot distinguishes "no shared passage" from an
    // older snapshot whose shared content has never been captured.
    passage: canonical ? canonical.passage ?? "" : undefined,
    stimulusGroupId: canonical ? canonical.stimulusGroupId ? `${entry.id}:${canonical.stimulusGroupId}` : "" : undefined,
    ...(!canonical ? { needsReview: true, warning: "문항 연결이 유일하지 않아 원본 확인이 필요합니다." } : {}),
  };
}

export function collectExamCandidates(entries: WrongAnswerEntry[], filters: ExamBuilderFilters, now = new Date(), includeSnapshots = true): ExamCandidate[] {
  const cutoff = filters.excludeRecentDays ? now.getTime() - filters.excludeRecentDays * 86_400_000 : 0;
  const candidates: ExamCandidate[] = [];
  for (const entry of entries.filter((item) => item.entryKind === "problem_sheet").filter((item) => !filters.entryIds?.length || filters.entryIds.includes(item.id)).filter((item) => !filters.subject || item.subject === filters.subject)) {
    const snapshots = includeSnapshots ? createExamQuestionSnapshots(entry) : [];
    const questionMeta = normalizeQuestionMeta(entry.questionMeta);
    for (const block of builderQuestions(entry)) {
      const number = normalizeQuestionNumber(String(block.numberLabel ?? block.displayNumber));
      const meta = questionMeta.find((item) => normalizeQuestionNumber(item.questionNumber) === number);
      const answer = entry.answerKey?.find((item) => normalizeQuestionNumber(item.questionNumber) === number);
      const concepts = answer?.concepts ?? entry.concepts ?? entry.tags;
      if (filters.units?.length && !filters.units.some((unit) => concepts.includes(unit))) continue;
      if (filters.tags?.length && !filters.tags.some((tag) => entry.tags.includes(tag) || concepts.includes(tag))) continue;
      if (filters.importantOnly && !meta?.important) continue;
      if (filters.wrongOnly && !(meta?.review?.lapseCount || meta?.needsReview || answer?.needsReview)) continue;
      if (filters.dueOnly && !meta?.review?.dueAt) continue;
      if (filters.excludeNeedsReview && (meta?.needsReview || answer?.needsReview)) continue;
      if (filters.requireAnswers && !answer?.answer.trim()) continue;
      if (filters.requireExplanations && !answer?.explanation.trim()) continue;
      if (cutoff && meta?.review?.lastReviewedAt && Date.parse(meta.review.lastReviewedAt) > cutoff) continue;
      const ratedDifficulty = resolveQuestionDifficultyScore(entry.questionMeta, entry.answerKey, block);
      const difficulty = ratedDifficulty ?? 50;
      const importance = clamp(meta?.rating?.importanceScore ?? (meta?.important ? 85 : 45));
      const quality = questionQualityScore(entry, number, meta);
      const weakness = clamp((meta?.review?.lapseCount ?? 0) * 15 + (meta?.needsReview ? 25 : 0) + (entry.difficult ? 15 : 0));
      const question = includeSnapshots ? snapshot(entry, block, number, snapshots) : {
        id: `${entry.id}-${number}`, questionNumber: number, question: block.body,
        choices: block.choices, questionImages: [], figures: [],
      };
      candidates.push({ entry, number, meta, snapshot: question, difficulty, difficultyRated: ratedDifficulty !== undefined, importance, importanceRated: meta?.rating?.importanceScore !== undefined, quality, weakness, hash: stringHash(`${block.body}\n${block.choiceText.join("|")}`) });
    }
  }
  return candidates;
}

function score(candidate: RankedCandidate, preset: GeneratedExamPreset, target?: { min?: number; max?: number }): number {
  const targetDifficulty = target?.min !== undefined && target?.max !== undefined ? 100 - Math.abs((target.min + target.max) / 2 - candidate.difficulty) : 50;
  const reviewNeed = candidate.weakness;
  if (preset === "hard") return candidate.difficulty * .5 + candidate.quality * .3 + candidate.importance * .2;
  if (preset === "important") return candidate.importance * .45 + candidate.quality * .3 + reviewNeed * .25;
  if (preset === "quality") return candidate.quality * .6 + candidate.importance * .15 + targetDifficulty * .25;
  if (preset === "weakness" || preset === "wrong_retry") return candidate.weakness * .45 + reviewNeed * .25 + candidate.quality * .2 + candidate.importance * .1;
  return candidate.quality * .3 + candidate.importance * .2 + targetDifficulty * .35 + reviewNeed * .15;
}

export function generateExam(input: GenerateExamInput): GeneratedExam {
  const full = collectExamCandidates(input.entries, input.filters ?? {}, input.now ?? new Date());
  const snapshots = new Map<RankedCandidate, ExamQuestionSnapshot>();
  for (const candidate of full) snapshots.set(rankableExamCandidate(candidate), candidate.snapshot);
  const result = planExam(input, [...snapshots.keys()]);
  return { ...result.exam, questions: [...result.exam.questions, ...result.picks.map(pick => ({
    ...pick.question, snapshot: structuredClone(snapshots.get(pick.candidate)!),
  }))] };
}

export function planExam(input: Omit<GenerateExamInput, "entries"> & { entries?: WrongAnswerEntry[] }, candidates: RankedCandidate[]) {
  const now = input.now ?? new Date();
  const filters = input.filters ?? {};
  const excludedCounts: Record<string, number> = {};
  const entries = input.entries ?? [];
  const rng = seeded(input.seed);
  const maxPerSource = filters.maxPerSource ?? Math.max(1, Math.ceil(input.blueprint.totalQuestions * .3));
  const selected: GeneratedExamQuestion[] = [...(input.lockedQuestions ?? [])].slice(0, input.blueprint.totalQuestions).map((question, index) => {
    if (question.source?.sourceEntryId) return { ...migrateQuestionSource(question, entries), position: index + 1, locked: true };
    const legacyEntry = entries.find((entry) => entry.id === question.sourceEntryId);
    const number = question.sourceQuestionNumber ?? question.snapshot.questionNumber;
    return { ...question, position: index + 1, locked: true, source: legacyEntry ? createQuestionSource(legacyEntry, number, question.snapshot) : { sourceEntryId: question.sourceEntryId ?? "", sourceEntryTitle: "출처 미확인", sourceQuestionNumber: number, sourceStatus: question.sourceEntryId ? "snapshot_only" : "unknown" } };
  });
  const sourceOf = (item: GeneratedExamQuestion) => item.source ?? { sourceEntryId: item.sourceEntryId ?? "", sourceQuestionNumber: item.sourceQuestionNumber ?? item.snapshot.questionNumber, sourceEntryTitle: "출처 미확인" };
  const used = new Set(selected.map((item) => `${sourceOf(item).sourceEntryId}:${normalizeQuestionNumber(sourceOf(item).sourceQuestionNumber)}`));
  const hashes = new Set(selected.map((item) => stringHash(`${item.snapshot.question}\n${item.snapshot.choices.join("|")}`)));
  const sourceCounts = new Map<string, number>();
  for (const item of selected) { const source = sourceOf(item); sourceCounts.set(source.sourceEntryId, (sourceCounts.get(source.sourceEntryId) ?? 0) + 1); }
  const relaxedConstraints: string[] = [];
  const picks: { candidate: RankedCandidate; question: Omit<GeneratedExamQuestion, "snapshot"> }[] = [];
  const sourceKey = (candidate: RankedCandidate) => `${candidate.source.sourceEntryId}:${candidate.number}`;
  for (let position = selected.length; position < input.blueprint.totalQuestions; position += 1) {
    const slot = input.blueprint.slots[position];
    let pool = candidates.filter((candidate) => !used.has(sourceKey(candidate)) && (filters.similarity === "unlimited" || !hashes.has(candidate.hash)) && (sourceCounts.get(candidate.source.sourceEntryId) ?? 0) < maxPerSource);
    if (!pool.length) {
      pool = candidates.filter((candidate) => !used.has(sourceKey(candidate)) && (filters.similarity === "unlimited" || !hashes.has(candidate.hash)));
      if (pool.length) relaxedConstraints.push(`${position + 1}번 슬롯에서 출처 분산 제한을 완화했습니다.`);
    }
    if (!pool.length) { excludedCounts.insufficient = (excludedCounts.insufficient ?? 0) + 1; continue; }
    const ranked = pool.map((candidate) => ({ candidate, score: score(candidate, input.preset, { min: slot?.targetDifficultyMin, max: slot?.targetDifficultyMax }) + rng() * .01 })).sort((a, b) => b.score - a.score);
    const pick = ranked[0];
    const reasons = [
      `품질 점수 ${pick.candidate.quality}`,
      pick.candidate.difficultyRated ? `난이도 ${pick.candidate.difficulty}` : `난이도 미평가 (계산 기준 ${pick.candidate.difficulty})`,
      pick.candidate.importanceRated ? `중요도 ${pick.candidate.importance}` : `중요도 미평가 (계산 기준 ${pick.candidate.importance}${pick.candidate.important ? "; 중요 표시 반영" : ""})`,
    ];
    if (pick.candidate.weakness >= 25) reasons.push("복습·오답 신호가 있어 우선했습니다.");
    picks.push({ candidate: pick.candidate, question: { position: position + 1, source: pick.candidate.source, locked: false, selectionScore: Math.round(pick.score), selectionReasons: reasons } });
    used.add(sourceKey(pick.candidate)); hashes.add(pick.candidate.hash);
    const id = pick.candidate.source.sourceEntryId;
    sourceCounts.set(id, (sourceCounts.get(id) ?? 0) + 1);
  }
  const selectedCount = selected.length + picks.length;
  const report: ExamGenerationReport = { candidateCount: candidates.length, selectedCount, excludedCounts, difficultyDistribution: {}, unitDistribution: {}, sourceDistribution: {}, relaxedConstraints, warnings: [], usedGeminiEvaluation: false, generatedAt: now.toISOString() };
  for (const source of [...selected.map(sourceOf), ...picks.map(pick => pick.candidate.source)]) {
    const candidate = candidates.find((value) => value.source.sourceEntryId === source.sourceEntryId && value.number === normalizeQuestionNumber(source.sourceQuestionNumber));
    const band = candidate ? `${Math.floor(candidate.difficulty / 20) * 20 + 1}-${Math.ceil(candidate.difficulty / 20) * 20}` : "unknown";
    report.difficultyDistribution[band] = (report.difficultyDistribution[band] ?? 0) + 1;
    report.sourceDistribution[source.sourceEntryId] = (report.sourceDistribution[source.sourceEntryId] ?? 0) + 1;
    for (const unit of candidate?.source.sourceTags ?? []) report.unitDistribution[unit] = (report.unitDistribution[unit] ?? 0) + 1;
  }
  if (selectedCount < input.blueprint.totalQuestions) report.warnings.push(`후보가 부족해 ${input.blueprint.totalQuestions - selectedCount}개 슬롯을 채우지 못했습니다.`);
  const firstSource = selected[0] ? sourceOf(selected[0]) : picks[0]?.candidate.source;
  const exam: GeneratedExam = { showSourceReferences: true, id: uuidv4(), title: input.title.trim() || `${input.blueprint.name} ${now.toLocaleDateString("ko-KR")}`, subject: filters.subject ?? candidates.find(candidate => candidate.source.sourceEntryId === firstSource?.sourceEntryId)?.source.sourceSubject ?? "기타", blueprintId: input.blueprint.id, preset: input.preset, createdAt: now.toISOString(), updatedAt: now.toISOString(), seed: input.seed, status: "draft", timeLimitMinutes: input.blueprint.timeLimitMinutes, totalPoints: input.blueprint.totalPoints, questions: selected, generationReport: report };
  return { exam, picks };
}
