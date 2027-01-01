import { validSolutionHotspot } from "../features/solutions/hotspotValidation";
import type { EntryFormData, ImportAudit } from "../types";
import { parseQuestionText } from "./textLayout";
import { normalizeImportAudit, resolveRejectedNotes } from "./importAudit";
import { normalizeQuestionNumber } from "./questionMeta";
import { cropValidationMessage, isValidNormalizedCrop } from "./normalizedCrop";
import { getEntryQuestions } from "./entryQuestions";

export type ImportValidationSeverity = "info" | "warning" | "error";

export interface ImportValidationIssue {
  id: string;
  severity: ImportValidationSeverity;
  message: string;
  autoFixAvailable?: "describe-only" | "remove-figure" | "connect-later";
}

export interface ImportValidationReport {
  questionNumbers: string[];
  answerNumbers: string[];
  issues: ImportValidationIssue[];
  audit?: ImportAudit;
}

export type ImportInputProvenance = "gpt" | "file" | "visual" | "direct";

export interface ImportValidationContext {
  provenance?: ImportInputProvenance;
  requireHandwritingAttestation?: boolean;
}

export interface ImportValidationClassification {
  blocking: ImportValidationIssue[];
  confirmable: ImportValidationIssue[];
  other: ImportValidationIssue[];
}

export function classifyImportValidationIssues(report: ImportValidationReport): ImportValidationClassification {
  const blocking: ImportValidationIssue[] = [];
  const confirmable: ImportValidationIssue[] = [];
  const other: ImportValidationIssue[] = [];

  for (const issue of report.issues) {
    if (
      issue.id.startsWith("audit-missing-question-") ||
      issue.id.startsWith("structured-question-") ||
      issue.id.startsWith("invalid-crop-") ||
      (issue.id.startsWith("duplicate-question-") && issue.severity === "error")
    ) {
      blocking.push(issue);
    } else if (
      issue.id === "audit-handwriting-not-excluded" ||
      issue.id === "rejected-note-possible-leak" ||
      issue.id.startsWith("unlinked-figure-")
    ) {
      confirmable.push(issue);
    } else {
      other.push(issue);
    }
  }

  return { blocking, confirmable, other };
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicate.add(value);
    seen.add(value);
  }
  return [...duplicate];
}

function questionLabel(value: string): string {
  return /^\d+$/.test(value) ? `${value}번` : value;
}

function memoLooksQuestionSpecific(memo: string): boolean {
  return /(?:문제|문항)\s*#?\d{1,3}\s*(?:번)?|#?\d{1,3}\s*번\s*(?:문제|문항|메모|포인트|풀이)/.test(memo);
}

function compactText(value: string): string {
  return value.replace(/\s+/g, "").toLowerCase();
}

function tokenSet(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .split(/[^0-9a-z가-힣]+/i)
      .map((token) => token.trim())
      .filter((token) => token.length >= 2),
  );
}

function hasRejectedNoteLeak(note: string, fields: string[]): boolean {
  const compactNote = compactText(note);
  if (compactNote.length < 4) return false;
  const noteTokens = tokenSet(note);
  for (const field of fields) {
    const compactField = compactText(field);
    if (!compactField) continue;
    if (compactField.includes(compactNote)) return true;
    if (compactNote.length >= 8 && compactField.includes(compactNote.slice(0, Math.max(6, Math.floor(compactNote.length * 0.7))))) {
      return true;
    }
    if (noteTokens.size >= 3) {
      const fieldTokens = tokenSet(field);
      const overlap = [...noteTokens].filter((token) => fieldTokens.has(token)).length;
      if (overlap >= Math.ceil(noteTokens.size * 0.7)) return true;
    }
  }
  return false;
}

function structuredQuestionFields(questions: EntryFormData["structuredQuestions"]): string[] {
  return (questions ?? []).flatMap((question) => {
    if (!question || typeof question !== "object" || Array.isArray(question)) return [];
    const contentSegments = Array.isArray(question.contentSegments) ? question.contentSegments : [];
    return [
      question.questionNumber,
      question.section ?? "",
      question.questionType ?? "",
      question.questionText,
      ...(Array.isArray(question.conditions) ? question.conditions : []),
      ...(Array.isArray(question.equations) ? question.equations : []),
      ...(Array.isArray(question.choices) ? question.choices : []),
      question.warning ?? "",
      ...(question.source ? [question.source.title ?? "", question.source.reference ?? ""] : []),
      ...(Array.isArray(question.figureIds) ? question.figureIds : []),
      ...contentSegments.flatMap((segment) => {
      if (segment.type === "text" || segment.type === "condition") return [segment.text, segment.type === "condition" ? segment.label ?? "" : ""];
      if (segment.type === "equation") return [segment.latex];
      if (segment.type === "table") return segment.rows.flat();
      return [segment.figureId];
      }),
    ];
  });
}

