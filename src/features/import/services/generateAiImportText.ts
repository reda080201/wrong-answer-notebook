import type { Subject, WrongAnswerEntry } from "../../../types";
import { isAppCompatibleEntriesJson, isConceptKnowledgeJson, tryParseConceptKnowledgeText } from "../../../utils/conceptKnowledgeImport";
import { parseImportedStudyText } from "../../../utils/importStudyText";
import { validateImportedStudyData, type ImportValidationContext } from "../../../utils/importValidation";

interface AiImportOptions {
  generate(prompt: string, inputText: string, imageFilenames: string[]): Promise<string>;
  prompt: string;
  rawText: string;
  solutionEntry?: WrongAnswerEntry | null;
  imageFilenames: string[];
  mode: "text" | "vision";
  fallbackSubject: Subject;
  validationContext: ImportValidationContext;
}

export async function generateAiImportText({
  generate, prompt, rawText, solutionEntry, imageFilenames, mode, fallbackSubject, validationContext,
}: AiImportOptions) {
  if (mode === "vision" && !imageFilenames.length) {
    throw new Error("이미지 AI 분석을 사용하려면 문제 또는 답안지 이미지를 첨부해 주세요.");
  }
  const inputText = solutionEntry
    ? [
        solutionEntry.title,
        solutionEntry.question,
        solutionEntry.myAnswer && "내 답: " + solutionEntry.myAnswer,
        solutionEntry.correctAnswer && "정답: " + solutionEntry.correctAnswer,
        solutionEntry.memo && "메모: " + solutionEntry.memo,
      ].filter(Boolean).join("\n\n")
    : rawText;
  const text = await generate(prompt, inputText, imageFilenames);
  const value = tryParseConceptKnowledgeText(text);
  if (value && (isConceptKnowledgeJson(value) || isAppCompatibleEntriesJson(value))) return { text, concept: true };

  const parsed = parseImportedStudyText(text, "gemini.json", fallbackSubject);
  if (parsed.detectedFormat !== "json") throw new Error("AI 응답이 JSON 객체 형식이 아닙니다.");
  validateImportedStudyData(parsed.data, validationContext);
  return { text, concept: false };
}
