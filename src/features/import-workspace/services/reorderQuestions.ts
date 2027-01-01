import { normalizeQuestionNumber } from "../../../utils/questionNumber";
import type { ImportDraftGroup, ImportQuestionDraft } from "../model/importWorkspace";
export function normalizeQuestionOrder(questions: ImportQuestionDraft[]): ImportQuestionDraft[] { return questions.map((question, index) => ({ ...question, order: index })); }
export function moveQuestion(groups: ImportDraftGroup[], questionId: string, targetGroupId: string, targetIndex: number): ImportDraftGroup[] {
  if (!groups.some((group) => group.id === targetGroupId)) return groups;
  const source = groups.find(group => group.questions.some(question => question.id === questionId));
  const sourceQuestion = source?.questions.find(question => question.id === questionId);
  if (sourceQuestion && source?.id !== targetGroupId) {
    const key = JSON.stringify([normalizeQuestionNumber(sourceQuestion.displayQuestionNumber), sourceQuestion.section ?? ""]);
    const number = normalizeQuestionNumber(sourceQuestion.displayQuestionNumber);
    const uniqueSource = source?.questions.filter(question => normalizeQuestionNumber(question.displayQuestionNumber) === number).length === 1;
    const meta = uniqueSource ? source?.entryMetadata?.questionMeta?.filter(item => normalizeQuestionNumber(item.questionNumber) === number) ?? [] : [];
    const alternatives = source?.entryMetadata?.assessmentAlternatives?.filter(item => item.questionId === questionId) ?? [];
    const blocks = uniqueSource ? source?.entryMetadata?.learningBlocks?.filter(block =>
      normalizeQuestionNumber(block.sourceQuestionNumber ?? "") === number) ?? [] : [];
    const excludedBlockIds = source?.excludedLearningBlockIds?.filter(id => blocks.some(block => block.id === id)) ?? [];
    const hotspots = source?.entryMetadata?.questionSolutionHotspots?.filter(hotspot => hotspot.questionKey === key) ?? [];
    const candidates = source?.solutionHotspotCandidates?.filter(candidate => candidate.questionKey === key) ?? [];
    const crops = source?.entryMetadata?.questionSourceCrops?.filter(crop => normalizeQuestionNumber(crop.questionNumber) === number) ?? [];
    groups = groups.map(group => {
      if (group.id === source?.id) return { ...group,
        excludedLearningBlockIds: group.excludedLearningBlockIds?.filter(id => !excludedBlockIds.includes(id)),
        entryMetadata: group.entryMetadata && { ...group.entryMetadata,
          questionMeta: group.entryMetadata.questionMeta?.filter(item => !meta.includes(item)),
          assessmentAlternatives: group.entryMetadata.assessmentAlternatives?.filter(item => !alternatives.includes(item)),
          learningBlocks: group.entryMetadata.learningBlocks?.filter(block => !blocks.includes(block)),
          questionSolutionHotspots: group.entryMetadata.questionSolutionHotspots?.filter(hotspot => hotspot.questionKey !== key),
          questionSourceCrops: group.entryMetadata.questionSourceCrops?.filter(crop => normalizeQuestionNumber(crop.questionNumber) !== number),
        }, solutionHotspotCandidates: group.solutionHotspotCandidates?.filter(candidate => candidate.questionKey !== key),
      };
      if (group.id !== targetGroupId) return group;
      return { ...group,
        excludedLearningBlockIds: [...(group.excludedLearningBlockIds ?? []), ...excludedBlockIds],
        entryMetadata: { ...group.entryMetadata,
        ...(meta.length ? { questionMeta: [...(group.entryMetadata?.questionMeta ?? []), ...meta] } : {}),
        ...(alternatives.length ? { assessmentAlternatives: [...(group.entryMetadata?.assessmentAlternatives ?? []), ...alternatives] } : {}),
        ...(blocks.length ? { learningBlocks: [...(group.entryMetadata?.learningBlocks ?? []), ...blocks] } : {}),
        questionSolutionHotspots: [...(group.entryMetadata?.questionSolutionHotspots ?? []), ...hotspots],
        questionSourceCrops: [...(group.entryMetadata?.questionSourceCrops ?? []), ...crops],
      }, solutionHotspotCandidates: [...(group.solutionHotspotCandidates ?? []), ...candidates] };
    });
  }
  let moved: ImportQuestionDraft | undefined;
  const without = groups.map((group) => ({ ...group, questions: normalizeQuestionOrder(group.questions.filter((question) => { if (question.id !== questionId) return true; moved = { ...question, groupId: targetGroupId }; return false; })) }));
  if (!moved) return groups;
  return without.map((group) => group.id !== targetGroupId ? group : ({ ...group, questions: normalizeQuestionOrder([...group.questions.slice(0, targetIndex), moved!, ...group.questions.slice(targetIndex)]) }));
}