function malformedStructuredQuestionIssues(raw: unknown): ImportValidationIssue[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return [{ id: `structured-question-${index}-malformed`, severity: "error", message: `structuredQuestions[${index}] 항목이 객체가 아닙니다.` } satisfies ImportValidationIssue];
    }
    const value = item as Record<string, unknown>;
    if (!normalizeQuestionNumber(`${value.questionNumber ?? ""}`)) {
      return [{ id: `structured-question-${index}-malformed`, severity: "error", message: `structuredQuestions[${index}]의 문제 번호가 올바르지 않습니다.` } satisfies ImportValidationIssue];
    }
    if (typeof value.questionText !== "string" || !value.questionText.trim()) {
      return [{ id: `structured-question-${index}-malformed`, severity: "error", message: `structuredQuestions[${index}]의 문제 본문이 비어 있습니다.` } satisfies ImportValidationIssue];
    }
    return [];
  });
}

function hasDiagramForQuestion(data: Partial<EntryFormData>, questionNumber: string): boolean {
  const normalized = normalizeQuestionNumber(questionNumber);
  if (!normalized) return false;
  return Boolean(
    (data.answerKey ?? []).some((item) =>
      normalizeQuestionNumber(item.questionNumber) === normalized && Boolean(item.diagramSpec || item.diagramType),
    ) ||
      (data.learningBlocks ?? []).some((block) =>
        normalizeQuestionNumber(block.sourceQuestionNumber) === normalized && Boolean(block.diagramSpec || block.diagramType),
      ),
  );
}

export function getQuestionNumbers(question: string): string[] {
  return parseQuestionText(question)
    .filter((block) => block.kind === "question")
    .map((block) => normalizeQuestionNumber(block.displayNumber))
    .filter(Boolean);
}

