import { getStorageBackendKind } from "../../../services/storageBackend";
import { loadEntries } from "../../../services/api/entries";
import { assertRealExamSourcesAllowed } from "../../exam/services/realExamProtection";
import { useState } from "react";
import type { AssessmentAlternatives, WrongAnswerEntry } from "../../../types";
import { Button } from "../../../shared/ui/Button";
import AssessmentCard from "../../import/vision/AssessmentCard";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";
import { confirmAssessmentAnswer } from "../../../utils/studyAssessment";
import { loadExamSessions } from "../../../services/api/examStorage";
import { appendExamCorrections, loadExamCorrections } from "../../../services/api/examCorrections";
import { previewExamCorrections, type ExamCorrection } from "../../exam/services/examCorrections";
import type { EntryPatch } from "../../../hooks/useEntries";

async function loadCurrentEntry(entryId: string): Promise<WrongAnswerEntry> {
  const entry = getStorageBackendKind() === "tauri"
    ? await (await import("../../../hooks/useScopedNotebookWork")).readScopedEntry(entryId)
    : (await loadEntries()).find(item => item.id === entryId);
  if (!entry) throw new Error("원본 자료를 찾을 수 없습니다.");
  return entry;
}

export function AssessmentRecovery({ entry, save, onRegraded }: {
  entry: WrongAnswerEntry;
  save: (patch: EntryPatch) => Promise<void>;
  onRegraded: () => void;
}) {
  return <details className="workspace-assessment-conflict">
    <summary>보관된 평가와 재채점</summary>
    {entry.assessmentAlternatives?.map(record => <AssessmentRecoveryQuestion key={record.questionId}
      entry={entry} record={record} save={save} onRegraded={onRegraded} />)}
  </details>;
}

