import { useId } from "react";
import type { ExamSession, WrongAnswerEntry } from "../../../types";
import { getEntryQuestions } from "../../../utils/entryQuestions";
import { Button } from "../../../shared/ui/Button";
import Dialog from "../../../shared/ui/Dialog";
import { getRemainingExamSeconds } from "../services/realExam";

export type RealExamTimePreset = "30" | "50" | "80" | "100" | "custom";
type AnswerSheetLayout = "auto" | "vertical" | "horizontal";

interface RealExamStartDialogProps {
  entry: WrongAnswerEntry | null;
  session?: ExamSession;
  error?: string;
  customTimeError: string | null;
  timePreset: RealExamTimePreset;
  customMinutes: string;
  showTimer: boolean;
  answerSheetOpen: boolean;
  answerSheetLayout: AnswerSheetLayout;
  onTimePresetChange: (preset: RealExamTimePreset) => void;
  onCustomMinutesChange: (value: string) => void;
  onShowTimerChange: (value: boolean) => void;
  onAnswerSheetOpenChange: (value: boolean) => void;
  onAnswerSheetLayoutChange: (value: AnswerSheetLayout) => void;
  onClose: () => void;
  onStart: (entry: WrongAnswerEntry) => void;
}

export default function RealExamStartDialog({
  entry,
  session,
  error,
  customTimeError,
  timePreset,
  customMinutes,
  showTimer,
  answerSheetOpen,
  answerSheetLayout,
  onTimePresetChange,
  onCustomMinutesChange,
  onShowTimerChange,
  onAnswerSheetOpenChange,
  onAnswerSheetLayoutChange,
  onClose,
  onStart,
}: RealExamStartDialogProps) {
  const resumeSettingsId = useId();
  return (
    <Dialog
      open={Boolean(entry)}
      onClose={onClose}
      title="실전 모의고사 시작"
      ariaLabel="실전 모의고사 시작"
      footer={null}
    >
      {entry && (
        <div className="real-exam-start-dialog">
          <p className="form-hint">{entry.title}</p>
          <p>문항 {session?.questions.length ?? getEntryQuestions(entry).length}개</p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {session?.deadlineAt && (
            <p className="form-hint" role="status">
              진행 중인 실전 모의고사 · 남은 시간{" "}
              {Math.floor(getRemainingExamSeconds(session.deadlineAt) / 60)
                .toString()
                .padStart(2, "0")}
              :{(getRemainingExamSeconds(session.deadlineAt) % 60).toString().padStart(2, "0")}
            </p>
          )}
          {session && (
            <p id={resumeSettingsId} className="form-hint">
              이어서 푸는 시험은 시작 당시 설정을 사용합니다.
            </p>
          )}
          <label className="form-field">
            제한 시간
            <select
              value={session ? String(session.timeLimitMinutes ?? 50) : timePreset}
              disabled={Boolean(session)}
              aria-describedby={session ? resumeSettingsId : undefined}
              onChange={(event) => onTimePresetChange(event.target.value as RealExamTimePreset)}
            >
              {["30", "50", "80", "100"].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes}분
                </option>
              ))}
              {session && ![30, 50, 80, 100].includes(session.timeLimitMinutes ?? 50) && (
                <option value={String(session.timeLimitMinutes)}>{session.timeLimitMinutes}분 (기존 설정)</option>
              )}
              <option value="custom">사용자 지정</option>
            </select>
            {!session && timePreset === "custom" && (
              <>
                <input
                  aria-label="사용자 지정 제한 시간"
                  type="number"
                  min="1"
                  max="720"
                  step="1"
                  value={customMinutes}
                  onChange={(event) => onCustomMinutesChange(event.target.value)}
                />
                {customTimeError && (
                  <span className="form-error" role="alert">
                    {customTimeError}
                  </span>
                )}
              </>
            )}
          </label>
          <label className="form-field">
            답안지
            <select
              value={session?.answerSheetLayout ?? answerSheetLayout}
              disabled={Boolean(session)}
              aria-describedby={session ? resumeSettingsId : undefined}
              onChange={(event) => onAnswerSheetLayoutChange(event.target.value as AnswerSheetLayout)}
            >
              <option value="auto">자동</option>
              <option value="vertical">세로</option>
              <option value="horizontal">가로</option>
            </select>
          </label>
          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={session?.showTimer ?? showTimer}
              disabled={Boolean(session)}
              aria-describedby={session ? resumeSettingsId : undefined}
              onChange={(event) => onShowTimerChange(event.target.checked)}
            />{" "}
            타이머 표시
          </label>
          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={session?.answerSheetOpen ?? answerSheetOpen}
              disabled={Boolean(session)}
              aria-describedby={session ? resumeSettingsId : undefined}
              onChange={(event) => onAnswerSheetOpenChange(event.target.checked)}
            />{" "}
            답안지 열기
          </label>
          <p className="form-hint">
            선택한 설정으로 시험을 시작합니다. 답안지는 시험 중에도 펼치거나 접을 수 있습니다. 시험 중에는 정답과
            해설을 표시하지 않습니다.
          </p>
          <div className="dialog-actions">
            <Button type="button" onClick={onClose}>
              취소
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!session && Boolean(customTimeError)}
              onClick={() => onStart(entry)}
            >
              {session ? "이어서 풀기" : "실전 모드 시작"}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