export function validateImportedStudyData(data: Partial<EntryFormData>, context: ImportValidationContext = {}): ImportValidationReport {
  const questionBlocks = parseQuestionText(data.question ?? "").filter((block) => block.kind === "question");
  const hasStructuredQuestions = Array.isArray(data.structuredQuestions) && data.structuredQuestions.length > 0;
  const structuredQuestionIssues = malformedStructuredQuestionIssues(data.structuredQuestions);
  const structuredQuestionEntries = (Array.isArray(data.structuredQuestions) ? data.structuredQuestions : [])
    .filter((item): item is NonNullable<EntryFormData["structuredQuestions"]>[number] => Boolean(item && typeof item === "object" && !Array.isArray(item)));
  const questionNumbers = hasStructuredQuestions
    ? structuredQuestionEntries.map((item) => normalizeQuestionNumber(item.questionNumber)).filter(Boolean)
    : questionBlocks.map((block) => normalizeQuestionNumber(block.displayNumber));
  const connectableQuestionNumbers = hasStructuredQuestions
    ? questionNumbers
    : questionBlocks.flatMap((block) => [normalizeQuestionNumber(block.displayNumber), normalizeQuestionNumber(block.numberLabel)]);
  const answerNumbers = (data.answerKey ?? [])
    .map((item) => normalizeQuestionNumber(item.questionNumber))
    .filter(Boolean);
  const questionNumberSet = new Set(connectableQuestionNumbers);
  const answerNumberSet = new Set(answerNumbers);
  const issues: ImportValidationIssue[] = [];
  const audit = data.importAudit
    ? normalizeImportAudit(data.importAudit, data)
    : undefined;
  const { rejectedNotes, rejectedNotesMode } = resolveRejectedNotes(data);
  issues.push(...structuredQuestionIssues);

  if (data.questionSolutionHotspots !== undefined && (!Array.isArray(data.questionSolutionHotspots) || !data.questionSolutionHotspots.every(validSolutionHotspot))) {
    issues.push({ id: "invalid-solution-hotspots", severity: "error", message: "파란 점의 페이지·문항 연결 또는 위치가 올바르지 않습니다." });
  }
  if (Array.isArray(data.questionSolutionHotspots) && data.questionSolutionHotspots.every(validSolutionHotspot) && !structuredQuestionIssues.length) {
    const keys = getEntryQuestions({ question: data.question ?? "", structuredQuestions: data.structuredQuestions, questionContentSegments: data.questionContentSegments })
      .map(question => JSON.stringify([normalizeQuestionNumber(question.questionNumber), question.section ?? ""]));
    const ids = new Set<string>();
    for (const [index, hotspot] of data.questionSolutionHotspots.entries()) {
      if (ids.has(hotspot.id) || keys.filter(key => key === hotspot.questionKey).length !== 1
        || !(data.sourcePageImages ?? []).includes(hotspot.sourcePageImage)) {
        issues.push({ id: `unmatched-solution-hotspot-${index}`, severity: "error", message: `파란 점 ${index + 1}의 문항 또는 원본 페이지 연결을 확인해 주세요. 연결 ID는 중복될 수 없습니다.` });
      }
      ids.add(hotspot.id);
    }
  }
  const sourceCrops: unknown = data.questionSourceCrops;
  if (sourceCrops !== undefined && !Array.isArray(sourceCrops)) {
    issues.push({ id: "invalid-crop-container", severity: "error", message: "questionSourceCrops는 원본 crop 목록이어야 합니다." });
  }
  for (const [index, crop] of (Array.isArray(sourceCrops) ? sourceCrops : []).entries()) {
    if (!crop || typeof crop !== "object" || Array.isArray(crop)) {
      issues.push({ id: `invalid-crop-question-${index}`, severity: "error", message: `questionSourceCrops[${index}]의 원본 crop 항목 형식이 올바르지 않습니다.` });
      continue;
    }
    const value = crop as Record<string, unknown>;
    if (typeof value.questionNumber !== "string" || !value.questionNumber.trim() || typeof value.image !== "string" || !value.image.trim()) {
      issues.push({ id: `invalid-crop-question-${index}`, severity: "error", message: `questionSourceCrops[${index}]에 문항 번호와 이미지 파일명이 필요합니다.` });
      continue;
    }
    if (value.cropRect !== undefined && !isValidNormalizedCrop(value.cropRect)) {
      issues.push({ id: `invalid-crop-question-${index}`, severity: "error", message: cropValidationMessage(`${String(value.questionNumber ?? "문항")}번 원본 crop`) });
    }
  }
  for (const [index, figure] of ((data.figures ?? []) as unknown[]).entries()) {
    if (!figure || typeof figure !== "object") continue;
    const original = (figure as Record<string, unknown>).original;
    if (original && typeof original === "object") {
      const crop = (original as Record<string, unknown>).crop;
      if (crop !== undefined && !isValidNormalizedCrop(crop)) {
        issues.push({ id: `invalid-crop-figure-${index}`, severity: "error", message: cropValidationMessage(`${String((figure as Record<string, unknown>).questionNumber ?? "문항")}번 그림 원본 crop`) });
      }
    }
    const cleaned = (figure as Record<string, unknown>).cleaned;
    if (cleaned && typeof cleaned === "object") {
      const generatedBy = (cleaned as Record<string, unknown>).generatedBy;
      if (generatedBy !== "gpt" && generatedBy !== "deterministic_cleanup" && generatedBy !== "deterministic_redraw") {
        issues.push({ id: `invalid-cleaned-generator-${index}`, severity: "warning", message: `${String((figure as Record<string, unknown>).questionNumber ?? "문항")}번 그림 정리본의 생성 주체를 확인해야 합니다.` });
      }
    }
  }

  for (const number of audit?.missingQuestionNumbers ?? []) {
    issues.push({
      id: `audit-missing-question-${number}`,
      severity: "error",
      message: `${questionLabel(number)} 문제가 이미지에서 예상됐지만 본문에 감지되지 않았습니다.`,
    });
  }
  if (audit?.uncertainQuestionNumbers.length) {
    issues.push({
      id: "audit-uncertain-questions",
      severity: "warning",
      message: `번호 또는 내용 확인이 필요한 문항: ${audit.uncertainQuestionNumbers.join(", ")}`,
    });
  }
  const requiresHandwritingAttestation = context.requireHandwritingAttestation ?? context.provenance !== "direct";
  if (audit && requiresHandwritingAttestation && audit.handwritingExcluded === false) {
    issues.push({
      id: "audit-handwriting-not-excluded",
      severity: "error",
      message: "학생 손글씨와 풀이 흔적이 완전히 제외됐는지 확인되지 않았습니다.",
    });
  }
  if (rejectedNotes.length) {
    issues.push({
      id: "audit-rejected-notes",
      severity: "warning",
      message: rejectedNotesMode === "observation"
        ? `학생 필기 후보 ${rejectedNotes.length}개를 별도로 기록했습니다. 같은 글자가 인쇄된 부분은 유지했습니다.`
        : `학생 필기 의심 내용 ${rejectedNotes.length}개가 학습 데이터에서 제외되었습니다.`,
    });
    const learningFields = [
      data.question ?? "",
      data.memo ?? "",
      ...structuredQuestionFields(data.structuredQuestions),
      ...(data.answerKey ?? []).flatMap((item) => [
        item.answer,
        item.explanation,
        item.notes ?? "",
        item.strategy ?? "",
        ...(item.steps ?? []),
        ...(item.choiceJudgements ?? []).map((judgement) => judgement.text),
        item.wrongPoint ?? "",
        item.reviewPoint ?? "",
        item.sourceNote ?? "",
        ...item.importantPoints,
      ]),
    ];
    const leakedNotes = rejectedNotes.filter((note) => hasRejectedNoteLeak(note, learningFields));
    if (leakedNotes.length) {
      issues.push({
        id: "rejected-note-possible-leak",
        severity: rejectedNotesMode === "observation" ? "warning" : "error",
        message: rejectedNotesMode === "observation"
          ? "필기 후보와 비슷한 문구가 문제·메모·답안에 있습니다. 원본에서 인쇄 여부를 확인하세요."
          : "학생 필기 의심 내용이 문제/메모/답안에 남아 있을 수 있습니다. 미리보기에서 직접 확인하세요.",
      });
    }
  }
  if (audit?.needsReviewCount) {
    issues.push({
      id: "audit-needs-review",
      severity: "warning",
      message: `답안·도표 연결 등 ${audit.needsReviewCount}개 항목을 확인해야 합니다.`,
    });
  }
  for (const [index, figure] of (data.figures ?? []).entries()) {
    if (!figure.image) {
      const hasDescription = Boolean(figure.caption.trim());
      const hasDiagramSpec = hasDiagramForQuestion(data, figure.questionNumber);
      if (figure.source === "described_only" && (hasDescription || hasDiagramSpec)) {
        issues.push({
          id: `described-figure-${figure.id || index}`,
          severity: hasDiagramSpec ? "info" : "warning",
          message: `${figure.questionNumber || "번호 미상"} 도표/그림은 이미지 없이 설명 도표로 저장됩니다.`,
        });
        continue;
      }
      issues.push({
        id: `unlinked-figure-${figure.id || index}`,
        severity: "warning",
        message: `${figure.questionNumber || "번호 미상"} 도표/그림에 연결된 이미지가 없습니다. 설명 도표로 유지하거나, 도표 항목 제외 또는 나중에 이미지 연결을 선택할 수 있습니다.`,
        autoFixAvailable: "describe-only",
      });
    }
  }

  for (const number of duplicates(questionNumbers)) {
    issues.push({
      id: `duplicate-question-${number}`,
      severity: hasStructuredQuestions ? "error" : "warning",
      message: `${number}번 문제가 본문에서 중복 감지되었습니다.`,
    });
  }

  for (const number of duplicates(answerNumbers)) {
    issues.push({
      id: `duplicate-answer-${number}`,
      severity: "warning",
      message: `${number}번 답안이 답안지에서 중복 감지되었습니다.`,
    });
  }

  const missingQuestionEntries = hasStructuredQuestions
    ? structuredQuestionEntries.map((item) => ({ displayNumber: normalizeQuestionNumber(item.questionNumber), sourceNumber: normalizeQuestionNumber(item.questionNumber) }))
    : questionBlocks.map((block) => ({ displayNumber: normalizeQuestionNumber(block.displayNumber), sourceNumber: normalizeQuestionNumber(block.numberLabel) }));
  const reportedMissingAnswers = new Set<string>();
  for (const { displayNumber, sourceNumber } of missingQuestionEntries) {
    if (!reportedMissingAnswers.has(displayNumber) && !answerNumberSet.has(displayNumber) && !answerNumberSet.has(sourceNumber)) {
      reportedMissingAnswers.add(displayNumber);
      issues.push({
        id: `missing-answer-${displayNumber}`,
        severity: "warning",
        message: `${displayNumber}번 문제에 연결된 답안이 없습니다.`,
      });
    }
  }

  for (const number of answerNumbers) {
    if (!questionNumberSet.has(normalizeQuestionNumber(number))) {
      issues.push({
        id: `extra-answer-${number}`,
        severity: "warning",
        message: `${number}번 답안은 본문 문제 번호와 연결되지 않았습니다.`,
      });
    }
  }

  for (const item of data.answerKey ?? []) {
    const label = item.questionNumber.trim() || "?";
    if (!item.answer.trim()) {
      issues.push({
        id: `empty-answer-${item.id}`,
        severity: "warning",
        message: `${label}번 답안의 정답이 비어 있습니다.`,
      });
    }
    if (!item.explanation.trim()) {
      issues.push({
        id: `empty-explanation-${item.id}`,
        severity: "info",
        message: `${label}번 답안의 풀이가 비어 있습니다.`,
      });
    }
  }

  if ((data.memo ?? "").trim() && memoLooksQuestionSpecific(data.memo ?? "")) {
    issues.push({
      id: "question-note-in-global-memo",
      severity: "warning",
      message: "문제별 메모가 전체 메모에 들어간 것 같습니다. 답안지의 문제별 메모 위치를 확인하세요.",
    });
  }

  const difficultyValues = (data.answerKey ?? [])
    .map((item) => item.difficulty)
    .filter((value): value is NonNullable<typeof value> =>
      value === "low" || value === "medium" || value === "high",
    );
  if (
    (data.answerKey ?? []).length >= 3 &&
    difficultyValues.length >= 3 &&
    new Set(difficultyValues).size === 1
  ) {
    issues.push({
      id: "uniform-answer-difficulty",
      severity: "warning",
      message: "문항 난이도가 모두 동일합니다. GPT가 난이도를 일괄 입력했는지 확인하세요.",
    });
  }

  if (questionNumbers.length === 0 && (data.question ?? "").trim()) {
    issues.push({
      id: "no-question-numbers",
      severity: "info",
      message: "본문에서 문제 번호를 찾지 못했습니다. 자유 텍스트로 저장됩니다.",
    });
  }

  for (const block of questionBlocks) {
    const number = normalizeQuestionNumber(block.numberLabel) || String(block.displayNumber);
    if (/^\s*(?:정답|답|해설)\s*[:：]/m.test(block.body)) {
      issues.push({ id: `answer-leak-question-${number}`, severity: "warning", message: `${number}번 문제 본문에 정답 또는 해설로 의심되는 문장이 포함되어 있습니다.` });
    }
    if (block.choices.some((choice) => /(?:정답|해설|따라서|그러므로)\s*[:：]/.test(choice.text))) {
      issues.push({ id: `answer-leak-choice-${number}`, severity: "warning", message: `${number}번 선택지에 해설 문장으로 의심되는 내용이 포함되어 있습니다.` });
    }
  }

  for (const figure of data.figures ?? []) {
    if (figure.source === "described_only" && figure.image) {
      issues.push({ id: `described-image-${figure.id}`, severity: "warning", message: `${figure.questionNumber || "번호 미상"}번 설명 도표에 실제 이미지 파일이 연결되어 있습니다.` });
    }
    if (/(?:정답|답)\s*[:：]/.test(figure.caption)) {
      issues.push({ id: `answer-leak-figure-${figure.id}`, severity: "warning", message: `${figure.questionNumber || "번호 미상"}번 그림 설명에 정답으로 의심되는 문장이 포함되어 있습니다.` });
    }
    const placement = figure.placement;
    if (placement && normalizeQuestionNumber(placement.questionNumber) !== normalizeQuestionNumber(figure.questionNumber)) {
      issues.push({ id: `figure-placement-${figure.id}`, severity: "warning", message: `${figure.questionNumber || "번호 미상"}번 그림의 위치 정보가 문항 번호와 일치하지 않습니다.` });
    }
  }

  const segments = data.questionContentSegments ?? {};
  for (const [number, items] of Object.entries(segments)) {
    const figures = new Set((data.figures ?? []).filter((figure) => normalizeQuestionNumber(figure.questionNumber) === normalizeQuestionNumber(number)).map((figure) => figure.id));
    for (const segment of items) {
      if (segment.type === "figure" && !figures.has(segment.figureId)) {
        issues.push({ id: `segment-figure-${number}-${segment.id}`, severity: "warning", message: `${number}번 그림 위치가 실제 그림 항목과 연결되지 않았습니다.` });
      }
    }
  }

  return { questionNumbers, answerNumbers, issues, audit };
}
