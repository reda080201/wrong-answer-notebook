import type { WrongAnswerEntry } from "../../types";
import { normalizeQuestionNumber } from "../../utils/questionMeta";
import { entryAiMaterials } from "./model";

export function hasUniqueStudyAiSource(entry: WrongAnswerEntry, number: string): boolean {
  const normalized = normalizeQuestionNumber(number);
  return entryAiMaterials(entry).filter(material =>
    normalizeQuestionNumber(material.source.sourceQuestionNumber) === normalized,
  ).length === 1;
}
