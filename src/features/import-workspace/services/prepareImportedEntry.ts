import { SUBJECTS, type EntryFormData, type EntryKind, type Subject } from "../../../types";

export function prepareImportedEntry(imported: Partial<EntryFormData>): EntryFormData {
  const entryKind: EntryKind =
    imported.entryKind === "wrong_answer" ||
    imported.entryKind === "problem_sheet" ||
    imported.entryKind === "concept" ||
    imported.entryKind === "lecture"
      ? imported.entryKind
      : "concept";
  const subject: Subject =
    imported.subject && SUBJECTS.includes(imported.subject as Subject)
      ? (imported.subject as Subject)
      : "기타";
  return {
    subject,
    title: imported.title?.trim() || (
      entryKind === "lecture"
        ? "특강자료"
        : entryKind === "concept"
          ? "개념"
          : "가져온 문제"
    ),
    question: imported.question ?? "",
    questionImages: imported.questionImages ?? [],
    sourcePageImages: imported.sourcePageImages ?? [],
    originalDocuments: imported.originalDocuments,
    questionSourceCrops: imported.questionSourceCrops,
    questionSolutionHotspots: imported.questionSolutionHotspots,
    entryKind,
    difficult: imported.difficult ?? false,
    difficulty: imported.difficulty ?? "none",
    difficultyScore: imported.difficultyScore,
    annotations: imported.annotations ?? [],
    myAnswer: imported.myAnswer ?? "",
    correctAnswer: imported.correctAnswer ?? "",
    explanationParts: imported.explanationParts ?? [],
    memo: imported.memo ?? "",
    tags: imported.tags ?? [],
    answerKey: imported.answerKey ?? [],
    figures: imported.figures ?? [],
    questionContentSegments: imported.questionContentSegments,
    questionMeta: imported.questionMeta ?? [],
    structuredQuestions: imported.structuredQuestions,
    sheetGroup: imported.sheetGroup,
    importAudit: imported.importAudit,
    rejectedNotes: imported.rejectedNotes ?? [],
    rejectedNotesMode: imported.rejectedNotesMode,
    mistakeAnalysis: imported.mistakeAnalysis ?? { causes: [] },
    review: imported.review,
    mastered: imported.mastered ?? false,
    learningBlocks: imported.learningBlocks ?? [],
    sourceType: imported.sourceType,
    linkedEntryIds: imported.linkedEntryIds ?? [],
    concepts: imported.concepts ?? [],
    checklist: imported.checklist ?? [],
  };
}
