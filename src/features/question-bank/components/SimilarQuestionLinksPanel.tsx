import { useEffect, useMemo, useRef, useState } from "react";
import type { AiProviderStatus, LearningBlock, SimilarQuestionLink, WrongAnswerEntry } from "../../../types";
import type { QuestionBankItem } from "../model/questionBankTypes";
import {
  approveSimilarQuestionLinks,
  buildSimilarQuestionContext,
  createSimilarQuestionLink,
  parseGeminiSimilarQuestionRanking,
  prepareSimilarQuestionRankingRequest,
  rankLocalSimilarQuestions,
  rejectSimilarQuestionLinks,
  toSimilarQuestionCandidatePayload,
  type LocalSimilarQuestion,
  type SimilarQuestionRankingResponse,
} from "../utils/similarQuestionLinks";
import { rankSimilarQuestionsWithAi } from "../../../api";
import { invoke } from "@tauri-apps/api/core";
import { readScopedEntry } from "../../../hooks/useScopedNotebookWork";
import { buildQuestionBankItems } from "../utils/buildQuestionBankItems";
import { normalizeQuestionNumber } from "../../../utils/questionNumber";

interface Props {
  sourceEntry: WrongAnswerEntry;
  block?: LearningBlock;
  links: SimilarQuestionLink[];
  items: QuestionBankItem[];
  onOpen: (entryId: string, questionNumber: string) => void;
  onChange: (links: SimilarQuestionLink[]) => Promise<void>;
  label?: string;
  aiProviderStatus?: AiProviderStatus | null;
  onOpenAiSettings?: () => void;
  scopedCatalog?: boolean;
}

function linkKey(link: SimilarQuestionLink) {
  return `${link.targetEntryId}:${link.targetQuestionNumber}`;
}

function linksSignature(links: SimilarQuestionLink[]) {
  return [...links]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((link) => [
      link.id,
      link.targetEntryId,
      link.targetQuestionNumber,
      link.status,
      link.score ?? "",
      link.updatedAt,
    ].join(":"))
    .join("|");
}

