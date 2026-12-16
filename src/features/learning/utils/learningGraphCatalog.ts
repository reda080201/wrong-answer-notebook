import { invoke } from "@tauri-apps/api/core";
import { parseSearchQuery } from "../../../utils/search";
import { readScopedEntry } from "../../../hooks/useScopedNotebookWork";
import { normalizeQuestionNumber } from "../../../utils/questionNumber";
import { buildQuestionBankItems } from "../../question-bank/utils/buildQuestionBankItems";
import type { QuestionBankItem } from "../../question-bank/model/questionBankTypes";
import type { LegacyGraphEntry } from "./knowledgeGraphProjection";

export type LearningQuestion = Pick<QuestionBankItem, "id" | "entryId" | "entryTitle" | "entryKind" | "subject" | "questionNumber" | "questionText"> &
  Partial<Pick<QuestionBankItem, "source" | "classification">>;

export async function loadLegacyGraphEntries(signal: AbortSignal): Promise<LegacyGraphEntry[]> {
    const entries: LegacyGraphEntry[] = [];
    for (let offset = 0; ; offset += 100) {
        signal.throwIfAborted();
        const rows = await invoke<(LegacyGraphEntry & { block?: NonNullable<LegacyGraphEntry["learningBlocks"]>[number] })[]>(
            "browse_learning_graph", { offset });
        for (const { block, ...entry } of rows) entries.push({ ...entry, learningBlocks: block ? [block] : undefined });
        if (rows.length < 100) return entries;
    }
}

export async function searchLearningQuestions(search: string, subject: string | null, offset: number) {
    const groups = parseSearchQuery(search).groups.map(group => group.map(({ field, value }) => ({ field, value })));
    const page = await invoke<{ items: { entryId: string; title: string; subject: string; entryKind: LearningQuestion["entryKind"]; number: string; excerpt: string }[]; total: number; protected: boolean }>(
        "browse_notebook_questions", { groups, subject, offset, limit: 20 });
    if (page.protected) throw new Error("실전 시험을 마친 뒤 문항을 열 수 있습니다.");
    return { total: page.total, items: page.items.map((row): LearningQuestion => ({
        id: JSON.stringify([row.entryId, row.number]), entryId: row.entryId, entryTitle: row.title,
        subject: row.subject, entryKind: row.entryKind, questionNumber: row.number, questionText: row.excerpt,
    })) };
}

export async function readLinkedLearningQuestions(links: { entryId: string; questionNumber: string }[], subject: string | null, signal: AbortSignal) {
    const items: LearningQuestion[] = [];
    for (const id of new Set(links.map(link => link.entryId))) {
        signal.throwIfAborted();
        const entry = await readScopedEntry(id);
        if (!entry || (subject && entry.subject !== subject)) continue;
        const numbers = new Set(links.filter(link => link.entryId === id).map(link => normalizeQuestionNumber(link.questionNumber)));
        for (const item of buildQuestionBankItems([entry])) {
            if (numbers.has(normalizeQuestionNumber(item.questionNumber))) {
                items.push({ id: item.id, entryId: item.entryId, entryTitle: item.entryTitle, entryKind: item.entryKind,
                    subject: item.subject, questionNumber: item.questionNumber, questionText: item.questionText.slice(0, 240) });
            }
        }
    }
    return items;
}
