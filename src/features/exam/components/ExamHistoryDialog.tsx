import { useEffect, useRef, useState } from "react";
import { readScopedExamResult, type useScopedExamHistory } from "../../../hooks/useScopedExamHistory";
import type { ExamSession } from "../../../types";
import { Button } from "../../../shared/ui/Button";
import Dialog from "../../../shared/ui/Dialog";

interface ExamHistoryDialogProps {
  scopedEntryId: string | null;
  history: ReturnType<typeof useScopedExamHistory>;
  sessions: ExamSession[];
  onClose(): void;
  onSelect(session: ExamSession): void;
}

const PAGE_SIZE = 20;

export default function ExamHistoryDialog({ scopedEntryId, history, sessions, onClose, onSelect }: ExamHistoryDialogProps) {
  const requestRef = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => requestRef.current?.abort(), []);

  const openResult = async (sessionId: string) => {
    if (!scopedEntryId || requestRef.current) return;
    const request = new AbortController();
    requestRef.current = request;
    setOpening(true);
    setError("");
    try {
      const session = await readScopedExamResult(scopedEntryId, sessionId);
      if (!request.signal.aborted) onSelect(session);
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (requestRef.current === request) requestRef.current = null;
      if (!request.signal.aborted) setOpening(false);
    }
  };

  const close = () => {
    requestRef.current?.abort();
    onClose();
  };

  return (
    <Dialog open size="md" title="모의고사 결과 이력" onClose={close}>
      {scopedEntryId ? <>
        {(error || history.error) && (
          <div role="alert">
            <p>{error || history.error}</p>
            {history.error && <Button onClick={history.retry}>목록 다시 불러오기</Button>}
          </div>
        )}
        {!history.page && !history.error && <p role="status">결과 목록을 불러오는 중…</p>}
        <div className="exam-session-history-list">
          {history.page?.items.map(item => (
            <Button key={item.id} disabled={opening} onClick={() => void openResult(item.id)}>
              <span>{item.updatedAt ? new Date(item.updatedAt).toLocaleDateString("ko-KR") : "날짜 없음"}</span>
              <strong>{item.percentCorrect ?? 0}%</strong>
              <small>{item.correctCount ?? 0} / {item.totalQuestions ?? 0}</small>
            </Button>
          ))}
        </div>
        {Boolean(history.page?.total && history.page.total > PAGE_SIZE) && (
          <div className="dialog-actions">
            <Button disabled={opening || !history.offset} onClick={() => history.move(history.offset - PAGE_SIZE)}>이전 기록</Button>
            <Button disabled={opening || history.offset + PAGE_SIZE >= (history.page?.total ?? 0)} onClick={() => history.move(history.offset + PAGE_SIZE)}>다음 기록</Button>
          </div>
        )}
      </> : (
        <div className="exam-session-history-list">
          {sessions.map(item => (
            <Button key={item.id} onClick={() => onSelect(item)}>
              <span>{new Date(item.submittedAt ?? item.updatedAt).toLocaleDateString("ko-KR")}</span>
              <strong>{item.score?.percentCorrect ?? 0}%</strong>
              <small>{item.score?.correctCount ?? 0} / {item.score?.totalQuestions ?? item.questions.length}</small>
            </Button>
          ))}
        </div>
      )}
    </Dialog>
  );
}
