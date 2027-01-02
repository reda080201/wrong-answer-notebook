import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, History, MessageCircle, PenLine, Settings, Square, X } from "lucide-react";
import { readUiStorageValue, writeUiStorageValue } from "../../services/uiStorage";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { ExamSession, GeneratedExam, WrongAnswerEntry } from "../../types";
import { useAppDialog } from "../../shared/ui/AppDialogProvider";
import { normalizeQuestionNumber } from "../../utils/questionMeta";
import AiMaterialPicker, { SHARING_LABELS } from "./AiMaterialPicker";
import { deferDialog } from "../../shared/ui/deferDialog";
import { AI_BACKUP_PREFERENCE_KEY, activeContextMessages, retryableUserMessage, retryContextMessages, buildAiContext, changeAiScope, DEFAULT_AI_SHARING, emptyAiStudyStore, entryAiMaterials, type AiConversation, type AiMaterial, type AiSharing, type AiStudyStore } from "./model";
import { deleteAiConversation, discardPendingAiStudyWrites, flushAiStudyWrites, hasPendingAiStudyWrites, listAiConversations, loadAiConversation, loadAiStudyStore, saveAiConversation } from "./storage";
import { assertStudyAiSourcesAllowed, setStudyAiSession } from "./requestPolicy";
import { useStudySelection } from "./activeSelection";
import { requestStudyAi } from "./api";
import OperationError from "../../shared/ui/OperationError";
import { useRequestFeedback, REQUEST_PHASE_LABELS } from "./useRequestFeedback";
import { useChatPanelAccessibility } from "./useChatPanelAccessibility";
import "./studyAi.css";
import { listenForStudyAiOpen } from "./StudyAiButton";
import { useRealExamProtection } from "../exam/services/realExamProtection";
import { readScopedEntry } from "../../hooks/useScopedNotebookWork";
import AiNotebookMaterialSearch from "./AiNotebookMaterialSearch";

