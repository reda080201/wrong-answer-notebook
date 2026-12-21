import { SegmentedControl } from "../../../shared/ui/SegmentedControl";
import { IconButton } from "../../../shared/ui/IconButton";
import { X } from "lucide-react";
import Field from "../../../shared/ui/Field";
import { Button } from "../../../shared/ui/Button";
import AiExamComposer from "../../study-ai/AiExamComposer";
import { entryAiMaterials } from "../../study-ai/model";
import SourceReference from "./SourceReference";
import ExamSourcePreview from "./ExamSourcePreview";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GeneratedExam, GeneratedExamPreset, QuestionSourceReference, WrongAnswerEntry } from "../../../types";
import { defaultBlueprintForPreset } from "../model/examBlueprint";
import { generateExam, type ExamBuilderFilters } from "../services/generateExam";
import { sourceStatusLabel } from "../services/questionSource";
import Dialog from "../../../shared/ui/Dialog";
import { assertRealExamSourcesAllowed, useRealExamProtection } from "../../exam/services/realExamProtection";
import { generateScopedExam } from "../services/generateScopedExam";
import { readScopedEntry } from "../../../hooks/useScopedNotebookWork";

const PRESETS: Array<{ id: GeneratedExamPreset; title: string; description: string }> = [
  { id: "real_exam", title: "실전형 모의고사", description: "여러 시험지에서 난이도 곡선과 출처 균형을 적용합니다." },
  { id: "hard", title: "어려운 문제 집중", description: "난이도와 품질이 높은 문항을 우선합니다." },
  { id: "important", title: "중요한 문제 집중", description: "중요 표시와 복습 신호를 반영합니다." },
  { id: "quality", title: "좋은 문제만 모으기", description: "검수 상태와 정답·해설 연결을 기준으로 선별합니다." },
  { id: "weakness", title: "약점 집중 세트", description: "반복 실패·복습 필요 문항을 우선합니다." },
  { id: "wrong_retry", title: "오답 재시험", description: "선택 범위의 오답만 새 시험으로 구성합니다." },
  { id: "random", title: "랜덤 복습", description: "선택한 범위에서 문제를 무작위로 골라 구성합니다." },
  { id: "custom", title: "사용자 지정", description: "범위와 조건을 직접 고릅니다." },
];

interface Props {
  entries: WrongAnswerEntry[];
  selectedEntryIds?: string[];
  scopedCatalog?: boolean;
  catalogSubjects?: string[];
  onSave: (exam: GeneratedExam) => Promise<void> | void;
  onStart: (exam: GeneratedExam) => Promise<void> | void;
  onClose: () => void;
}