export default function SimilarQuestionLinksPanel({ sourceEntry, block, links, items, onOpen, onChange, label = "관련 문제", aiProviderStatus, onOpenAiSettings, scopedCatalog }: Props) {
  const [open, setOpen] = useState(false);
  const [rankingBusy, setRankingBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [geminiError, setGeminiError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [hasRetryableSave, setHasRetryableSave] = useState(false);
  const [geminiSuggestions, setGeminiSuggestions] = useState<LocalSimilarQuestion[] | null>(null);
  const [geminiRankedIds, setGeminiRankedIds] = useState<Set<string>>(new Set());
  const [geminiProvenance, setGeminiProvenance] = useState<Pick<SimilarQuestionRankingResponse, "model" | "promptVersion"> | null>(null);
  const [payloadTruncated, setPayloadTruncated] = useState(false);
  const failedTargetRef = useRef<SimilarQuestionLink[] | null>(null);
  const failedBaseRef = useRef("");
  const linksRef = useRef(links);
  const latestSuccessfulLinksRef = useRef(links);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSaveCountRef = useRef(0);
  const saveRevisionRef = useRef(0);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  const context = useMemo(() => buildSimilarQuestionContext(sourceEntry, block), [block, sourceEntry]);
  const relatedKeys = JSON.stringify(links.filter(link => link.status === "approved").map(link => [link.targetEntryId, link.targetQuestionNumber]));
  const [catalogResult, setCatalogResult] = useState<{ key: string; items?: QuestionBankItem[]; error?: string }>();
  const catalogKey = JSON.stringify([context, relatedKeys, open]);
  const currentCatalog = catalogResult?.key === catalogKey ? catalogResult : undefined;
  useEffect(() => {
    if (!scopedCatalog) return;
    const request = new AbortController();
    const load = async () => {
      const targets = new Map<string, Set<string>>();
      const add = ([id, number]: [string, string]) => {
        const numbers = targets.get(id) ?? new Set<string>();
        numbers.add(normalizeQuestionNumber(number));
        targets.set(id, numbers);
      };
      for (const row of JSON.parse(relatedKeys) as [string, string][]) add(row);
      if (open) {
        const terms = [
          ...(context.units ?? []).map(unit => ({ unit })),
          ...(context.subunits ?? []).map(subunit => ({ subunit })),
          ...context.concepts.map(concept => ({ concept })),
          ...context.tags.map(tag => ({ tag })),
        ].slice(0, 8);
        for (const filters of terms) {
          request.signal.throwIfAborted();
          const page = await invoke<{ protected: boolean; items: { entryId: string; number: string }[] }>(
            "browse_notebook_questions", { groups: [], subject: context.subject, offset: 0, limit: 24, filters });
          if (page.protected) throw new Error("실전 시험을 마친 뒤 관련 문제를 조회할 수 있습니다.");
          for (const row of page.items) add([row.entryId, row.number]);
          if ([...targets.values()].reduce((count, numbers) => count + numbers.size, 0) >= 60) break;
        }
      }
      const next: QuestionBankItem[] = [];
      for (const [id, numbers] of targets) {
        request.signal.throwIfAborted();
        const entry = await readScopedEntry(id);
        if (entry) next.push(...buildQuestionBankItems([entry]).filter(item => numbers.has(normalizeQuestionNumber(item.questionNumber))));
      }
      return next;
    };
    void load().then(items => { if (!request.signal.aborted) setCatalogResult({ key: catalogKey, items }); })
      .catch(error => { if (!request.signal.aborted) setCatalogResult({ key: catalogKey, error: String(error) }); });
    return () => request.abort();
  }, [scopedCatalog, catalogKey, relatedKeys, context, open]);
  const candidates = scopedCatalog ? currentCatalog?.items : items;
  const suggestions = useMemo(() => rankLocalSimilarQuestions(context, candidates ?? [], links), [context, candidates, links]);
  const displaySuggestions = geminiSuggestions ?? suggestions;
  const providerReady = aiProviderStatus === undefined ? true : Boolean(aiProviderStatus?.available);
  const linkSignature = linksSignature(links);

  // Prop updates are authoritative once queued saves have drained. Until then the event
  // handlers use the local snapshot so rapid clicks cannot build from stale props.
  useEffect(() => {
    if (pendingSaveCountRef.current === 0) {
      linksRef.current = links;
      latestSuccessfulLinksRef.current = links;
    }
  }, [linkSignature, links]);

  useEffect(() => { requestIdRef.current += 1; }, [context, suggestions]);
  const [suggestionSource, setSuggestionSource] = useState({ context, suggestions });
  if (suggestionSource.context !== context || suggestionSource.suggestions !== suggestions) {
    setSuggestionSource({ context, suggestions });
    setGeminiSuggestions(null);
    setGeminiRankedIds(new Set());
    setGeminiProvenance(null);
    setPayloadTruncated(false);
  }

  useEffect(() => {
    if (failedBaseRef.current && failedBaseRef.current !== linkSignature) {
      failedTargetRef.current = null;
      failedBaseRef.current = "";
      setHasRetryableSave(false);
      setSaveError(null);
    }
  }, [linkSignature]);

  const rerankWithGemini = async () => {
    if (!providerReady) {
      setGeminiError(aiProviderStatus?.message || "Gemini 재정렬을 사용하려면 설정에서 AI provider와 API 키를 확인하세요.");
      return;
    }
    const requestId = ++requestIdRef.current;
    setRankingBusy(true);
    setGeminiError(null);
    try {
      const candidates = suggestions.map((suggestion) => toSimilarQuestionCandidatePayload(suggestion.candidate));
      const prepared = prepareSimilarQuestionRankingRequest(context, candidates);
      if (prepared.blocked) {
        setGeminiError("후보 정보가 너무 커 Gemini 재정렬을 실행하지 않았습니다. 기존 추천을 유지합니다.");
        return;
      }
      const response = await rankSimilarQuestionsWithAi(prepared.request);
      const ranking = parseGeminiSimilarQuestionRanking(response.content, new Set(prepared.request.candidates.map((candidate) => candidate.candidateId)));
      if (mountedRef.current && requestId === requestIdRef.current) {
        if (ranking.length === 0) {
          setGeminiError("Gemini가 사용할 수 있는 재정렬 결과를 반환하지 않아 기존 추천을 유지합니다.");
          return;
        }
        const rankedById = new Map(ranking.map((result) => [result.candidateId, result]));
        setGeminiRankedIds(new Set(ranking.map((result) => result.candidateId)));
        setGeminiProvenance({ model: response.model, promptVersion: response.promptVersion });
        setPayloadTruncated(prepared.truncated);
        setGeminiSuggestions(suggestions.map((base) => {
          const result = rankedById.get(base.candidate.id);
          return result
            ? { ...base, score: result.score ?? base.score, reasons: result.reasons ?? base.reasons, sharedConcepts: result.sharedConcepts ?? base.sharedConcepts, differences: result.differences ?? base.differences }
            : base;
        }).sort((left, right) => right.score - left.score || left.candidate.id.localeCompare(right.candidate.id)));
      }
    } catch (error) {
      if (mountedRef.current && requestId === requestIdRef.current) setGeminiError(error instanceof Error ? error.message : "Gemini 재정렬에 실패했습니다.");
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) setRankingBusy(false);
    }
  };

  const persistLinks = (next: SimilarQuestionLink[], options: { force?: boolean } = {}) => {
    if (!options.force && next === linksRef.current) return Promise.resolve();
    linksRef.current = next;
    const revision = ++saveRevisionRef.current;
    pendingSaveCountRef.current += 1;
    setSaveBusy(true);
    setSaveError(null);
    const operation = saveQueueRef.current.catch(() => undefined).then(async () => {
      await onChange(next);
      latestSuccessfulLinksRef.current = next;
      // The next queued mutation must always start from the last persisted state.
      // Revision only decides which operation may update visible status.
      if (revision !== saveRevisionRef.current) return;
      failedTargetRef.current = null;
      failedBaseRef.current = "";
      setHasRetryableSave(false);
    }).catch(() => {
      if (revision !== saveRevisionRef.current) return;
      failedTargetRef.current = next;
      failedBaseRef.current = linkSignature;
      setHasRetryableSave(true);
      setSaveError("관련 문제 연결을 저장하지 못했습니다.");
    }).finally(() => {
      pendingSaveCountRef.current -= 1;
      if (mountedRef.current && revision === saveRevisionRef.current) setSaveBusy(false);
    });
    saveQueueRef.current = operation;
    return operation;
  };

  const save = (mutate: (current: SimilarQuestionLink[]) => SimilarQuestionLink[]) =>
    persistLinks(mutate(linksRef.current));

  const retrySave = () => {
    const target = failedTargetRef.current;
    if (target) void persistLinks(target, { force: true });
  };

  const discardFailedSave = () => {
    saveRevisionRef.current += 1;
    linksRef.current = latestSuccessfulLinksRef.current;
    failedTargetRef.current = null;
    failedBaseRef.current = "";
    setHasRetryableSave(false);
    setSaveError(null);
  };

  const approved = links.filter((link) => link.status === "approved");
  const rejected = links.filter((link) => link.status === "rejected");
  const busy = rankingBusy || saveBusy;

  return <section className="similar-question-links" aria-label={label}>
    <header><strong>{label} {approved.length}개</strong><button type="button" onClick={() => setOpen((value) => !value)} disabled={busy}>{open ? "추천 닫기" : "유사 문제 찾기"}</button></header>
    {saveError && <p role="alert" className="form-hint">{saveError}<button type="button" className="btn-secondary" disabled={busy || !hasRetryableSave} onClick={retrySave}>다시 저장</button><button type="button" className="btn-secondary" disabled={busy} onClick={discardFailedSave}>취소</button></p>}
    {scopedCatalog && currentCatalog?.error && <p role="alert">{currentCatalog.error}</p>}
    {approved.length > 0 && <ul>{approved.map((link) => { const item = candidates?.find((candidate) => candidate.entryId === link.targetEntryId && normalizeQuestionNumber(candidate.questionNumber) === normalizeQuestionNumber(link.targetQuestionNumber)); return <li key={link.id}>{item ? <button type="button" onClick={() => onOpen(item.entryId, item.questionNumber)}>{item.entryTitle} {item.questionNumber}번 · {link.score ?? 0}점</button> : scopedCatalog && !currentCatalog ? <span>연결 문항을 확인하는 중…</span> : <span>연결된 문제를 찾을 수 없음 ({link.targetEntryId} {link.targetQuestionNumber}번)</span>}<button type="button" aria-label="관련 문제 연결 해제" onClick={() => void save((current) => current.filter((candidate) => candidate.id !== link.id))} disabled={rankingBusy}>해제</button></li>; })}</ul>}
    {rejected.length > 0 && <details><summary>거절한 후보 {rejected.length}개 관리</summary><ul>{rejected.map((link) => <li key={link.id}><span>{link.targetEntryId} {link.targetQuestionNumber}번</span><button type="button" onClick={() => void save((current) => current.filter((candidate) => candidate.id !== link.id))} disabled={rankingBusy}>다시 추천</button></li>)}</ul></details>}
    {open && <div className="similar-question-suggestions">
      {scopedCatalog && !currentCatalog && <p role="status">관련 문제 후보를 찾는 중…</p>}
      <p>현재 저장된 문제에서만 추천합니다.</p>
      <p className="similar-question-provider-status" role="status">
        {providerReady ? "Gemini 재정렬 사용 가능" : "Gemini 재정렬 준비 필요"}
        {!providerReady && aiProviderStatus?.message ? ` · ${aiProviderStatus.message}` : ""}
      </p>
      <button type="button" onClick={() => void rerankWithGemini()} disabled={busy || suggestions.length === 0 || !providerReady}>{rankingBusy ? "Gemini 재정렬 중…" : "Gemini로 기존 후보 재정렬"}</button>
      {!providerReady && onOpenAiSettings && <button type="button" className="btn-secondary" onClick={onOpenAiSettings}>AI 설정 열기</button>}
      {payloadTruncated && <p className="form-hint">Gemini 재정렬을 위해 일부 후보 본문 또는 해설을 축약했습니다.</p>}
      {geminiError && <p role="alert">{geminiError} <button type="button" className="btn-secondary" disabled={busy || !providerReady} onClick={() => void rerankWithGemini()}>다시 시도</button></p>}
      {displaySuggestions.map((suggestion) => { const existing = links.find((link) => linkKey(link) === `${suggestion.candidate.entryId}:${suggestion.candidate.questionNumber}`); const isGeminiRanked = geminiRankedIds.has(suggestion.candidate.id); const source = isGeminiRanked ? "gemini" : "local"; return <article key={suggestion.candidate.id}><div><strong>{suggestion.candidate.entryTitle} {suggestion.candidate.questionNumber}번</strong><span>{suggestion.score}점 · {suggestion.reasons.join(", ") || "관련 후보"}</span>{suggestion.sharedConcepts.length > 0 && <span>공통 개념: {suggestion.sharedConcepts.join(", ")}</span>}{suggestion.differences.length > 0 && <span>차이: {suggestion.differences.join(", ")}</span>}</div><button type="button" onClick={() => onOpen(suggestion.candidate.entryId, suggestion.candidate.questionNumber)}>열기</button><button type="button" disabled={rankingBusy || Boolean(existing)} onClick={() => void save((current) => { const candidateKey = `${suggestion.candidate.entryId}:${suggestion.candidate.questionNumber}`; if (current.some((link) => linkKey(link) === candidateKey)) return current; return [...current, ...approveSimilarQuestionLinks([createSimilarQuestionLink(suggestion, source, undefined, source === "gemini" ? geminiProvenance ?? undefined : undefined)])]; })}>연결</button><button type="button" disabled={rankingBusy || Boolean(existing)} onClick={() => void save((current) => { const candidateKey = `${suggestion.candidate.entryId}:${suggestion.candidate.questionNumber}`; if (current.some((link) => linkKey(link) === candidateKey)) return current; return [...current, ...rejectSimilarQuestionLinks([createSimilarQuestionLink(suggestion)])]; })}>거절</button></article>; })}
    </div>}
  </section>;
}
