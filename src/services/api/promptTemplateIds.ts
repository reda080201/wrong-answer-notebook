export const builtInPromptIds = {
  photoTranscript: "builtin-photo-transcription-v10",
  sheetPng: "builtin-sheet-png-package",
  sheetAnswer: "builtin-sheet-answer-json",
  importantNotes: "builtin-important-notes",
  conceptLinks: "builtin-concept-links",
  conceptKnowledge: "builtin-concept-knowledge-json",
};

const reservedPromptIds = new Set<string>(Object.values(builtInPromptIds));

export function isBuiltInPromptId(id: string): boolean {
  return reservedPromptIds.has(id);
}
