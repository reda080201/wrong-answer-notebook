import { X } from "lucide-react";
import { IconButton } from "../../../shared/ui/IconButton";
import { Button } from "../../../shared/ui/Button";
import { useEffect, useRef, useState } from "react";
import type { GeneratedExam } from "../../../types";
import type { ExamOpenOptions } from "../../../hooks/useExamSessionController";
import Dialog from "../../../shared/ui/Dialog";
import GeneratedExamList from "./GeneratedExamList";

interface GeneratedExamsDialogProps {
  open: boolean;
  closing: boolean;
  closeError: string | null;
  loading: boolean;
  loadError: string | null;
  saving: boolean;
  saveError: string | null;
  retryableError?: string | null;
  hasRetryableChange: boolean;
  exams: GeneratedExam[];
  onClose(): Promise<void | boolean>;
  onCreate?(): void;
  onReload(): Promise<void>;
  onRetry(): Promise<void>;
  onDiscardFailure(): void;
  onOpen(exam: GeneratedExam, options?: ExamOpenOptions): void;
  onDelete(id: string): Promise<void>;
  onPrint(exam: GeneratedExam): Promise<void>;
  onConfirmAnswer?(exam: GeneratedExam, position: number): Promise<void>;
  protectedExamIds?: ReadonlySet<string>;
  protectionUnavailable?: boolean;
}

export default function GeneratedExamsDialog(props: GeneratedExamsDialogProps) {
  const [displayExams, setDisplayExams] = useState(props.exams);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [failedAction, setFailedAction] = useState<{ action: () => Promise<void>; fallback: string } | null>(null);
  const actionBusyRef = useRef(false);
  const [previousOpen, setPreviousOpen] = useState(props.open);
  if (props.open !== previousOpen) {
    setPreviousOpen(props.open);
  }
  if (props.open && !previousOpen) {
    setActionError(null);
    setActionBusy(false);
    setFailedAction(null);
  }
  useEffect(() => {
    if (props.open && !previousOpen) actionBusyRef.current = false;
  }, [props.open, previousOpen]);
  const [previousExamSnapshot, setPreviousExamSnapshot] = useState({ exams: props.exams, actionBusy });
  if (previousExamSnapshot.exams !== props.exams || previousExamSnapshot.actionBusy !== actionBusy) {
    setPreviousExamSnapshot({ exams: props.exams, actionBusy });
    if (!actionBusy) setDisplayExams(props.exams);
  }
  const runAction = async (action: () => Promise<void>, fallback: string) => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setActionError(null);
    setActionBusy(true);
    try {
      await action();
      setFailedAction(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : fallback);
      setFailedAction({ action, fallback });
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  };
  const requestClose = () => runAction(async () => { await props.onClose(); }, "모의고사 목록을 닫지 못했습니다.");
  const actionDisabled = props.loading || Boolean(props.loadError) || actionBusy;

  return (
    <Dialog
      open={props.open}
      onClose={() => void requestClose()}
      closeDisabled={props.closing || actionBusy}
      busy={props.closing || actionBusy}
      className="modal-card generated-exams-modal"
      ariaLabel="내 모의고사"
    >
      <IconButton
        className="generated-exams-modal__close"
        label="내 모의고사 닫기"
        onClick={() => void requestClose()}
        disabled={props.closing || actionBusy}
      >
        <X size={18} aria-hidden="true" />
      </IconButton>
      {props.loading && <p className="form-hint" role="status">모의고사를 불러오는 중...</p>}
      {props.loadError && (
        <div className="form-error" role="alert">
          {props.loadError}
          <Button type="button" onClick={() => void runAction(props.onReload, "모의고사 목록을 다시 불러오지 못했습니다.")} disabled={actionBusy}>다시 불러오기</Button>
        </div>
      )}
      {props.saving && <p className="form-hint" role="status">저장 중...</p>}
      {(props.saveError || props.retryableError) && (
        <div className="form-error" role="alert">
          {props.saveError || props.retryableError}
          {props.hasRetryableChange && (
            <>
              <Button type="button" onClick={() => void runAction(props.onRetry, "실패한 변경을 다시 저장하지 못했습니다.")} disabled={actionBusy}>실패한 변경 다시 저장</Button>
              <Button type="button" onClick={props.onDiscardFailure} disabled={actionBusy}>변경 취소</Button>
            </>
          )}
        </div>
      )}
      {props.closeError && (
        <div className="form-error" role="alert">
          {props.closeError}
          <Button type="button" onClick={() => void requestClose()} disabled={props.closing || actionBusy}>다시 저장 후 닫기</Button>
        </div>
      )}
      {actionError && <div className="form-error" role="alert">{actionError}{failedAction && <Button type="button" onClick={() => void runAction(failedAction.action, failedAction.fallback)} disabled={actionBusy}>다시 시도</Button>}</div>}
      <GeneratedExamList
        exams={displayExams}
        onCreate={props.onCreate ? () => void runAction(async () => { const closed = await props.onClose(); if (closed !== false) props.onCreate?.(); }, "모의고사 만들기를 열지 못했습니다.") : undefined}
        onOpen={props.onOpen}
        onDelete={(id) => void runAction(() => props.onDelete(id), "모의고사를 삭제하지 못했습니다.")}
        onPrint={(exam) => void runAction(() => props.onPrint(exam), "모의고사를 출력하지 못했습니다.")}
        onConfirmAnswer={props.onConfirmAnswer ? (exam, position) => void runAction(() => props.onConfirmAnswer!(exam, position), "정답을 확인해 저장하지 못했습니다.") : undefined}
        protectedExamIds={props.protectedExamIds}
        protectionUnavailable={props.protectionUnavailable}
        disabled={actionDisabled}
      />
    </Dialog>
  );
}