const AiMessageContent = lazy(() => import("./AiMessageContent"));
const AiExamComposer = deferDialog(() => import("./AiExamComposer"), "모의고사 구성");
const MESSAGE_PAGE = 32;
const CLOSED_HISTORY_TTL = 30_000;
function newConversation(): AiConversation { return { id: crypto.randomUUID(), title: "새 대화", updatedAt: new Date().toISOString(), messages: [], materials: [], sharing: { ...DEFAULT_AI_SHARING }, contextId: crypto.randomUUID() }; }
export default function StudyAiChat({ entries, selectedEntryId, session, onSaveExam, onStartExam, onSettings, onOpen, scopedCatalog = false, catalogRevision, catalogSubjects, connection, initialOpener }: {
    entries: WrongAnswerEntry[];
    selectedEntryId?: string | null;
    session: ExamSession | null;
    onSaveExam(exam: GeneratedExam): Promise<void> | void;
    onStartExam(exam: GeneratedExam): Promise<void> | void;
    onSettings(): void;
    onOpen?(): void;
    initialOpener?: HTMLButtonElement;
    scopedCatalog?: boolean;
    catalogRevision?: number;
    catalogSubjects?: string[];
    connection?: { available: boolean; pending?: boolean; reason?: string; unsupported?: boolean };
}) {
    const { confirm, prompt } = useAppDialog();
    const [includeBackup, setIncludeBackup] = useState(() => readUiStorageValue(AI_BACKUP_PREFERENCE_KEY) === "true");
    const [open, setOpen] = useState(Boolean(initialOpener));
    const [materialsOpen, setMaterialsOpen] = useState(false);
    const [store, setStore] = useState<AiStudyStore>(emptyAiStudyStore);
    const storeRef = useRef(store);
    const native = isTauri();
    const [conversationList, setConversationList] = useState<Pick<AiConversation, "id" | "title">[]>([]);
    const unseenRef = useRef(0);
    const [unseen, setUnseen] = useState(0);
    const [loadingEarlier, setLoadingEarlier] = useState(false);
    const rememberUnseen = (count: number) => { unseenRef.current = count; setUnseen(count); };
    const persistedIds = useRef(new Set<string>());
    const persistedTimestamp = useRef<{ id: string; updatedAt: string } | undefined>(undefined);
    const rememberTimestamp = (record?: AiConversation) => {
        persistedTimestamp.current = record ? { id: record.id, updatedAt: record.updatedAt } : undefined;
    };
    const pendingSend = useRef<{ conversationId: string; contextId: string; messageId: string; text: string } | null>(null);
    const [activeId, setActiveId] = useState("");
    const [input, setInput] = useState("");
    const [busy, setBusy] = useState(false);
    const feedback = useRequestFeedback();
    const [scopeBusy,setScopeBusy]=useState(false);
    const [loading, setLoading] = useState(true);
    const [loaded, setLoaded] = useState(false);
    const [error, setError] = useState("");
    const [errorKind, setErrorKind] = useState<"record" | "request" | "action">("action");
    const [saveError, setSaveError] = useState("");
    const [composer, setComposer] = useState(false);
    const [scopeNotice, setScopeNotice] = useState("");
    const [maintenance, setMaintenance] = useState(false);
    const maintenanceRef = useRef(false);
    const lock = useRef(false);
    const reloadLock = useRef<symbol | null>(null);
    const generation = useRef(0);
    const controller = useRef<AbortController | null>(null);
    const connectionRef = useRef(connection);
    useLayoutEffect(() => { connectionRef.current = connection; }, [connection]);
    const launcher = useRef<HTMLButtonElement>(null);
    const returnFocus = useRef<HTMLButtonElement>(initialOpener ?? null);
    const [openAttempt, setOpenAttempt] = useState(0);
    const [gate, setGate] = useState<{ key: string; blocked?: boolean }>();
    const gateKey = JSON.stringify([openAttempt, session?.id, session?.status]);
    const gateResult = gate?.key === gateKey ? gate : undefined;
    const canRead = !scopedCatalog || gateResult?.blocked === false;
    useEffect(() => listenForStudyAiOpen(opener => {
        returnFocus.current = opener;
        onOpen?.();
        setOpenAttempt(value => value + 1);
        setOpen(true);
    }), [onOpen]);
    useEffect(() => {
        if (!open || !scopedCatalog) return;
        let active = true;
        void invoke<boolean>("read_notebook_protection").then(blocked => {
            if (active) setGate({ key: gateKey, blocked });
        }).catch(() => { if (active) setGate({ key: gateKey }); });
        const refresh = () => setOpenAttempt(value => value + 1);
        window.addEventListener("focus", refresh);
        return () => { active = false; window.removeEventListener("focus", refresh); };
    }, [open, scopedCatalog, gateKey]);
    const panelRef = useRef<HTMLElement>(null);
    const compact = useChatPanelAccessibility(open, panelRef, returnFocus);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const followLatest = useRef(true);
    const scroll = useRef<HTMLDivElement>(null);
    const transcriptContent = useRef<HTMLDivElement>(null);
    const latestScrollTop = useRef<number | null>(null);
    const [transcriptWindow, setTranscriptWindow] = useState({ id: "", limit: 32 });
    const transcriptAnchor = useRef<{ height: number; top: number } | null>(null);
    const active = store.conversations.find(c => c.id === activeId);
    const selection = useStudySelection();
    const protection = useRealExamProtection();
    const realActive = protection.sessions.length > 0 || (session?.mode === "real" && session.status === "in_progress");
    useLayoutEffect(() => {
        setStudyAiSession(session);
        const current = storeRef.current.conversations.find(c => c.id === activeId);
        try { assertStudyAiSourcesAllowed(current?.materials.map(m => m.source.sourceEntryId) ?? []); }
        catch {
            const epoch = ++generation.current;
            controller.current?.abort(); lock.current = false;
            queueMicrotask(() => { if (epoch === generation.current) setScopeBusy(false); });
        }
    }, [session, activeId, protection]);
    useEffect(() => () => setStudyAiSession(null), []);
    const blockedIds = protection.sourceIds;
    const [scopedSource, setScopedSource] = useState<{ key: string; entry: WrongAnswerEntry | null }>();
    const sourceKey = JSON.stringify([selectedEntryId, catalogRevision, openAttempt]);
    useEffect(() => {
        if (!scopedCatalog || !canRead || !open || !materialsOpen || !selectedEntryId) return;
        let active = true;
        void readScopedEntry(selectedEntryId).then(entry => {
            if (active) setScopedSource({ key: sourceKey, entry });
        }).catch(() => { if (active) setScopedSource({ key: sourceKey, entry: null }); });
        return () => { active = false; };
    }, [scopedCatalog, canRead, open, materialsOpen, selectedEntryId, sourceKey]);
    const available = useMemo(() => {
        if (!open || !materialsOpen || !canRead || protection.unavailable) return [];
        const sources = scopedCatalog
            ? scopedSource?.key === sourceKey && scopedSource.entry ? [scopedSource.entry] : []
            : entries;
        return sources.filter(e => !blockedIds.has(e.id)).flatMap(entryAiMaterials)
            .filter(material => !blockedIds.has(material.source.sourceEntryId));
    }, [open, materialsOpen, canRead, entries, blockedIds, protection.unavailable, scopedCatalog, scopedSource, sourceKey]);
    const currentMaterials = useMemo(() => {
        if (session) {
            if ((session.mode === "real" && session.status === "in_progress") || protection.unavailable)
                return [];
            const q = session.questions[session.currentQuestionIndex];
            if (!q)
                return [];
            if (blockedIds.has(q.sourceReference?.sourceEntryId ?? q.sourceEntryId ?? session.entryId)) return [];
            return [{ id: `session:${session.id}:${q.id}`, source: q.sourceReference ?? { sourceEntryId: q.sourceEntryId ?? session.entryId, sourceEntryTitle: session.title, sourceQuestionNumber: q.sourceQuestionNumber ?? q.questionNumber, sourceStatus: "snapshot_only" as const }, snapshot: structuredClone(q), groupMemberIds: q.stimulusGroupId ? session.questions.filter(other => other.stimulusGroupId === q.stimulusGroupId).map(other => `session:${session.id}:${other.id}`) : undefined, units: [] }] satisfies AiMaterial[];
        }
        if (!selectedEntryId)
            return [];
        const choices = available.filter(m => m.source.sourceEntryId === selectedEntryId);
        const number = selection?.entryId === selectedEntryId ? selection.questionNumber : undefined;
        return number ? choices.filter(m => normalizeQuestionNumber(m.source.sourceQuestionNumber) === normalizeQuestionNumber(number)) : choices.length === 1 ? choices : [];
    }, [session, selectedEntryId, available, selection, blockedIds, protection.unavailable]);
    const readVisibleStore = async () => {
        if (!native) {
            const next = await loadAiStudyStore();
            const list = next.conversations.map(({ id, title }) => ({ id, title }));
            return { next, list, id: list.some(item => item.id === activeId) ? activeId : list[0]?.id ?? "", unseen: 0 };
        }
        const list = await listAiConversations();
        const id = list.some(item => item.id === activeId) ? activeId : list[0]?.id ?? "";
        const page = id ? await loadAiConversation(id, MESSAGE_PAGE) : undefined;
        if (page && !page.record) throw new Error("대화 목록이 변경되었습니다. 기록을 다시 불러오세요.");
        const next: AiStudyStore = { version: 1, conversations: page?.record ? [page.record] : [] };
        return { next, list, id, unseen: (page?.total ?? 0) - (page?.record?.messages.length ?? 0) };
    };
    const applyVisibleStore = (result: Awaited<ReturnType<typeof readVisibleStore>>) => {
        persistedIds.current = new Set(result.list.map(c => c.id));
        storeRef.current = result.next;
        rememberTimestamp(result.next.conversations.find(item => item.id === result.id));
        setStore(result.next);
        setConversationList(result.list);
        setActiveId(result.id);
        rememberUnseen(result.unseen);
    };
    const reload = async (allowDiscard = false) => {
        if (lock.current || reloadLock.current || maintenanceRef.current) return;
        const readId = Symbol("chat-read");
        reloadLock.current = readId;
        const epoch = ++generation.current;
        try {
            if (hasPendingAiStudyWrites() && (!allowDiscard || !(await confirm({ title: "저장된 기록으로 돌아가기", message: "기기에 저장하지 못한 대화가 있습니다. 저장 재시도로 보존할 수 있습니다. 미저장 변경을 버리고 마지막 저장본을 불러올까요?" })))) {
                setSaveError("미저장 기록을 보존했습니다. 저장 재시도를 먼저 실행하세요.");
                return;
            }
            setLoading(true);
            const result = await readVisibleStore();
            if (epoch !== generation.current)
                return;
            if (allowDiscard) discardPendingAiStudyWrites();
            applyVisibleStore(result);
            setLoaded(true);
            setSaveError("");
            setError("");
            pendingSend.current = null;
        }
        catch (e) {
            if (epoch === generation.current) {
                setLoaded(false);
                setErrorKind("record");
                setError(e instanceof Error ? e.message : "대화 불러오기 실패");
            }
        }
        finally {
            if (reloadLock.current === readId) {
                reloadLock.current = null;
                setLoading(false);
                if (epoch !== generation.current) {
                    setLoaded(false);
                    setErrorKind("record");
                    setError("자료 보호 상태가 바뀌어 대화 불러오기를 중단했습니다. 기록을 다시 불러오세요.");
                }
            }
        }
    };
    const reloadRef = useRef(reload);
    useLayoutEffect(() => { reloadRef.current = reload; });
    useEffect(() => {
        const generationRef = generation;
        if (!scopedCatalog) void reloadRef.current();
        const handle = (event: Event) => {
            const blocked = (event as CustomEvent<boolean>).detail;
            maintenanceRef.current = blocked;
            setMaintenance(blocked);
            if (blocked) {
                generation.current++;
                reloadLock.current = null;
                controller.current?.abort();
                setBusy(false);
                setScopeBusy(false);
                lock.current = false;
            }
            else if (!hasPendingAiStudyWrites())
                void reloadRef.current();
        };
        window.addEventListener("ai-study-maintenance", handle);
        return () => { generationRef.current++; reloadLock.current = null; controller.current?.abort(); window.removeEventListener("ai-study-maintenance", handle); };
    }, [scopedCatalog]);
    useEffect(() => {
        if (scopedCatalog && open && canRead && !loaded) void reloadRef.current();
    }, [scopedCatalog, open, canRead, loaded]);
    useEffect(() => {
        if (open && canRead)
            inputRef.current?.focus();
    }, [open, canRead]);
    useEffect(() => {
        if (!native || open || composer || busy || scopeBusy || loading || !loaded) return;
        const timer = window.setTimeout(() => {
            if (lock.current || reloadLock.current || hasPendingAiStudyWrites()) return;
            const empty = emptyAiStudyStore();
            storeRef.current = empty;
            setStore(empty);
            setConversationList([]);
            rememberTimestamp();
            setLoaded(false);
        }, CLOSED_HISTORY_TTL);
        return () => window.clearTimeout(timer);
    }, [native, open, composer, busy, scopeBusy, loading, loaded]);
    const visibleMessageLimit = transcriptWindow.id === activeId ? transcriptWindow.limit : MESSAGE_PAGE;
    const revealEarlierMessages = async () => {
        if (!active || loadingEarlier || lock.current || reloadLock.current) return;
        const epoch = generation.current;
        if (native && unseenRef.current > 0 && active.messages.length <= visibleMessageLimit) {
            lock.current = true;
            setLoadingEarlier(true);
            try {
                const page = await loadAiConversation(active.id, MESSAGE_PAGE, active.messages.length);
                if (epoch !== generation.current) return;
                if (!page.record || page.total !== active.messages.length + unseenRef.current
                    || page.record.updatedAt !== active.updatedAt) throw new Error("대화 기록이 변경되었습니다. 기록을 다시 불러오세요.");
                const record = { ...active, messages: [...page.record.messages, ...active.messages] };
                const next = { ...storeRef.current, conversations: [record] };
                storeRef.current = next;
                setStore(next);
                rememberUnseen(page.total - record.messages.length);
            } finally {
                if (epoch === generation.current) lock.current = false;
                setLoadingEarlier(false);
            }
        }
        const list = scroll.current;
        if (list) transcriptAnchor.current = { height: list.scrollHeight, top: list.scrollTop };
        followLatest.current = false;
        setTranscriptWindow({ id: activeId, limit: visibleMessageLimit + MESSAGE_PAGE });
    };
    useLayoutEffect(() => {
        followLatest.current = true;
        transcriptAnchor.current = null;
        latestScrollTop.current = null;
    }, [activeId, open]);
    useLayoutEffect(() => {
        const list = scroll.current;
        const anchor = transcriptAnchor.current;
        if (list && anchor) {
            list.scrollTop = anchor.top + list.scrollHeight - anchor.height;
            transcriptAnchor.current = null;
        }
    }, [visibleMessageLimit]);
    useLayoutEffect(() => {
        const list = scroll.current;
        const content = transcriptContent.current;
        if (!open || materialsOpen || !list || !content) return;
        const scrollToLatest = () => {
            if (!followLatest.current) return;
            list.scrollTop = list.scrollHeight;
            latestScrollTop.current = list.scrollTop;
        };
        scrollToLatest();
        if (typeof ResizeObserver === "undefined") return;
        // Lazy math rendering and font loading can change the transcript after React commits.
        const observer = new ResizeObserver(scrollToLatest);
        observer.observe(content);
        observer.observe(list);
        return () => observer.disconnect();
    }, [open, materialsOpen, activeId]);
    const publishConversation = (next: AiConversation) => {
        const retained = native ? { ...next, messages: next.messages.slice(-visibleMessageLimit) } : next;
        if (native) rememberUnseen(next.messages.length - retained.messages.length);
        storeRef.current = { ...storeRef.current, conversations: [retained, ...storeRef.current.conversations.filter(c => !native && c.id !== next.id)] };
        setStore(storeRef.current);
    };
    const loadEarlierForWrite = async (next: AiConversation) => {
        if (!native || !unseenRef.current || !persistedIds.current.has(next.id)) return next;
        const { record } = await loadAiConversation(next.id);
        const first = record?.messages.findIndex(message => message.id === next.messages[0]?.id) ?? -1;
        const visible = storeRef.current.conversations.find(item => item.id === next.id);
        if (!record || first < 0 || record.updatedAt !== visible?.updatedAt) {
            throw new Error("대화 기록이 변경되었습니다. 기록을 다시 불러오세요.");
        }
        return { ...next, messages: [...record.messages.slice(0, first), ...next.messages] };
    };
    const updateConversation = async (next: AiConversation, complete = false) => {
        const record = complete ? next : await loadEarlierForWrite(next);
        const previous = persistedTimestamp.current?.id === record.id ? persistedTimestamp.current.updatedAt : undefined;
        const clock = Date.now();
        const timestamp = Date.parse(previous ?? "");
        const full = native ? { ...record, updatedAt: new Date(Number.isFinite(timestamp) ? Math.max(clock, timestamp + 1) : clock).toISOString() } : record;
        publishConversation(full);
        setConversationList(list => [{ id: full.id, title: full.title }, ...list.filter(item => item.id !== full.id)]);
        try {
            await saveAiConversation(full, !persistedIds.current.has(full.id), previous);
            persistedIds.current.add(next.id);
            rememberTimestamp(full);
            if (!hasPendingAiStudyWrites()) setSaveError("");
        }
        catch (e) {
            setSaveError(e instanceof Error ? e.message : "대화 저장 실패");
            throw e;
        }
        return full;
    };
    const retrySave = async () => {
        if (lock.current || maintenance) return;
        const epoch = generation.current;
        lock.current = true;
        try {
            await flushAiStudyWrites(); const saved = await readVisibleStore();
            if (epoch !== generation.current) return;
            applyVisibleStore(saved);
            setSaveError(""); setError(""); setLoaded(true); setLoading(false);
        }
        catch (e) { setSaveError(e instanceof Error ? e.message : "대화 저장 실패"); }
        finally { lock.current = false; }
    };
    const run = (task: Promise<unknown>) => { void task.catch(e => { setErrorKind("action"); setError(e instanceof Error ? e.message : String(e)); }); };
    const chooseConversation = async (id: string) => {
        if (lock.current || reloadLock.current || maintenance || !loaded) return;
        const epoch = ++generation.current;
        if (native) {
            lock.current = true;
            setLoading(true);
            try {
                const page = id ? await loadAiConversation(id, MESSAGE_PAGE) : undefined;
                if (epoch !== generation.current) return;
                if (page && !page.record) throw new Error("대화를 찾을 수 없습니다. 기록을 다시 불러오세요.");
                const next: AiStudyStore = { version: 1, conversations: page?.record ? [page.record] : [] };
                storeRef.current = next;
                rememberTimestamp(page?.record ?? undefined);
                setStore(next);
                rememberUnseen((page?.total ?? 0) - (page?.record?.messages.length ?? 0));
            } finally {
                if (epoch === generation.current) { lock.current = false; setLoading(false); }
            }
        }
        setActiveId(id);
        setTranscriptWindow({ id, limit: MESSAGE_PAGE });
        setError("");
        setInput("");
        setScopeNotice("");
    };
    const startNew = async () => {
        if (lock.current || reloadLock.current || !loaded || loading || maintenance)
            return;
        lock.current = true;
        try {
            const next = newConversation();
            setActiveId(next.id);
            await updateConversation(next);
            setInput(""); setError(""); setScopeNotice("");
            inputRef.current?.focus();
        } finally { lock.current = false; }
    };
    const changeScope = async (materials: AiMaterial[], sharing: AiSharing) => {
        if (lock.current || reloadLock.current || maintenance || !loaded)
            return;
        const epoch = generation.current;
        const scopeOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        lock.current = true;setScopeBusy(true);
        try {
            if (sharing.images && !(storeRef.current.conversations.find(c => c.id === activeId)?.sharing.images) && !(await confirm({ title: "그림 입력 지원 확인", message: "연결한 모델이 그림 입력을 지원하는지 확인하세요. 그림을 API로 전송할까요?" })))
                return;
            if ((sharing.answers || sharing.explanations) && !(await confirm({ title: "정답·해설 공유 허용", message: "선택한 문항의 정답·해설을 API 제공자에게 전송하도록 허용할까요?" })))
                return;
            if (epoch !== generation.current)
                return;
            assertStudyAiSourcesAllowed(materials.map(m => m.source.sourceEntryId));
            const current = storeRef.current.conversations.find(c => c.id === activeId) ?? newConversation();
            const next = changeAiScope(current, materials, sharing);
            await updateConversation(next);
            setActiveId(next.id);
            setScopeNotice(current.messages.length ? "공유할 자료가 바뀌었습니다. 다음 질문부터 새 자료로 대화를 이어갑니다. 이전 대화는 이 기기의 기록에 남습니다." : "");
        }
        finally {
            if (epoch === generation.current) {
                lock.current = false;setScopeBusy(false);
                window.requestAnimationFrame(() => {
                    if (epoch !== generation.current || document.querySelector('[data-dialog-layer]') || !panelRef.current?.contains(scopeOpener)) return;
                    if (document.activeElement === document.body) scopeOpener?.focus();
                });
            }
        }
    };
    const send = async (text = input, retry?: { conversationId: string; contextId: string; messageId: string }) => {
        // Check before creating or persisting a turn; the input remains editable.
        if (!connectionRef.current?.available || connectionRef.current.pending) return;
        if (lock.current || reloadLock.current || !loaded || loading || maintenance || !text.trim())
            return;
        followLatest.current = true;
        lock.current = true;
        inputRef.current?.focus();
        setBusy(true);
        feedback.update("saving-question");
        setError("");
        const abort = new AbortController();
        controller.current = abort;
        const epoch = generation.current;
        let c = storeRef.current.conversations.find(c => c.id === activeId) ?? newConversation();
        const pending = pendingSend.current;
        const target = retry ?? (pending?.conversationId === c.id && pending.contextId === c.contextId && pending.text === text.trim() ? pending : undefined);
        const assistantId = crypto.randomUUID();
        let accumulated = "";
        try {
            if (scopedCatalog && await invoke<boolean>("read_notebook_protection")) {
                throw new Error("실전 시험을 마친 뒤 AI에 질문할 수 있습니다.");
            }
            if (abort.signal.aborted || epoch !== generation.current) return;
            if (hasPendingAiStudyWrites()) throw new Error("미저장 기록의 저장 재시도를 먼저 실행하세요.");
            c = await loadEarlierForWrite(c);
            if (abort.signal.aborted || epoch !== generation.current) return;
            assertStudyAiSourcesAllowed(c.materials.map(m => m.source.sourceEntryId));
            const context = buildAiContext(c.materials, c.sharing);
            let messages: ReturnType<typeof activeContextMessages>;
            if (target) {
                if (target.conversationId !== c.id || target.contextId !== c.contextId) throw new Error("문맥이 변경되어 이전 질문을 재전송하지 않았습니다.");
                messages = retryContextMessages(c, target.messageId);
            } else {
                const messageId = crypto.randomUUID();
                pendingSend.current = { conversationId: c.id, contextId: c.contextId, messageId, text: text.trim() };
                c = { ...c, title: c.messages.length ? c.title : text.trim().slice(0, 36), updatedAt: new Date().toISOString(), messages: [...c.messages, { id: messageId, role: "user", text: text.trim(), contextId: c.contextId, status: "complete" }] };
                messages = activeContextMessages(c);
            }
            if (messages.length > 60) throw new Error("대화가 길어졌습니다. 새 대화로 시작하세요.");
            c = { ...c, messages: [...c.messages, { id: assistantId, role: "assistant", text: "", contextId: c.contextId, status: "stopped" }] };
            setActiveId(c.id);
            c = await updateConversation(c, true);
            if (epoch !== generation.current)
                return;
            assertStudyAiSourcesAllowed(c.materials.map(m => m.source.sourceEntryId));
            if (abort.signal.aborted) throw new DOMException("취소했습니다.", "AbortError");
            if (!connectionRef.current?.available || connectionRef.current.pending) throw new Error(connectionRef.current?.reason || "AI 연결 설정을 확인하세요.");
            if (!retry) setInput(draft => draft === text ? "" : draft);
            pendingSend.current = null;
            feedback.update("waiting");
            const response = await requestStudyAi({ context: context.text, images: context.images, messages, sourceEntryIds: c.materials.map(m => m.source.sourceEntryId) }, abort.signal, delta => {
                if (epoch !== generation.current || abort.signal.aborted)
                    return;
                accumulated += delta;
                feedback.update("receiving");
                const next = { ...c, messages: c.messages.map(m => m.id === assistantId ? { ...m, text: accumulated } : m) };
                publishConversation(next);
            });
            if (epoch !== generation.current)
                return;
            if (abort.signal.aborted) throw new DOMException("취소했습니다.", "AbortError");
            assertStudyAiSourcesAllowed(c.materials.map(m => m.source.sourceEntryId));
            feedback.update("saving-result");
            await updateConversation({ ...c, messages: c.messages.map(m => m.id === assistantId ? { ...m, text: response, status: "complete" } : m) }, true);
        }
        catch (e) {
            if (epoch !== generation.current)
                return;
            if (!hasPendingAiStudyWrites() && c.messages.some(m => m.id === assistantId)) {
                try {
                    await updateConversation({ ...c, messages: c.messages.map(m => m.id === assistantId ? { ...m, text: accumulated || (abort.signal.aborted ? "응답을 중지했습니다." : "응답에 실패했습니다."), status: abort.signal.aborted ? "stopped" : "failed" } : m) }, true);
                }
                catch { /* The persistent save error remains visible with retry. */ }
            }
            if (!abort.signal.aborted) {
                setErrorKind("request");
                setError(e instanceof Error ? e.message : "AI 요청 실패");
            }
        }
        finally {
            if (controller.current === abort) {
                feedback.update("idle");
                setBusy(false);
                lock.current = false;
                controller.current = null;
            }
        }
    };
    const returnToChat = () => {
        setMaterialsOpen(false);
        panelRef.current?.querySelector<HTMLElement>(".ai-material-picker > summary")?.focus();
    };
    const shouldRestoreFocus = useRef(false);
    useEffect(() => {
        if (open || !shouldRestoreFocus.current) return;
        const frame = window.requestAnimationFrame(() => {
            shouldRestoreFocus.current = false;
            const opener = returnFocus.current;
            const target = opener?.isConnected ? opener : launcher.current;
            target?.focus({ preventScroll: true });
        });
        return () => window.cancelAnimationFrame(frame);
    }, [open]);

    const close = () => {
        shouldRestoreFocus.current = true;
        setOpen(false);
        setScopedSource(undefined);
    };
    const materialCount = active?.materials.length ?? 0;
    const retryMessage = active && retryableUserMessage(active);
    const prompts = materialCount
        ? ["첫 단계의 힌트만 줘", "이 문제에 필요한 개념을 설명해 줘"]
        : ["오답을 복습하는 방법을 알려 줘", "일차함수의 기울기를 예시로 설명해 줘"];
    const panel =
      open &&
      (!canRead ? (
        <aside
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-label="AI 학습 대화"
          aria-modal={compact}
          className="study-ai-panel"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
              event.stopPropagation();
              close();
            }
          }}
        >
          <p role="status">
            {!gateResult
              ? "시험 기록을 확인하는 중…"
              : gateResult.blocked
                ? "실전 시험을 마친 뒤 대화를 열 수 있습니다."
                : "시험 기록을 확인하지 못했습니다."}
          </p>
          {gateResult && (
            <button type="button" onClick={() => setOpenAttempt((value) => value + 1)}>
              다시 확인
            </button>
          )}
          <button type="button" onClick={close}>
            닫기
          </button>
        </aside>
      ) : (
        <aside
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-label="AI 학습 대화"
          aria-modal={compact}
          className={`study-ai-panel ${materialsOpen ? "study-ai-panel--materials" : ""}`}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              if (materialsOpen) returnToChat();
              else close();
            } else if (["ArrowLeft", "ArrowRight"].includes(e.key)) e.stopPropagation();
          }}
        >
          <header className="ai-chat-heading">
            <MessageCircle size={20} aria-hidden="true" />
            <h2>{materialsOpen ? "문항 첨부" : "AI 학습 대화"}</h2>
            {materialsOpen ? (
              <button type="button" onClick={returnToChat}>
                대화로 돌아가기
              </button>
            ) : (
              <>
                {connection?.available && (
                  <button
                    type="button"
                    aria-label="API 설정"
                    title="API 설정"
                    onClick={() => {
                      close();
                      onSettings();
                    }}
                  >
                    <Settings size={17} />
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy || !loaded || loading || maintenance}
                  onClick={() => run(startNew())}
                >
                  <PenLine size={15} /> 새 대화
                </button>
              </>
            )}
            <button type="button" className="study-ai-close" aria-label="AI 대화 닫기" title="닫기" onClick={close}>
              <X size={19} />
            </button>
          </header>
          {!materialsOpen && (
            <details className="ai-conversation-management">
              <summary>
                <History size={16} aria-hidden="true" /> 대화 기록 <span>{active?.title ?? "새 대화"}</span>
              </summary>
              <div className="ai-inline-actions">
                <select
                  aria-label="대화 기록"
                  value={activeId}
                  disabled={busy || loading || maintenance}
                  onChange={(e) => run(chooseConversation(e.target.value))}
                >
                  <option value="">새 대화</option>
                  {conversationList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
                {active && (
                  <>
                    <button
                      type="button"
                      disabled={busy || maintenance}
                      onClick={() =>
                        run(
                          (async () => {
                            if (lock.current || reloadLock.current || !loaded) return;
                            const epoch = generation.current;
                            lock.current = true;
                            try {
                              const name = await prompt({
                                title: "대화 이름",
                                message: "대화 이름을 입력하세요.",
                                defaultValue: active.title,
                              });
                              const latest = storeRef.current.conversations.find((c) => c.id === active.id);
                              if (epoch === generation.current && name?.trim() && latest)
                                await updateConversation({ ...latest, title: name.trim() });
                            } finally {
                              if (epoch === generation.current) lock.current = false;
                            }
                          })(),
                        )
                      }
                    >
                      이름 변경
                    </button>
                    <button
                      type="button"
                      disabled={busy || maintenance}
                      onClick={() =>
                        run(
                          (async () => {
                            if (lock.current || reloadLock.current || !loaded) return;
                            const epoch = generation.current;
                            lock.current = true;
                            try {
                              if (
                                await confirm({
                                  title: "대화 삭제",
                                  message: "이 기기의 대화와 첨부 기록을 삭제할까요?",
                                })
                              ) {
                                if (epoch !== generation.current) return;
                                await deleteAiConversation(active.id);
                                if (epoch !== generation.current) return;
                                const next = {
                                  ...storeRef.current,
                                  conversations: storeRef.current.conversations.filter((c) => c.id !== active.id),
                                  drafts: storeRef.current.drafts?.filter(
                                    (d) => d.id !== `conversation:${active.id}`,
                                  ),
                                };
                                persistedIds.current.delete(active.id);
                                storeRef.current = next;
                                setStore(next);
                                setActiveId("");
                                setConversationList((list) => list.filter((item) => item.id !== active.id));
                                rememberUnseen(0);
                              }
                            } finally {
                              if (epoch === generation.current) lock.current = false;
                            }
                          })(),
                        )
                      }
                    >
                      삭제
                    </button>
                  </>
                )}
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={includeBackup}
                  disabled={busy || maintenance}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    const saved = writeUiStorageValue(AI_BACKUP_PREFERENCE_KEY, String(checked), () => {
                      setErrorKind("action");
                      setError("백업 포함 설정을 저장하지 못했습니다.");
                    });
                    if (saved) setIncludeBackup(checked);
                  }}
                />
                수동 백업에 대화·첨부 자료 포함
              </label>
              <p>대화는 이 기기에 저장됩니다. API 사용 요금은 연결한 제공자 계정에 청구됩니다.</p>
            </details>
          )}
          <div
            className="ai-messages"
            ref={scroll}
            role="log"
            aria-label="대화 메시지"
            onScroll={(event) => {
              const list = event.currentTarget;
              if (followLatest.current && list.scrollTop === latestScrollTop.current) return;
              followLatest.current = list.scrollHeight - list.clientHeight - list.scrollTop < 48;
            }}
          >
            <div className="ai-transcript-content" ref={transcriptContent}>
              {loading && <p>대화 불러오는 중…</p>}
              {scopeNotice && (
                <p className="ai-scope-notice" role="status">
                  {scopeNotice}
                </p>
              )}
              {!loading && loaded && !active?.messages.length && (
                <div className="ai-chat-welcome">
                  <h3>{materialCount ? "이 문항에서 어디가 막혔나요?" : "무엇을 공부하고 있나요?"}</h3>
                  <p>
                    {materialCount
                      ? `첨부한 ${materialCount}개 문항을 보며 힌트나 풀이를 도와드릴게요.`
                      : "궁금한 개념을 물어보세요. 풀던 문제의 힌트가 필요하면 아래에서 문항을 첨부하세요."}
                  </p>
                  {!input && (
                    <div className="ai-prompt-options" aria-label="질문 예시">
                      {prompts.map((question) => (
                        <button
                          type="button"
                          key={question}
                          onClick={() => {
                            setInput(question);
                            inputRef.current?.focus();
                          }}
                        >
                          {question}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {active && (active.messages.length > visibleMessageLimit || unseen > 0) && (
                <button
                  type="button"
                  disabled={busy || loading || loadingEarlier}
                  onClick={() => run(revealEarlierMessages())}
                >
                  이전 대화 더 보기
                </button>
              )}
              {active?.messages.slice(-visibleMessageLimit).map((m) => {
                const responding = busy && m.role === "assistant" && m.id === active.messages.at(-1)?.id;
                const hiddenByExam =
                  (protection.unavailable || blockedIds.size > 0) &&
                  [
                    ...active.materials,
                    ...(active.contexts?.find((ctx) => ctx.id === m.contextId)?.materials ?? []),
                  ].some((material) => protection.unavailable || blockedIds.has(material.source.sourceEntryId));
                return (
                  <article key={m.id} className={`ai-message ai-message--${m.role}`}>
                    <strong>{m.role === "user" ? "나" : "학습 AI"}</strong>
                    {m.contextId !== active.contextId && <small>이전 문맥 · 재전송하지 않음</small>}
                    <Suspense
                      fallback={
                        hiddenByExam
                          ? "진행 중 실전 시험에 연결된 이전 대화는 제출 후 확인할 수 있습니다."
                          : m.text || (responding ? "답변을 준비하고 있어요…" : "")
                      }
                    >
                      <AiMessageContent
                        text={
                          hiddenByExam
                            ? "진행 중 실전 시험에 연결된 이전 대화는 제출 후 확인할 수 있습니다."
                            : m.text || (responding ? "답변을 준비하고 있어요…" : "")
                        }
                      />
                    </Suspense>
                    {!responding && (m.status === "failed" || m.status === "stopped") && (
                      <small>{m.status === "failed" ? "실패" : "중지"} · 다음 요청에 포함하지 않음</small>
                    )}
                  </article>
                );
              })}
              {!busy && retryMessage && active && (
                <button
                  type="button"
                  disabled={!connection?.available || connection.pending || scopeBusy || maintenance}
                  onClick={() =>
                    void send(retryMessage.text, {
                      conversationId: active.id,
                      contextId: active.contextId,
                      messageId: retryMessage.id,
                    })
                  }
                >
                  마지막 질문 재시도
                </button>
              )}
            </div>
          </div>
          <div className="ai-chat-controls">
            {materialsOpen && (
              <div className="ai-inline-actions">
                <button
                  type="button"
                  disabled={busy || maintenance || !currentMaterials.length}
                  onClick={() =>
                    run(
                      changeScope(
                        [
                          ...new Map(
                            [...(active?.materials ?? []), ...currentMaterials].map((m) => [m.id, m]),
                          ).values(),
                        ],
                        active?.sharing ?? DEFAULT_AI_SHARING,
                      ),
                    )
                  }
                >
                  현재 문항 추가
                </button>
                <button
                  type="button"
                  disabled={
                    busy ||
                    maintenance ||
                    !selection?.selectedNumbers.length ||
                    selection.entryId !== selectedEntryId
                  }
                  onClick={() =>
                    run(
                      changeScope(
                        [
                          ...new Map(
                            [
                              ...(active?.materials ?? []),
                              ...available.filter(
                                (m) =>
                                  m.source.sourceEntryId === selection?.entryId &&
                                  selection.selectedNumbers
                                    .map(normalizeQuestionNumber)
                                    .includes(normalizeQuestionNumber(m.source.sourceQuestionNumber)),
                              ),
                            ].map((m) => [m.id, m]),
                          ).values(),
                        ],
                        active?.sharing ?? DEFAULT_AI_SHARING,
                      ),
                    )
                  }
                >
                  선택 문항 추가
                </button>
              </div>
            )}
            <AiMaterialPicker
              summaryLabel={materialCount ? `첨부한 문항 ${materialCount}개` : "문항 첨부"}
              open={materialsOpen}
              onOpenChange={setMaterialsOpen}
              available={available}
              selected={active?.materials ?? []}
              sharing={active?.sharing ?? DEFAULT_AI_SHARING}
              disabled={busy || scopeBusy || !loaded || maintenance}
              onChange={(m, s) => run(changeScope(m, s))}
              catalog={
                scopedCatalog ? (
                  materialsOpen ? (
                    <AiNotebookMaterialSearch
                      disabled={busy || scopeBusy || !loaded || maintenance}
                      selected={active?.materials ?? []}
                      onAdd={(material) =>
                        changeScope(
                          [...(active?.materials ?? []).filter((item) => item.id !== material.id), material],
                          active?.sharing ?? DEFAULT_AI_SHARING,
                        )
                      }
                    />
                  ) : null
                ) : undefined
              }
            />
            {materialCount > 0 && (
              <small className="ai-sharing-summary">
                공유할 정보 ·{" "}
                {Object.entries(active?.sharing ?? DEFAULT_AI_SHARING)
                  .filter(([, value]) => value)
                  .map(([key]) => SHARING_LABELS[key as keyof AiSharing])
                  .join(" / ") || "출처 정보만"}
              </small>
            )}
            {materialsOpen && realActive && <small>진행 중 실전 시험의 자료는 첨부할 수 없습니다.</small>}
            {materialsOpen && active?.materials.length ? (
              <div className="ai-composition-card">
                <strong>첨부한 문제로 모의고사 구성</strong>
                <p>조건과 선정 이유를 검토한 뒤 저장합니다.</p>
                <button
                  type="button"
                  disabled={
                    busy || maintenance || active.materials.some((m) => blockedIds.has(m.source.sourceEntryId))
                  }
                  onClick={() => {
                    setComposer(true);
                    setOpen(false);
                    setScopedSource(undefined);
                  }}
                >
                  {active.proposal?.status === "ready" ? "저장한 구성 다시 보기" : "AI 구성안 만들기"}
                  {active.proposal && active.proposal.status !== "ready" ? " · 초안 이어서" : ""}
                </button>
              </div>
            ) : null}
          </div>
          <footer className="ai-chat-footer">
            {!busy && (maintenance || loading || scopeBusy || !loaded) && (
              <p role="status">
                {maintenance
                  ? "백업·복원 중에는 전송할 수 없습니다. 작업이 끝난 뒤 다시 시도하세요."
                  : loading
                    ? "대화 기록을 불러오는 중입니다. 완료 후 전송할 수 있습니다."
                    : scopeBusy
                      ? "AI가 볼 자료 범위를 변경하는 중입니다. 완료 후 전송할 수 있습니다."
                      : "대화 기록을 불러오지 못해 전송을 막았습니다. 기록을 다시 불러오세요."}
              </p>
            )}
            {busy && feedback.phase !== "idle" && (
              <div role="status" className="ai-request-feedback">
                {REQUEST_PHASE_LABELS[feedback.phase]}…
                {feedback.phase === "waiting" && feedback.elapsed >= 10 && (
                  <span>
                    {" "}
                    {feedback.elapsed}초 경과 · 응답을 기다리고 있습니다. 아래에서 응답을 중지할 수 있습니다.
                  </span>
                )}
              </div>
            )}
            {!connection?.available && (
              <div className="ai-connection-notice" role="status">
                {connection?.reason || "AI 연결 상태를 확인할 수 없습니다."}
                {!connection?.pending && !connection?.unsupported && (
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      onSettings();
                    }}
                  >
                    AI 연결 설정
                  </button>
                )}
              </div>
            )}
            <div className="ai-chat-errors">
              {error && (
                <div className="form-error">
                  {errorKind === "request" ? (
                    <OperationError message={error} />
                  ) : (
                    <span role="alert">{error}</span>
                  )}
                  {errorKind === "record" && (
                    <button type="button" disabled={busy || maintenance} onClick={() => run(reload(true))}>
                      기록 다시 불러오기
                    </button>
                  )}
                  {errorKind === "request" && /설정|API 키|인증|401|403/.test(error) && (
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        onSettings();
                      }}
                    >
                      API 설정 확인
                    </button>
                  )}
                </div>
              )}
              {saveError && (
                <div role="alert" className="form-error">
                  기기에 저장하지 못했습니다: {saveError}
                  <button type="button" disabled={busy || maintenance} onClick={() => run(retrySave())}>
                    저장 재시도
                  </button>
                  <button type="button" disabled={busy || maintenance} onClick={() => run(reload(true))}>
                    저장본으로 돌아가기
                  </button>
                </div>
              )}
            </div>
            <form
              className="ai-chat-compose"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <textarea
                ref={inputRef}
                aria-label="메시지"
                aria-describedby="ai-chat-keys"
                placeholder="메시지를 입력하세요…"
                rows={2}
                value={input}
                disabled={maintenance}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    e.nativeEvent.keyCode !== 229
                  ) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <div className="ai-compose-actions">
                <small id="ai-chat-keys">Enter로 전송 · Shift+Enter로 줄바꿈</small>
                {busy ? (
                  <button type="button" onClick={() => controller.current?.abort()}>
                    <Square size={14} /> 응답 중지
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={
                      !connection?.available ||
                      connection.pending ||
                      scopeBusy ||
                      !loaded ||
                      loading ||
                      maintenance ||
                      !input.trim()
                    }
                  >
                    <ArrowUp size={16} /> 전송
                  </button>
                )}
              </div>
            </form>
          </footer>
        </aside>
      ));
    const resumeChat = () => {
        setComposer(false);
        setOpenAttempt(value => value + 1);
        setOpen(true);
    };
    return <>
        {createPortal(<>
            <button ref={launcher} type="button" className="study-ai-launcher" aria-label="AI 학습 대화 열기"
                aria-expanded={open} title="AI 학습 대화 열기" onClick={event => {
                    returnFocus.current = event.currentTarget;
                    if (open) close();
                    else {
                        onOpen?.();
                        setOpenAttempt(value => value + 1);
                        setOpen(true);
                    }
                }}><MessageCircle size={18} aria-hidden="true" /> AI 대화</button>
            {panel}
        </>, document.body)}
        {composer && active && <AiExamComposer scopedCatalog={scopedCatalog} catalogSubjects={catalogSubjects} draftId={`conversation:${active.id}`} entries={entries.filter(e => !blockedIds.has(e.id))}
                initialMaterials={active.materials} initialProposal={active.proposal}
                onProposal={async exam => {
                    const current = storeRef.current.conversations.find(c => c.id === active.id);
                    if (current) await updateConversation({ ...current, proposal: exam });
                }}
                onClose={resumeChat} onSave={onSaveExam}
                onStart={async exam => { await onStartExam(exam); setComposer(false); setOpen(false); }} />}
    </>;
}
