import type { RefObject } from "react";
import { FileUp } from "lucide-react";
import type { AiProviderStatus } from "../../../types";
import type { SettingsTab } from "../../../components/SettingsModal";
import { Button } from "../../../shared/ui/Button";
import Dialog from "../../../shared/ui/Dialog";
import OperationError from "../../../shared/ui/OperationError";
import type { SourceRole } from "../vision/assessmentFlow";
import { VisionImportBridge } from "../vision/VisionImportBridge";
import type { useVisualPaperImport } from "../hooks/useVisualPaperImport";

interface VisualPaperImportPanelProps
  extends Pick<
    ReturnType<typeof useVisualPaperImport>,
    | "visualResult"
    | "visualProgress"
    | "failedVision"
    | "analyzeVisualPaper"
    | "cancelVisualAnalysis"
    | "updateVisionDraft"
  > {
  fileInputRef: RefObject<HTMLInputElement | null>;
  pendingVisualFiles: File[];
  onFilesSelected: (files: File[]) => void;
  visualSourceRoles: SourceRole[];
  onRoleChange: (index: number, role: SourceRole) => void;
  visualAssessmentEnabled: boolean;
  setVisualAssessmentEnabled: (enabled: boolean) => void;
  discardAssessmentOpen: boolean;
  setDiscardAssessmentOpen: (open: boolean) => void;
  onDiscardAssessment: () => void;
  aiGenerating: boolean;
  saving: boolean;
  cleanupPending: boolean;
  aiProviderStatus?: AiProviderStatus | null;
  hasDraft: boolean;
  questionCount: number;
  error: string | null;
  onOpenSettings?: (tab?: SettingsTab) => void;
}

