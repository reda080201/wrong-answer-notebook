import { PROBLEM_SOURCE_LABELS } from "../../../utils/problemSource";
import type { QuestionBankFilters } from "./questionBankTypes";

export function questionBankFilterChips(filters: QuestionBankFilters): Array<{ label: string; patch: Partial<QuestionBankFilters> }> {
  return [
    filters.search && { label: "검색: " + filters.search, patch: { search: "" } },
    filters.subject !== "all" && { label: filters.subject, patch: { subject: "all" } },
    filters.sourceType !== "all" && { label: PROBLEM_SOURCE_LABELS[filters.sourceType], patch: { sourceType: "all" } },
    filters.unit !== "all" && { label: filters.unit, patch: { unit: "all" } },
    filters.subunit !== "all" && { label: filters.subunit, patch: { subunit: "all" } },
    filters.concept !== "all" && { label: filters.concept, patch: { concept: "all" } },
    filters.minDifficulty !== null && { label: `난이도 ${filters.minDifficulty}+`, patch: { minDifficulty: null } },
    filters.minImportance !== null && { label: `중요도 ${filters.minImportance}+`, patch: { minImportance: null } },
    filters.minQuality !== null && { label: `품질 ${filters.minQuality}+`, patch: { minQuality: null } },
    filters.answerType !== "all" && { label: filters.answerType === "multiple_choice" ? "객관식" : filters.answerType === "short_answer" ? "단답형" : filters.answerType === "essay" ? "서술형" : "미분류", patch: { answerType: "all" } },
    filters.wrongOnly && { label: "오답", patch: { wrongOnly: false } },
    filters.answerState !== "all" && { label: filters.answerState === "has" ? "정답 있음" : "정답 없음", patch: { answerState: "all" } },
    filters.explanationState !== "all" && { label: filters.explanationState === "has" ? "해설 있음" : "해설 없음", patch: { explanationState: "all" } },
    filters.hasImages !== "all" && { label: filters.hasImages === "has" ? "이미지 있음" : "이미지 없음", patch: { hasImages: "all" } },
    filters.reviewDueOnly && { label: "복습 예정", patch: { reviewDueOnly: false } },
    filters.year !== "all" && { label: `${filters.year}년`, patch: { year: "all" } },
    filters.tag !== "all" && { label: filters.tag, patch: { tag: "all" } },
  ].filter(Boolean) as Array<{ label: string; patch: Partial<QuestionBankFilters> }>;
}
