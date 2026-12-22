import studyAssessmentRule from "./studyAssessment.schema.json";
import type { StudyAssessment } from "../../../models/studyAssessment";

export type Rule = { type?: string | string[]; const?: unknown; enum?: unknown[]; anyOf?: Rule[]; required?: string[]; properties?: Record<string, Rule>; additionalProperties?: boolean; items?: Rule; minimum?: number; maximum?: number; minLength?: number; maxLength?: number; maxItems?: number; minItems?: number };
const forbidden = new Set(["evaluationSource", "assessmentEvidence", "independent", "providerRequestId", "responseHash", "confirmed", "userApproved", "userVerified", "preferredRepresentation", "verificationSource", "verifiedBy", "sha256", "sourceImageHash", "path", "code", "python", "script", "svg", "url", "generatedBy"]);
export const fail = (path: string, reason: string): never => { throw new Error(`${path}: ${reason}`); };
export function check(value: unknown, rule: Rule, path = "$", depth = 0): void {
  if (depth > 40) fail(path, "nesting limit");
  if (rule.anyOf) {
    for (const option of rule.anyOf) { try { check(value, option, path, depth); return; } catch { /* Try only the declared alternatives. */ } }
    fail(path, "invalid variant");
  }
  if (("const" in rule && value !== rule.const) || (rule.enum && !rule.enum.includes(value))) fail(path, "unsupported value");
  const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "number" && Number.isInteger(value) ? "integer" : typeof value;
  const types = typeof rule.type === "string" ? [rule.type] : rule.type ?? [kind];
  if (!types.includes(kind) && !(kind === "integer" && types.includes("number"))) fail(path, "invalid type");
  if (typeof value === "number" && (!Number.isFinite(value) || value < (rule.minimum ?? -Infinity) || value > (rule.maximum ?? Infinity))) fail(path, "number out of range");
  if (typeof value === "string" && ([...value].length < (rule.minLength ?? 0) || [...value].length > (rule.maxLength ?? 100000))) fail(path, "string length");
  if (Array.isArray(value)) {
    if (value.length < (rule.minItems ?? 0) || value.length > (rule.maxItems ?? 1000)) fail(path, "array limit");
    value.forEach((child, i) => check(child, rule.items ?? {}, `${path}[${i}]`, depth + 1));
  } else if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    if (Object.keys(object).length > 100) fail(path, "object limit");
    for (const key of rule.required ?? []) if (!Object.hasOwn(object, key)) fail(`${path}.${key}`, "required");
    for (const [key, child] of Object.entries(object)) {
      if (forbidden.has(key) || key.startsWith("__")) fail(`${path}.${key}`, "forbidden trust/execution field");
      if (rule.additionalProperties === false && !Object.hasOwn(rule.properties ?? {}, key)) fail(`${path}.${key}`, "unknown field");
      check(child, rule.properties?.[key] ?? {}, `${path}.${key}`, depth + 1);
    }
    if (Object.keys(object).sort().join(",") === "height,width,x,y") {
      const { x, y, width: w, height: h } = object as { x: number; y: number; width: number; height: number };
      if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1) fail(path, "rectangle must fit displayed page");
    }
  }
}
export function validateStudyAssessment(raw: unknown): asserts raw is StudyAssessment {
  check(raw, studyAssessmentRule as unknown as Rule, "$.studyAssessment");
  const a = raw as StudyAssessment;
  for (const score of Object.values(a.scores)) {
    if (!score.reasons.some(reason => reason.trim())) fail("$.studyAssessment.scores", "assessment reason required");
  }
  if (a.assessmentStatus === "unreadable" && (a.solution.proposedAnswer !== null || a.scores.difficulty.value !== null || a.scores.importance.value !== null)) fail("$.studyAssessment", "unreadable assessment cannot assert answer or scores");
  if (a.assessmentStatus !== "solved" && !a.warnings.some(reason => reason.trim())) fail("$.studyAssessment.warnings", "incomplete solution reason required");
  const answer = a.sourceAnswer;
  validateSourceAnswer(answer);
}

function validateSourceAnswer(answer: StudyAssessment["sourceAnswer"]): void {
  if ((answer.intent?.trim() || answer.notes?.trim() || answer.choiceJudgements?.length) && !["matched", "conflict", "source_only"].includes(answer.status)) fail("$.studyAssessment.sourceAnswer", "printed metadata requires a sourced answer");
  if (["matched", "conflict", "source_only"].includes(answer.status) && (!answer.value?.trim() || !answer.sourceKey || !Number.isInteger(answer.page))) fail("$.studyAssessment.sourceAnswer", "source answer requires value and source reference");
  if ((answer.status === "not_provided" || answer.status === "unreadable") && answer.value !== null) fail("$.studyAssessment.sourceAnswer", "unreadable or unprovided source answer must be null");
  if ((answer.sourceKey === undefined) !== (answer.page === undefined)) fail("$.studyAssessment.sourceAnswer", "sourceKey and page must be paired");
}

export function validateAssessmentStage(stage: string, raw: Record<string, unknown>): void {
  const all = studyAssessmentRule.properties;
  const names = stage === "solution_attempted" ? ["assessmentStatus", "solution", "warnings"] : stage === "scores_assessed" ? ["scores", "classification", "learning"] : ["sourceAnswer"];
  check(raw, { type: "object", required: names, additionalProperties: false, properties: Object.fromEntries(names.map(name => [name, (all as Record<string, unknown>)[name]])) as Record<string, Rule> });
  if (stage === "answer_compared") validateSourceAnswer(raw.sourceAnswer as StudyAssessment["sourceAnswer"]);
  if (stage === "solution_attempted") {
    const solution = raw.solution as StudyAssessment["solution"];
    if (raw.assessmentStatus === "unreadable" && solution.proposedAnswer !== null) fail("$.solution.proposedAnswer", "unreadable solution cannot assert an answer");
    if (raw.assessmentStatus !== "solved" && !(raw.warnings as string[]).some(reason => reason.trim())) fail("$.warnings", "incomplete solution reason required");
  }
  if (stage === "scores_assessed") for (const score of Object.values(raw.scores as StudyAssessment["scores"])) {
    if (!score.reasons.some(reason => reason.trim())) fail("$.scores", "assessment reason required");
  }
}