export default function VisualPaperImportPanel({
  fileInputRef,
  pendingVisualFiles,
  onFilesSelected,
  visualSourceRoles,
  onRoleChange,
  visualAssessmentEnabled,
  setVisualAssessmentEnabled,
  discardAssessmentOpen,
  setDiscardAssessmentOpen,
  onDiscardAssessment,
  aiGenerating,
  saving,
  cleanupPending,
  aiProviderStatus,
  hasDraft,
  questionCount,
  error,
  visualResult,
  visualProgress,
  failedVision,
  analyzeVisualPaper,
  cancelVisualAnalysis,
  updateVisionDraft,
  onOpenSettings,
}: VisualPaperImportPanelProps) {
  return (
    <section className="import-visual-paper" aria-label="PDF 또는 이미지 시험지 분석">
      <div className="import-source-launcher-heading">
        <FileUp size={20} aria-hidden="true" />
        <div>
          <h3>PDF / 이미지 시험지 가져오기</h3>
          <p>
            원본을 보존하고 문제를 최대 3쪽씩 읽습니다. PDF 문자층과 수식에 차이가 있으면 검토 항목으로 표시합니다.
            큰 사진은 분석용 사본만 줄입니다.
          </p>
        </div>
      </div>
      <label className="ui-button ui-button--secondary" htmlFor="visual-paper-file">
        PDF 또는 이미지 선택
      </label>
      <input
        ref={fileInputRef}
        id="visual-paper-file"
        multiple
        className="import-source-file-input"
        type="file"
        accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        aria-label="PDF 또는 이미지 시험지 파일 선택"
        disabled={aiGenerating || saving || cleanupPending}
        onChange={(event) => {
          const input = event.currentTarget;
          const files = Array.from(input.files ?? []);
          onFilesSelected(files);
          input.value = "";
        }}
      />
      {!!pendingVisualFiles.length && (
        <section className="import-analysis-setup" aria-label="분석할 원본과 역할">
          <h4>분석 방식과 자료 역할</h4>
          <label className="import-analysis-choice">
            <input
              type="checkbox"
              checked={visualAssessmentEnabled}
              disabled={aiGenerating}
              onChange={(event) => setVisualAssessmentEnabled(event.target.checked)}
            />
            GPT 사전 풀이·평가 사용
          </label>
          <p className="form-hint">
            {visualAssessmentEnabled
                ? "문항마다 풀이·평가와 답안 대조 요청이 추가됩니다. 전사만 필요하면 이 옵션을 끄세요."
                : "문제와 선지만 전사합니다. 별도 정답지와 해설은 보내지 않으며 풀이·평가는 생략합니다."}
          </p>
          <p>각 파일에 문제와 답안 중 어떤 내용이 있는지 선택하세요.</p>
          {pendingVisualFiles.map((file, index) => (
            <label key={`${index}-${file.name}`} className="form-field">
              {file.name}
              <select
                aria-label={`${file.name} 자료 역할`}
                value={visualSourceRoles[index]}
                disabled={aiGenerating}
                onChange={(event) => onRoleChange(index, event.target.value as SourceRole)}
              >
                <option value="problem">문제만 있는 자료</option>
                <option value="answer">답안·해설 자료</option>
                <option value="mixed">문제·답안 혼합 / 구분 불명확</option>
              </select>
            </label>
          ))}
          <details className="import-analysis-help">
            <summary>혼합 자료·재개·이전 평가 안내</summary>
            <p className="form-hint">
              혼합 자료는 정답 노출을 배제할 수 없어 독립 풀이 여부를 미확인으로 기록합니다. 중단된 평가는 같은
              원본과 역할로 재개할 수 있습니다. 앱을 다시 시작하거나 평가 기록을 수정하면 실행 증거를 재사용하지
              않아 풀이·평가 API가 다시 호출될 수 있습니다.
            </p>
            <Button
              type="button"
              size="compact"
              disabled={aiGenerating}
              onClick={() => setDiscardAssessmentOpen(true)}
            >
              이전 평가 초안 관리
            </Button>
          </details>
          <Dialog
            open={discardAssessmentOpen}
            title="이전 평가 초안을 폐기할까요?"
            onClose={() => setDiscardAssessmentOpen(false)}
            footer={
              <div className="dialog-footer-actions">
                <Button type="button" onClick={() => setDiscardAssessmentOpen(false)}>
                  유지하기
                </Button>
                <Button type="button" variant="danger" onClick={onDiscardAssessment}>
                  평가 초안만 폐기
                </Button>
              </div>
            }
          >
            <p>
              아직 저장하지 않은 GPT 풀이·점수와 재개 기록이 삭제됩니다. 원본 파일과 이미 저장한 시험지는
              유지됩니다.
            </p>
          </Dialog>
          <div className="import-analysis-start">
            <p className="form-hint">
              선택한 파일 {pendingVisualFiles.length}개 ·{" "}
              {visualAssessmentEnabled ? "GPT 풀이·평가" : "원본 관측"}
              <br />
              설정한 AI 제공자에게 자료를 전송하며 API 요금이 발생할 수 있습니다.
            </p>
            {visualSourceRoles.every((role) => role === "answer") && (
              <p className="form-hint">문제가 포함된 파일을 하나 이상 선택하세요.</p>
            )}
            {hasDraft && (
              <Button
                type="button"
                disabled={
                  aiGenerating ||
                  saving ||
                  cleanupPending ||
                  !aiProviderStatus?.available ||
                  visualSourceRoles.every((role) => role === "answer")
                }
                onClick={() => void analyzeVisualPaper(pendingVisualFiles)}
              >
                {visualAssessmentEnabled ? "GPT 풀이·평가 시작" : "원본 관측 시작"}
              </Button>
            )}
          </div>
        </section>
      )}
      {aiGenerating && (
        <div className="import-visual-progress" role="status" aria-live="polite">
          <span>
            {visualProgress?.stageLabel ??
              (visualProgress?.phase === "rasterize"
                ? `페이지 변환 중${visualProgress.total ? ` ${visualProgress.current} / ${visualProgress.total}` : "…"}`
                : visualProgress?.phase === "stage"
                  ? "원본 페이지 임시 보관 중…"
                  : "AI가 문항을 분석하고 있습니다…")}
          </span>
          {visualProgress?.total && !visualProgress.indeterminate ? (
            <progress aria-label="원본 분석 진행" max={visualProgress.total} value={visualProgress.current} />
          ) : (
            <progress aria-label="원본 분석 진행" />
          )}
          <p className="form-hint">
            분석 결과는 검토 전까지 자료함에 저장되지 않습니다. 완료 시간은 제공자와 자료 크기에 따라
            달라집니다.
          </p>
          <Button type="button" size="compact" onClick={() => cancelVisualAnalysis()}>
            분석 취소
          </Button>
        </div>
      )}
      <VisionImportBridge
        key={visualResult?.assetSession.id ?? (failedVision ? "failed-vision" : "external-vision")}
        initialAnalysis={visualResult?.visionAnalysisText ?? failedVision?.text}
        initialFiles={visualResult?.originalFiles ?? failedVision?.files}
        expectedSources={visualResult?.visionJob?.sourceFiles}
        initialDraftText={visualResult?.visionJob?.draftAnalysisText}
        disabled={saving || aiGenerating || cleanupPending}
        onUseOriginal={!hasDraft && !visualResult ? (text, files) => void analyzeVisualPaper(files, text) : undefined}
        onDraftChange={updateVisionDraft}
      />
      {visualResult && (
        <p className="form-hint" role="status">
          원본 {visualResult.sourcePageImages.length}페이지를 보존했습니다.{" "}
          {questionCount || "문항 수를 확인해 주세요"}문항을 검토한 뒤 저장할 수 있습니다.
        </p>
      )}
      {error && <OperationError message={error} />}
      {!aiProviderStatus?.available && (
        <div className="form-hint">
          AI 분석을 사용할 수 없습니다.{" "}
          {onOpenSettings && (
            <Button type="button" size="compact" onClick={() => onOpenSettings("ai")}>
              AI 설정 열기
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