const seed = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export default function ExamBuilderWizard({ entries: sourceEntries, selectedEntryIds = [], scopedCatalog = false, catalogSubjects, onSave, onStart, onClose }: Props) {
  const protection = useRealExamProtection();
  const entries = useMemo(() => protection.unavailable ? [] : sourceEntries.filter(entry => !protection.sourceIds.has(entry.id)), [sourceEntries, protection]);
  const [previewSource, setPreviewSource] = useState<QuestionSourceReference | null>(null);
  const [mode, setMode] = useState<"direct" | "ai">("direct");
  const [step, setStep] = useState<"setup" | "review">("setup");
  const [preset, setPreset] = useState<GeneratedExamPreset>("real_exam");
  const [title, setTitle] = useState("새 모의고사");
  const [count, setCount] = useState(20);
  const [subject, setSubject] = useState("");
  const [filters, setFilters] = useState<ExamBuilderFilters>(() => selectedEntryIds.length ? { entryIds: selectedEntryIds } : {});
  const [sourceLimitChecked, setSourceLimitChecked] = useState(false);
  const sourceLimitInput = useRef<HTMLInputElement>(null);
  const invalidSourceLimit = filters.maxPerSource !== undefined
    && (!Number.isInteger(filters.maxPerSource) || filters.maxPerSource < 1 || filters.maxPerSource > count);
  const [generated, setGenerated] = useState<GeneratedExam | null>(null);
  const [busy, setBusy] = useState(false);
  const assembling = useRef<AbortController | null>(null);
  useEffect(() => () => assembling.current?.abort(), []);
  const [actionError, setActionError] = useState<string | null>(null);
  const subjects = useMemo(() => catalogSubjects ?? [...new Set(entries.filter((entry) => entry.entryKind === "problem_sheet").map((entry) => entry.subject))], [entries, catalogSubjects]);
  const assemble = async (nextSeed = seed(), locked = generated?.questions.filter((question) => question.locked)) => {
    if (busy || assembling.current) return;
    if (invalidSourceLimit) {
      setSourceLimitChecked(true);
      const details = sourceLimitInput.current?.closest("details");
      if (details) details.open = true;
      requestAnimationFrame(() => sourceLimitInput.current?.focus());
      return;
    }
    const blueprint = defaultBlueprintForPreset(preset, count);
    const input = { title, preset, blueprint, seed: nextSeed, filters: { ...filters, subject: subject || undefined, wrongOnly: preset === "wrong_retry" || filters.wrongOnly, importantOnly: preset === "important" || filters.importantOnly }, lockedQuestions: locked };
    const request = new AbortController();
    assembling.current = request;
    setActionError(null);
    setBusy(true);
    try {
      const next = scopedCatalog ? await generateScopedExam(input, request.signal) : generateExam({ ...input, entries });
      if (!request.signal.aborted) { setGenerated(next); setStep("review"); }
    } catch (error) {
      if (!request.signal.aborted) setActionError(String(error));
    } finally {
      if (assembling.current === request) {
        assembling.current = null;
        if (!request.signal.aborted) setBusy(false);
      }
    }
  };
  const toggleLocked = (position: number) => setGenerated((current) => current && ({ ...current, questions: current.questions.map((question) => question.position === position ? { ...question, locked: !question.locked } : question) }));
  const exclude = (position: number) => setGenerated((current) => current && ({ ...current, questions: current.questions.filter((question) => question.position !== position).map((question, index) => ({ ...question, position: index + 1 })) }));
  const save = async (start: boolean) => {
    if (!generated || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      assertRealExamSourcesAllowed(generated.questions.map(question => question.source.sourceEntryId));
      const ready = { ...generated, status: "ready" as const, updatedAt: new Date().toISOString() };
      await onSave(ready);
      if (start) await onStart(ready);
      else onClose();
    } catch (error) {
      setActionError(error instanceof Error && error.message ? error.message : start ? "모의고사를 시작하지 못했습니다." : "모의고사를 저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };
  const header = (
    <>
      <div>
        <h2>{step === "setup" ? "문제 세트를 조립합니다" : "조립 결과를 검토합니다"}</h2>
        <p>저장된 문제를 난이도, 중요도, 품질, 단원 및 복습 상태에 따라 선별합니다.</p>
      </div>
      <IconButton label="모의고사 만들기 닫기" disabled={busy} onClick={onClose}><X size={18} aria-hidden="true" /></IconButton>
    </>
  );
  const footer = step === "setup" ? (
    <div className="exam-builder-actions">
      <Button type="button" onClick={onClose}>취소</Button>
      <Button type="button" variant="primary" disabled={busy} onClick={() => void assemble()}>{busy ? "시험지를 확인하는 중…" : "자동 조립"}</Button>
    </div>
  ) : (
    <div className="exam-builder-actions">
      <Button type="button" disabled={busy} onClick={() => setStep("setup")}>조건 수정</Button>
      <Button type="button" disabled={busy} onClick={() => assemble(seed())}>고정 외 다시 조립</Button>
      <Button disabled={busy || !generated?.questions.length} onClick={() => void save(false)}>저장</Button>
      <Button type="button" variant="primary" disabled={busy || !generated?.questions.length} onClick={() => void save(true)}>{busy ? "저장 중…" : "지금 풀기"}</Button>
    </div>
  );
  if (generated && (protection.unavailable || generated.questions.some(question => protection.sourceIds.has(question.source.sourceEntryId)))) return <Dialog open title="실전 시험 자료 보호" onClose={onClose}><p role="status">진행 중 실전 시험과 연결된 구성은 제출 후 확인·저장할 수 있습니다. 현재 구성은 보존됩니다.</p><button type="button" onClick={onClose}>닫기</button></Dialog>;
  if (mode === "ai") return <AiExamComposer entries={entries} scopedCatalog={scopedCatalog} catalogSubjects={subjects} initialMaterials={entries.filter(e => selectedEntryIds.includes(e.id)).flatMap(entryAiMaterials)} onSave={onSave} onStart={onStart} onClose={onClose} onBack={() => setMode("direct")} />;
  return <Dialog open onClose={onClose} className="exam-builder-modal" header={header} footer={footer} ariaLabel="모의고사 만들기" closeDisabled={busy} busy={busy}>
    <SegmentedControl<"direct" | "ai">
      className="exam-mode-switch"
      ariaLabel="구성 방식"
      value="direct"
      items={[
        { id: "direct", label: "직접 구성" },
        { id: "ai", label: "AI 구성", disabled: busy },
      ]}
      onChange={setMode}
    />
    {actionError && <p className="form-error" role="alert">{actionError}</p>}
    {step === "setup" ? <div className="exam-builder-body"><section><h3>1. 만들 유형</h3><div className="exam-builder-presets">{PRESETS.map((item) => <button type="button" className={preset === item.id ? "is-selected" : ""} key={item.id} onClick={() => setPreset(item.id)}><strong>{item.title}</strong><small>{item.description}</small></button>)}</div></section><section className="exam-builder-grid"><label>시험 제목<input value={title} onChange={(event) => setTitle(event.target.value)} /></label><label>문제 수<select value={count} onChange={(event) => setCount(Number(event.target.value))}>{[5, 10, 15, 20, 30].map((value) => <option key={value} value={value}>{value}문항</option>)}</select></label><label>과목<select value={subject} onChange={(event) => setSubject(event.target.value)}><option value="">전체 과목</option>{subjects.map((value) => <option key={value}>{value}</option>)}</select></label></section><details className="exam-builder-filters"><summary>세부 필터</summary><label><input type="checkbox" checked={Boolean(filters.excludeNeedsReview)} onChange={(event) => setFilters((value) => ({ ...value, excludeNeedsReview: event.target.checked }))} /> 검수 필요 문항 제외</label><label><input type="checkbox" checked={Boolean(filters.requireAnswers)} onChange={(event) => setFilters((value) => ({ ...value, requireAnswers: event.target.checked }))} /> 정답 연결 문항만</label><label><input type="checkbox" checked={Boolean(filters.requireExplanations)} onChange={(event) => setFilters((value) => ({ ...value, requireExplanations: event.target.checked }))} /> 해설 연결 문항만</label><Field label="출처당 최대 문항" error={sourceLimitChecked && invalidSourceLimit ? `1부터 ${count} 사이의 정수를 입력해 주세요.` : undefined}>
      {(field) => <input {...field} ref={sourceLimitInput} type="number" min="1" max={count}
        value={filters.maxPerSource ?? ""}
        placeholder={String(Math.max(1, Math.ceil(count * .3)))}
        onChange={(event) => {
          const value = event.currentTarget.value;
          setFilters(current => ({ ...current, maxPerSource: value === "" ? undefined : Number(value) }));
        }} />}
      </Field></details></div> : <div className="exam-builder-body"><label><input type="checkbox" checked={generated?.showSourceReferences !== false} onChange={e => setGenerated(c => c && ({ ...c, showSourceReferences: e.target.checked }))} />문제 위 출처 표시</label><section className="exam-builder-report"><strong>{generated?.questions.length} / {count}문항</strong><span>후보 {generated?.generationReport.candidateCount}개</span>{generated?.generationReport.warnings.map((warning) => <p key={warning} className="form-error">{warning}</p>)}{generated?.generationReport.relaxedConstraints.map((message) => <p key={message}>{message}</p>)}</section>{generated?.questions.some(question => ["gpt_estimate", "conflict"].includes(question.snapshot.solutionAnswer?.answerProvenance?.kind ?? "")) && <p className="form-hint" role="note">AI 예상 정답이 포함되어 있습니다. 저장한 뒤 내 모의고사에서 문항별로 정답을 확인할 수 있습니다.</p>}<ol className="exam-builder-question-list">{generated?.questions.map((question) => <li key={`${question.source.sourceEntryId}-${question.source.sourceQuestionNumber}`}><div><strong>{question.position}. {question.snapshot.questionNumber}번</strong><SourceReference source={question.source} onPreview={setPreviewSource} /><small>{sourceStatusLabel(question.source.sourceStatus ?? "unknown")}</small><p>{question.snapshot.question.slice(0, 110)}</p><small>{question.selectionReasons.join(" · ")}</small></div><div><button type="button" className={question.locked ? "is-selected" : ""} onClick={() => toggleLocked(question.position)}>{question.locked ? "고정됨" : "문항 고정"}</button><button type="button" onClick={() => exclude(question.position)}>제외</button></div></li>)}</ol></div>}
    {previewSource && <ExamSourcePreview source={previewSource} entries={entries} readEntry={scopedCatalog ? readScopedEntry : undefined} onClose={() => setPreviewSource(null)} />}
  </Dialog>;
}
