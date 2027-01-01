import { normalizeQuestionNumber } from "../../../utils/questionMeta";
import type { ImportDraftGroup } from "../model/importWorkspace";

export function resolveAssessmentConflict(group: ImportDraftGroup, questionId: string, index: number): ImportDraftGroup {
  const question = group.questions.find(item => item.id === questionId);
  const metadata = group.entryMetadata;
  if (!question || !metadata?.questionMeta) return group;
  const questionNumber = question.displayQuestionNumber;
  const number = normalizeQuestionNumber(questionNumber);
  const matches = (value: string) => normalizeQuestionNumber(value) === number;
  if (group.questions.filter(item => matches(item.displayQuestionNumber)).length !== 1) return group;
  const candidates = metadata.questionMeta.filter(item => matches(item.questionNumber));
  if (candidates.length < 2 || !candidates[index]) return group;
  const alternatives = metadata.assessmentAlternatives ?? [];
  const existing = alternatives.find(item => item.questionId === questionId);
  const candidateBlocks = candidates.map(meta => (metadata.learningBlocks ?? []).filter(block =>
    block.id.startsWith("vision_") && matches(block.sourceQuestionNumber ?? "") &&
    meta.studyAssessment?.learning.candidates?.some(candidate =>
      candidate.type === block.type && candidate.content.trim() === block.content.trim()),
  ));
  const activeBlocks = new Set(candidateBlocks[index].map(block => block.id));
  const archived = candidates.map((meta, position) => ({
    id: crypto.randomUUID(),
    meta,
    position,
    learningBlocks: candidateBlocks[position].filter(block => !activeBlocks.has(block.id)),
  }));
  const archivedBlockIds = new Set(archived.flatMap(item => item.learningBlocks.map(block => block.id)));
  return {
    ...group,
    entryMetadata: {
      ...metadata,
      learningBlocks: metadata.learningBlocks?.filter(block => !archivedBlockIds.has(block.id)),
      questionMeta: [
        ...metadata.questionMeta.filter(item => !matches(item.questionNumber)),
        { ...candidates[index], questionNumber },
      ],
      assessmentAlternatives: [
        ...alternatives.filter(item => item !== existing),
        {
          questionId,
          questionNumber,
          activeId: archived[index].id,
          archived: [...(existing?.archived ?? []), ...archived.filter(item => item.position !== index).map(({ id, meta, learningBlocks }) => ({ id, meta, learningBlocks }))],
        },
      ],
    },
  };
}