function AssessmentRecoveryQuestion({ entry, record, save, onRegraded }: {
  entry: WrongAnswerEntry;
  record: AssessmentAlternatives;
  save: (patch: EntryPatch) => Promise<void>;
  onRegraded: () => void;
}) {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<ReturnType<typeof previewExamCorrections> | null>(null);
  const [excluded, setExcluded] = useState<Array<{ id: string; title: string; reason: string }>>([]);
  const [expected, setExpected] = useState<ExamCorrection[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const matches = (number: string) => normalizeQuestionNumber(number) === normalizeQuestionNumber(record.questionNumber);
  const active = entry.questionMeta?.find(meta => matches(meta.questionNumber));

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      assertRealExamSourcesAllowed([entry.id]);
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  }

  return <section aria-label={`${record.questionNumber}번 평가 복구`}>
    <h4>{record.questionNumber}번</h4>
    {active && <details><summary>현재 평가</summary><AssessmentCard meta={active} disabled /></details>}
    {record.archived.map((candidate, index) => <details key={candidate.id}>
      <summary>보관 후보 {index + 1} · 추정 답 {candidate.meta.studyAssessment?.solution.proposedAnswer ?? "없음"}</summary>
      <AssessmentCard meta={candidate.meta} disabled />
      <Button disabled={busy} onClick={() => void run(async () => {
        await save(current => {
          const latest = current.assessmentAlternatives?.find(item => item.questionId === record.questionId);
          const restored = latest?.archived.find(item => item.id === candidate.id);
          const metas = current.questionMeta?.filter(item => matches(item.questionNumber)) ?? [];
          if (!latest || !restored || latest.activeId !== record.activeId || latest.questionNumber !== record.questionNumber || metas.length !== 1) {
            throw new Error("평가 연결이 변경되었습니다. 자료를 다시 열어 주세요.");
          }
          const [meta] = metas;
          const blocks = current.learningBlocks ?? [];
          const activeBlocks = blocks.filter(block => block.id.startsWith("vision_") &&
            matches(block.sourceQuestionNumber ?? "") && meta.studyAssessment?.learning.candidates?.some(
              candidate => candidate.type === block.type && candidate.content.trim() === block.content.trim(),
            ) && !restored.meta.studyAssessment?.learning.candidates?.some(
              candidate => candidate.type === block.type && candidate.content.trim() === block.content.trim(),
            ));
          const retained = blocks.filter(block => !activeBlocks.includes(block));
          const retainedIds = new Set(retained.map(block => block.id));
          return {
            learningBlocks: [...retained, ...(restored.learningBlocks ?? []).filter(block => !retainedIds.has(block.id))
              .map(block => ({ ...block, sourceQuestionNumber: latest.questionNumber }))],
            questionMeta: current.questionMeta?.map(item => item === meta ? {
              ...meta,
              assessmentEvidence: restored.meta.assessmentEvidence,
              studyAssessment: restored.meta.studyAssessment,
            } : item),
            assessmentAlternatives: current.assessmentAlternatives?.map(item => item === latest ? {
              ...latest,
              activeId: restored.id,
              archived: [...latest.archived.filter(item => item.id !== restored.id), { id: latest.activeId, meta, learningBlocks: activeBlocks }],
            } : item),
          };
        });
        setPreview(null);
        setMessage("평가를 복구했습니다. 채점에 사용할 정답은 아래에서 직접 확인할 수 있습니다.");
      })}>이 평가 복구</Button>
    </details>)}
    {entry.answerKey?.filter(item => matches(item.questionNumber)).length === 1 && <>
      <label>새 확정 정답
        <input value={answer} disabled={busy} onChange={event => setAnswer(event.target.value)} />
      </label>
      <Button disabled={busy || !answer.trim()} onClick={() => void run(async () => {
        await save(current => {
          const key = current.answerKey?.filter(item => matches(item.questionNumber)) ?? [];
          if (key.length !== 1) throw new Error("확정 정답 연결을 확인할 수 없습니다.");
          return {
            answerKey: current.answerKey?.map(item => item === key[0] ? confirmAssessmentAnswer({ ...item, answer: answer.trim() }) : item),
          };
        });
        setAnswer("");
        setPreview(null);
        setMessage("새 정답을 확정했습니다. 재채점할 제출 기록을 확인할 수 있습니다.");
      })}>이 정답 확인</Button>
    </>}
    <Button disabled={busy} onClick={() => void run(async () => {
      const [sessions, history, currentEntry] = await Promise.all([loadExamSessions(), loadExamCorrections(), loadCurrentEntry(entry.id)]);
      assertRealExamSourcesAllowed([entry.id]);
      const skipped: typeof excluded = [];
      const result = previewExamCorrections(currentEntry, record.questionNumber, sessions, history, item => skipped.push(item));
      setExpected(history);
      setPreview(result);
      setExcluded(skipped);
      setSelected([]);
    })}>재채점 대상 보기</Button>
    {preview && <div>
      <p>원본 문항과 내용이 명확히 연결된 제출 기록 중 정답이 달라진 항목만 표시합니다.</p>
      {!preview.length && <p>재채점할 수 있는 시험이 없습니다.</p>}
      {!!excluded.length && <details>
        <summary>재채점에서 제외한 시험 ({excluded.length}개)</summary>
        <ul>{excluded.map(item => <li key={item.id}>{item.title} · {item.reason}</li>)}</ul>
      </details>}
      {preview.map(item => <label key={item.correction.sessionId} className="assessment-regrade-option">
        <input type="checkbox" disabled={busy} checked={selected.includes(item.correction.sessionId)} onChange={event => {
          setSelected(event.target.checked ? [...selected, item.correction.sessionId] : selected.filter(id => id !== item.correction.sessionId));
        }} />
        {item.title} · {item.before.correctCount}/{item.before.totalQuestions} → {item.after.correctCount}/{item.after.totalQuestions}
      </label>)}
      {!!preview.length && <Button disabled={busy || !selected.length} onClick={() => void run(async () => {
        const [sessions, currentEntry] = await Promise.all([loadExamSessions(), loadCurrentEntry(entry.id)]);
        const current = previewExamCorrections(currentEntry, record.questionNumber, sessions, expected);
        const stillValid = selected.every(id => {
          const before = preview.find(item => item.correction.sessionId === id)?.correction;
          return current.some(({ correction }) => correction.sessionId === id && correction.submittedVersion === before?.submittedVersion &&
            correction.questionId === before.questionId && correction.answer === before.answer && correction.previousAnswer === before.previousAnswer);
        });
        if (!stillValid) throw new Error("시험 기록이 변경되었습니다. 다시 미리 보세요.");
        assertRealExamSourcesAllowed([entry.id]);
        await appendExamCorrections(expected, preview.filter(item => selected.includes(item.correction.sessionId)).map(item => item.correction));
        setPreview(null);
        onRegraded();
        setMessage("선택한 시험을 재채점했습니다.");
      })}>선택한 시험 재채점</Button>}
      <Button disabled={busy} onClick={() => setPreview(null)}>닫기</Button>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
