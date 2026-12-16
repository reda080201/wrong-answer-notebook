import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { LearningBlock } from "../../../types";
import { readScopedEntry } from "../../../hooks/useScopedNotebookWork";
import { parseSearchQuery } from "../../../utils/search";
import { projectLearningBlocks, type LearningHubFilters, type LearningHubItem } from "./learningHub";

export interface LearningTarget { entryId: string; blockId: string }
export interface LearningOutline extends LearningTarget {
    block: Pick<LearningBlock, "id" | "title" | "unit" | "type" | "reviewStatus">;
}
export interface LearningCatalogOptions {
    subject: string | null;
    revision: number;
    onCounts?(counts: Record<string, number>): void;
}
interface Page {
    items: (Omit<LearningOutline, "block" | "blockId"> & LearningOutline["block"])[];
    total: number;
    offset: number;
    counts: Record<string, number>;
    units: string[];
    thinkers: string[];
    protected: boolean;
}
export const LEARNING_PAGE_SIZE = 30;

export function useLearningCatalog(options: LearningCatalogOptions | undefined, filters: LearningHubFilters, offset: number, target: LearningTarget | null) {
    const [retry, setRetry] = useState(0);
    const { search, ...rest } = filters;
    const groups = parseSearchQuery(search).groups.map(group => group.map(({ field, value }) => ({ field, value })));
    const requestJson = JSON.stringify({ ...rest, groups, subject: options?.subject ?? null, offset,
        target: target ? [target.entryId, target.blockId] : null });
    const key = JSON.stringify([requestJson, options?.revision, retry]);
    const [result, setResult] = useState<{ key: string; page?: Page; error?: string }>();
    const enabled = Boolean(options);
    const onCounts = options?.onCounts;
    useEffect(() => {
        if (!enabled) return;
        let active = true;
        const timer = window.setTimeout(() => {
            void invoke<Page>("browse_learning_cards", { request: JSON.parse(requestJson) }).then(page => {
                if (!active) return;
                setResult({ key, page });
                onCounts?.(page.counts);
            }).catch(error => { if (active) setResult({ key, error: String(error) }); });
        }, 140);
        return () => { active = false; window.clearTimeout(timer); };
    }, [enabled, key, requestJson, onCounts]);
    return { ...(result?.key === key ? result : undefined), retry: () => setRetry(value => value + 1) };
}

export function useLearningCard(target: LearningTarget | undefined, revision: number | undefined) {
    const { entryId, blockId } = target ?? {};
    const key = JSON.stringify([entryId, blockId, revision]);
    const [result, setResult] = useState<{ key: string; item?: LearningHubItem; error?: string }>();
    useEffect(() => {
        if (!entryId || !blockId) return;
        let active = true;
        void readScopedEntry(entryId).then(entry => {
            if (!active) return;
            const item = entry ? projectLearningBlocks([entry]).find(row => row.block.id === blockId) : undefined;
            setResult(item ? { key, item } : { key, error: "학습 카드를 찾을 수 없습니다." });
        }).catch(error => { if (active) setResult({ key, error: String(error) }); });
        return () => { active = false; };
    }, [entryId, blockId, key]);
    return result?.key === key ? result : undefined;
}

export function useLearningCandidateCatalog(enabled: boolean, subject: string | null, query: string, offset: number) {
    type Row = { id: string; title: string; subject: string };
    const key = JSON.stringify([subject, query, offset]);
    const [result, setResult] = useState<{ key: string; rows?: Row[]; error?: string }>();
    useEffect(() => {
        if (!enabled) return;
        let active = true;
        const timer = window.setTimeout(() => {
            void invoke<Row[]>("browse_learning_candidates", { subject, query, offset })
                .then(rows => { if (active) setResult({ key, rows }); })
                .catch(error => { if (active) setResult({ key, error: String(error) }); });
        }, 140);
        return () => { active = false; window.clearTimeout(timer); };
    }, [enabled, subject, query, offset, key]);
    return result?.key === key ? result : undefined;
}
