import type { ChatGptMcpPreferences, ExamPreferences, ExamSession } from "../types";
import type { ExamSessionRecipe } from "../hooks/useExamSessionController";
import { useEffect } from "react";
import type { SettingsTab } from "./SettingsModal";
import ExamSessionView from "../features/exam/components/ExamSessionView";
import RealExamSessionView from "../features/exam/components/RealExamSessionView";
import Dialog from "../shared/ui/Dialog";
import { useRealExamProtection } from "../features/exam/services/realExamProtection";

interface ExamSessionOverlayProps {
  session: ExamSession;
  generated: boolean;
  hideAnswers?: boolean;
  examPreferences: ExamPreferences;
  onOpenSettings: (tab?: SettingsTab) => void;
  chatGptPreferences: ChatGptMcpPreferences;
  onChatGptPreferencesChange: (patch: Partial<ChatGptMcpPreferences>) => Promise<void> | void;
  onSyncChatGptContext: (sharing: Pick<ChatGptMcpPreferences, "shareUserResponse" | "shareScratchNote" | "shareQuestionImages" | "shareSourcePageImages">) => Promise<void>;
  onOpenChatGptSettings: () => void;
  onCheckLocalMcp: () => Promise<void>;
  remoteMcpConfigured: boolean;
  onChange: (session: ExamSession) => void;
  onUpdateSession?: (recipe: ExamSessionRecipe) => void;
  onSubmittingChange: (submitting: boolean) => void;
  onSubmit: (session: ExamSession) => void | Promise<void>;
  onClose: () => void;
  onStartReview?: (questionNumbers: string[]) => void;
  submitting: boolean;
  saving: boolean;
  saveError: string | null;
  onRetrySave: () => void;
}

export default function ExamSessionOverlay({
  session,
  generated,
  hideAnswers = false,
  examPreferences,
  onOpenSettings,
  chatGptPreferences,
  onChatGptPreferencesChange,
  onSyncChatGptContext,
  onOpenChatGptSettings,
  onCheckLocalMcp,
  remoteMcpConfigured,
  onChange,
  onUpdateSession,
  onSubmittingChange,
  onSubmit,
  onClose,
  onStartReview,
  submitting,
  saving,
  saveError,
  onRetrySave,
}: ExamSessionOverlayProps) {
  const protection = useRealExamProtection();
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, []);
  if (!(session.mode === "real" && session.status === "in_progress") && (protection.unavailable || protection.sourceIds.has(session.entryId) || session.questions.some(question => protection.sourceIds.has(question.sourceReference?.sourceEntryId ?? question.sourceEntryId ?? session.entryId)))) return <Dialog open title="실전 시험 자료 보호" onClose={onClose}><p role="status">미제출 실전 시험과 연결된 연습·채점 결과는 해당 실전을 제출한 뒤 확인할 수 있습니다.</p><button type="button" onClick={onClose}>시험 닫기</button></Dialog>;
  const content = session.mode === "real" ? <RealExamSessionView
    session={session}
    onChange={onChange}
    onUpdateSession={onUpdateSession}
    onSubmittingChange={onSubmittingChange}
    onSubmit={onSubmit}
    examPreferences={examPreferences}
    hideAnswers={hideAnswers}
    onClose={onClose}
    closeDisabled={submitting || saving}
    saveError={saveError}
    saving={saving}
    onRetrySave={onRetrySave}
    onStartReview={onStartReview}
  /> : <ExamSessionView
    session={session}
    examPreferences={examPreferences}
    hideAnswers={hideAnswers}
    onOpenSettings={onOpenSettings}
    chatGptPreferences={chatGptPreferences}
    onChatGptPreferencesChange={onChatGptPreferencesChange}
    onSyncChatGptContext={onSyncChatGptContext}
    onOpenChatGptSettings={onOpenChatGptSettings}
    onCheckLocalMcp={onCheckLocalMcp}
    remoteMcpConfigured={remoteMcpConfigured}
    onChange={onChange}
    onUpdateSession={onUpdateSession}
    onSubmittingChange={onSubmittingChange}
    onSubmit={onSubmit}
    onClose={onClose}
    onStartReview={onStartReview}
  />;

  return (
    <Dialog open surfaceOnly closeDisabled onClose={onClose}
      ariaLabel={session.mode === "real" ? "실전 시험" : "연습 시험"}
      className={`exam-session-overlay${generated ? " exam-session-overlay--generated" : ""}${session.mode === "real" ? " exam-session-overlay--real" : ""}`}>
      {saveError && session.mode !== "real" && (
        <div className="exam-session-save-error" role="alert">
          <span>진행 상태 저장 실패: {saveError}</span>
          <button type="button" disabled={saving} onClick={onRetrySave}>다시 저장</button>
        </div>
      )}
      {content}
    </Dialog>
  );
}
