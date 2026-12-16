import { readScopedEntry } from "../../../hooks/useScopedNotebookWork";
import { invoke } from "@tauri-apps/api/core";
import type { WrongAnswerEntry } from "../../../types";
import { normalizeEntry } from "../../../utils/entry";
import { createQuestionSource } from "./questionSource";
import { collectExamCandidates, planExam, rankableExamCandidate, type GenerateExamInput } from "./generateExam";

export async function generateScopedExam(input: Omit<GenerateExamInput, "entries">, signal: AbortSignal) {
  const filters = input.filters ?? {};
  const subject = filters.subject ?? null;
  const browse = (offset: number) => invoke<{ items: WrongAnswerEntry[]; revision: string }>("browse_exam_builder_sources", {
    subject, ids: filters.entryIds ?? null, offset,
  });
  let revision: string | undefined;
  const candidates: ReturnType<typeof rankableExamCandidate>[] = [];
  const now = input.now ?? new Date();
  for (let offset = 0; ; offset += 6) {
    signal.throwIfAborted();
    const page = await browse(offset);
    revision ??= page.revision;
    if (page.revision !== revision) throw new Error("시험지 목록이 변경되었습니다. 다시 조립해 주세요.");
    for (const item of page.items) {
      for (const candidate of collectExamCandidates([normalizeEntry(item)], filters, now, false)) {
        candidates.push(rankableExamCandidate(candidate));
      }
    }
    if (page.items.length < 6) break;
  }
  const { exam, picks } = planExam({ ...input, now }, candidates);
  const questions = [...exam.questions];
  const selectedIds = new Set(picks.map(pick => pick.candidate.source.sourceEntryId));
  for (const id of selectedIds) {
    signal.throwIfAborted();
    const source = await readScopedEntry(id);
    if (!source) throw new Error("선택한 시험지가 변경되었습니다. 다시 조립해 주세요.");
    const sourceCandidates = collectExamCandidates([source], filters, now);
    for (const pick of picks.filter(item => item.candidate.source.sourceEntryId === id)) {
      const matched = sourceCandidates.find(item => item.number === pick.candidate.number && item.hash === pick.candidate.hash);
      if (!matched) throw new Error("선택한 문항이 변경되었습니다. 다시 조립해 주세요.");
      questions.push({ ...pick.question, source: createQuestionSource(source, matched.number, matched.snapshot), snapshot: matched.snapshot });
    }
  }
  signal.throwIfAborted();
  if ((await browse(0)).revision !== revision) {
    throw new Error("시험지 목록이 변경되었습니다. 다시 조립해 주세요.");
  }
  return { ...exam, questions: questions.sort((first, second) => first.position - second.position) };
}
