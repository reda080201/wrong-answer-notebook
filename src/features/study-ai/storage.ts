import { invoke, isTauri } from "@tauri-apps/api/core";
import { AI_STUDY_STORAGE_KEY, emptyAiStudyStore, isAiStudyStore, type AiConversation, type AiExamDraft, type AiStudyStore } from "./model";
import { getStorageBackendKind } from "../../services/storageBackend";
import { isAiStudyMaintenanceBlocked, registerAiStudyWrites } from "./writeMaintenance";
export { setAiStudyMaintenanceBlocked } from "./writeMaintenance";
let queue: Promise<void> = Promise.resolve();
let lastWrite: Promise<void> = queue;
let revision = 0;
interface ConversationWrite {
    conversation: AiConversation;
    create: boolean;
    revision: number;
    expectedUpdatedAt?: string;
}
const pending = new Map<string, ConversationWrite>();
const createdHere = new Set<string>();
const deletedHere = new Set<string>();
export function hasPendingAiStudyWrites() { return pending.size > 0; }
export function discardPendingAiStudyWrites() { pending.clear(); lastWrite = queue; }
export async function flushAiStudyWrites() {
    await queue;
    for (const operation of [...pending.values()]) await persistConversation(operation, true);
    await lastWrite;
}
registerAiStudyWrites(flushAiStudyWrites, () => {
    createdHere.clear();
    deletedHere.clear();
});
function assertUsableStore(value: unknown): asserts value is AiStudyStore {
    if (!isAiStudyStore(value)) throw new Error("AI 대화 기록 형식이 잘못되었습니다. 기존 기록을 보존했습니다.");
    const groups: Array<Array<{ id: string }>> = [value.conversations, value.drafts ?? []];
    for (const conversation of value.conversations) {
        groups.push(conversation.messages, conversation.materials, conversation.contexts ?? []);
        for (const context of conversation.contexts ?? []) groups.push(context.materials);
        if (!conversation.contextId.trim() || conversation.messages.some(m => m.status !== undefined && !["complete", "stopped", "failed"].includes(m.status)))
            throw new Error("AI 문맥 ID 또는 메시지 상태가 잘못되었습니다. 기존 기록을 보존했습니다.");
    }
    for (const draft of value.drafts ?? []) groups.push(draft.materials);
    if (groups.some(group => group.some(item => !item.id.trim()) || new Set(group.map(item => item.id)).size !== group.length))
        throw new Error("AI 기록 ID가 비어 있거나 중복되었습니다. 기존 기록을 보존했습니다.");
}
async function readStore(): Promise<AiStudyStore> {
    const value: unknown = isTauri() ? await invoke("load_ai_study_store") : getStorageBackendKind() === "desktop-proxy" ? (() => { throw new Error("AI 대화 기록은 설치 앱에서 사용하세요."); })() : JSON.parse(localStorage.getItem(AI_STUDY_STORAGE_KEY) ?? JSON.stringify(emptyAiStudyStore()));
    assertUsableStore(value);
    return value;
}
export async function loadAiStudyStore(): Promise<AiStudyStore> { await queue; return readStore(); }
export async function listAiConversations(): Promise<Pick<AiConversation, "id" | "title">[]> {
    await queue;
    return invoke("read_ai_study_record", { kind: "list" });
}
export async function loadAiConversation(id: string, limit?: number, offset = 0) {
    await queue;
    const page = await invoke<{ record: AiConversation | null; total: number }>("read_ai_study_record", { kind: "conversation", id, limit, offset });
    if (page.record) assertUsableStore({ version: 1, conversations: [page.record] });
    return page;
}
export async function loadAiExamDraft(id: string): Promise<AiExamDraft | undefined> {
    if (!isTauri()) return (await loadAiStudyStore()).drafts?.find(draft => draft.id === id);
    await queue;
    return (await invoke<AiExamDraft | null>("read_ai_study_record", { kind: "draft", id })) ?? undefined;
}
async function writeStore(store: AiStudyStore): Promise<void> {
    assertUsableStore(store);
    if (new TextEncoder().encode(JSON.stringify(store)).length > 16 * 1024 * 1024)
        throw new Error("AI 기록이 16MiB를 넘습니다. 오래된 대화를 삭제하세요.");
    if (isTauri())
        await invoke("save_ai_study_store", { store });
    else if (getStorageBackendKind() === "desktop-proxy")
        throw new Error("AI 기록은 설치 앱에서 사용하세요.");
    else
        localStorage.setItem(AI_STUDY_STORAGE_KEY, JSON.stringify(store));
}
function enqueue(update: (current: AiStudyStore) => AiStudyStore, recovery = false, hasUnsavedPayload = true): Promise<void> {
    return enqueueWrite(async () => writeStore(update(await readStore())), recovery, hasUnsavedPayload);
}
function enqueueWrite(write: () => Promise<void>, recovery = false, hasUnsavedPayload = true): Promise<void> {
    if (isAiStudyMaintenanceBlocked() && !recovery)
        return Promise.reject(new Error("백업·복원 중에는 AI 기록 저장을 기다려 주세요."));
    const task = queue.then(write);
    // A rejected deletion leaves the stored document intact and has no unsaved
    // payload to flush. Its caller still receives the failure, while recovery
    // remains available for a corrupt document.
    lastWrite = hasUnsavedPayload ? task : task.catch(() => undefined);
    queue = task.catch(() => undefined);
    return task;
}
async function persistConversation(operation: ConversationWrite, recovery = false): Promise<void> {
    const { conversation, create } = operation;
    if (isTauri()) await enqueueWrite(() => {
        if (deletedHere.has(conversation.id)) throw new Error("삭제된 대화는 다시 저장할 수 없습니다. 기록을 다시 불러오세요.");
        assertUsableStore({ version: 1, conversations: [conversation] });
        return invoke("mutate_ai_study_record", { mutation: { kind: "save_conversation", record: conversation,
            create: create && !createdHere.has(conversation.id), expectedUpdatedAt: operation.expectedUpdatedAt } });
    }, recovery);
    else await enqueue(current => {
        const existing = current.conversations.find(c => c.id === conversation.id);
        if (deletedHere.has(conversation.id)) throw new Error("삭제된 대화는 다시 저장할 수 없습니다. 기록을 다시 불러오세요.");
        if (!existing && !create) throw new Error("삭제된 대화는 다시 저장할 수 없습니다. 기록을 다시 불러오세요.");
        if (existing && create && !createdHere.has(conversation.id) && JSON.stringify(existing) !== JSON.stringify(conversation)) throw new Error("같은 ID의 다른 대화가 있습니다. 기존 기록을 보존했습니다.");
        return { ...current, conversations: [conversation, ...current.conversations.filter(c => c.id !== conversation.id)] };
    }, recovery);
    if (create) createdHere.add(conversation.id);
    if (pending.get(conversation.id)?.revision === operation.revision) pending.delete(conversation.id);
}
/** Failed writes remain recoverable in memory; flushing them is part of maintenance. */
export function saveAiConversation(conversation: AiConversation, create = false, expectedUpdatedAt?: string): Promise<void> {
    if (isAiStudyMaintenanceBlocked()) return Promise.reject(new Error("백업·복원 중에는 AI 기록 저장을 기다려 주세요."));
    if (deletedHere.has(conversation.id)) return Promise.reject(new Error("삭제된 대화는 다시 저장할 수 없습니다. 기록을 다시 불러오세요."));
    const previous = pending.get(conversation.id);
    const operation = { conversation: structuredClone(conversation), create: previous?.create ?? create,
        revision: ++revision, expectedUpdatedAt: previous?.expectedUpdatedAt ?? expectedUpdatedAt };
    pending.set(conversation.id, operation);
    return persistConversation(operation);
}
export function deleteAiConversation(id: string): Promise<void> {
    if (pending.size) return Promise.reject(new Error("미저장 대화를 먼저 저장한 뒤 삭제하세요."));
    const task = isTauri()
        ? enqueueWrite(() => invoke("mutate_ai_study_record", { mutation: { kind: "delete_conversation", id } }), false, false)
        : enqueue(current => ({ ...current,
        conversations: current.conversations.filter(c => c.id !== id),
        drafts: (current.drafts ?? []).filter(d => d.id !== `conversation:${id}`),
    }), false, false);
    return task.then(() => { deletedHere.add(id); createdHere.delete(id); });
}
/** Chat and composer writes merge under the same queue so neither drops the other's records. */
export function saveAiStudyStore(store: AiStudyStore): Promise<void> {
    if (!isAiStudyStore(store))
        return Promise.reject(new Error("AI 기록 형식이 잘못되었습니다."));
    const snapshot = structuredClone(store);
    return enqueue(current => ({ ...current, conversations: snapshot.conversations }));
}
export function saveAiExamDraft(draft: AiExamDraft): Promise<void> {
    const snapshot = structuredClone(draft);
    if (isTauri()) return enqueueWrite(() => {
        assertUsableStore({ version: 1, conversations: [], drafts: [snapshot] });
        return invoke("mutate_ai_study_record", { mutation: { kind: "save_draft", record: snapshot } });
    });
    return enqueue(current => {
        if (snapshot.id.startsWith("conversation:") && !current.conversations.some(c => `conversation:${c.id}` === snapshot.id)) throw new Error("삭제된 대화의 구성 초안은 저장할 수 없습니다.");
        return { ...current, drafts: [snapshot, ...(current.drafts ?? []).filter(d => d.id !== snapshot.id)] };
    });
}
export function clearAiExamDraft(id: string): Promise<void> {
    if (isTauri()) return enqueueWrite(() => invoke("mutate_ai_study_record", { mutation: { kind: "delete_draft", id } }), false, false);
    return enqueue(current => ({ ...current, drafts: (current.drafts ?? []).filter(d => d.id !== id) }), false, false);
}
