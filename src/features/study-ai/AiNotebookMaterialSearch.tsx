import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { readScopedEntry } from "../../hooks/useScopedNotebookWork";
import { normalizeQuestionNumber } from "../../utils/questionMeta";
import { parseSearchQuery } from "../../utils/search";
import { entryAiMaterials, type AiMaterial } from "./model";

interface Row { entryId: string; title: string; number: string; excerpt: string }
interface Page { items: Row[]; total: number; protected: boolean }
const PAGE_SIZE = 20;

export default function AiNotebookMaterialSearch({ disabled, selected, onAdd }: {
    disabled?: boolean;
    selected: AiMaterial[];
    onAdd(material: AiMaterial): Promise<void>;
}) {
    const [query, setQuery] = useState("");
    const [offset, setOffset] = useState(0);
    const [version, retry] = useState(0);
    const key = JSON.stringify([query, offset, version]);
    const [result, setResult] = useState<{ key: string; page?: Page; error?: string }>();
    const [adding, setAdding] = useState(false);
    const [actionError, setActionError] = useState("");
    const activeAdd = useRef<AbortController | null>(null);
    const current = result?.key === key ? result : undefined;
    const page = current?.page;

    useEffect(() => {
        let active = true;
        const timer = window.setTimeout(() => {
            const groups = parseSearchQuery(query).groups.map(group =>
                group.map(({ field, value }) => ({ field, value })));
            void invoke<Page>("browse_notebook_questions", { groups, offset, limit: PAGE_SIZE })
                .then(page => { if (active) setResult({ key, page }); })
                .catch(error => { if (active) setResult({ key, error: String(error) }); });
        }, 200);
        return () => { active = false; window.clearTimeout(timer); };
    }, [key, query, offset]);
    useEffect(() => () => activeAdd.current?.abort(), []);

    const add = async (row: Row) => {
        if (activeAdd.current || disabled) return;
        const request = new AbortController();
        activeAdd.current = request;
        setAdding(true);
        setActionError("");
        try {
            const entry = await readScopedEntry(row.entryId);
            if (request.signal.aborted) return;
            const number = normalizeQuestionNumber(row.number);
            const matches = entry ? entryAiMaterials(entry).filter(material =>
                normalizeQuestionNumber(material.source.sourceQuestionNumber) === number) : [];
            if (matches.length !== 1) throw new Error("원본을 찾을 수 없거나 문항 번호가 중복됩니다.");
            await onAdd(matches[0]);
        } catch (error) {
            if (!request.signal.aborted) setActionError(String(error));
        } finally {
            activeAdd.current = null;
            if (!request.signal.aborted) setAdding(false);
        }
    };

    return <div className="ai-material-list">
        <div className="ai-material-search">
            <input type="search" aria-label="AI 첨부 자료 검색" placeholder="문제지·문항 검색" value={query} disabled={adding}
                onChange={event => { setQuery(event.target.value); setOffset(0); setActionError(""); }} />
        </div>
        {actionError && <p role="alert">{actionError}</p>}
        {current?.error ? <p role="alert">문항을 찾지 못했습니다. <button type="button" onClick={() => retry(v => v + 1)}>다시 조회</button></p>
            : !page ? <p role="status">문항을 불러오는 중…</p>
            : page.protected ? <p role="status">실전 시험을 마친 뒤 자료를 첨부할 수 있습니다.</p>
            : page.total === 0 ? <p role="status">검색 결과가 없습니다.</p>
            : <>
                <ul className="ai-notebook-search-results">
                    {page.items.map(row => {
                        const attached = selected.some(material => material.source.sourceEntryId === row.entryId &&
                            normalizeQuestionNumber(material.source.sourceQuestionNumber) === normalizeQuestionNumber(row.number));
                        return <li key={JSON.stringify([row.entryId, row.number])}>
                            <span>{row.title} · {row.number}번 · {row.excerpt}</span>
                            <button type="button"
                                aria-label={attached ? undefined : `${row.title} ${row.number}번 첨부`}
                                disabled={disabled || adding || attached} onClick={() => void add(row)}>
                                {attached ? "첨부됨" : "첨부"}
                            </button>
                        </li>;
                    })}
                </ul>
                {page.total > PAGE_SIZE && <nav className="ai-inline-actions" aria-label="첨부 검색 페이지">
                    <button type="button" disabled={adding || offset === 0} onClick={() => setOffset(offset - PAGE_SIZE)}>이전</button>
                    <span>{Math.floor(offset / PAGE_SIZE) + 1} / {Math.ceil(page.total / PAGE_SIZE)}</span>
                    <button type="button" disabled={adding || offset + PAGE_SIZE >= page.total} onClick={() => setOffset(offset + PAGE_SIZE)}>다음</button>
                </nav>}
            </>}
    </div>;
}
