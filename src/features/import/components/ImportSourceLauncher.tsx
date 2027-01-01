import { FileUp } from "lucide-react";
import { Button } from "../../../shared/ui/Button";

interface ImportSourceLauncherProps {
  onSelectPackage: (files: FileList | null) => void;
  onSelectText: (file: File | undefined) => void;
  zipProgress: { phase: string; completed: number; total: number } | null;
  disabled?: boolean;
  onCancel: () => void;
}

export default function ImportSourceLauncher({
  onSelectPackage,
  onSelectText,
  zipProgress,
  disabled,
  onCancel,
}: ImportSourceLauncherProps) {
  return (
    <section className="import-source-launcher" aria-labelledby="import-source-title">
      <div className="import-source-launcher-heading">
        <FileUp size={20} aria-hidden="true" />
        <div>
          <h3 id="import-source-title">파일에서 가져오기</h3>
          <p>
            ZIP 또는 JSON과 이미지 파일을 함께 가져오면 연결 상태를 검사합니다. 텍스트나 단일 JSON 파일은 아래에서
            가져오세요.
          </p>
        </div>
      </div>
      <div className="import-source-actions">
        <label className="ui-button ui-button--primary" htmlFor="gpt-all-in-one-file">
          ZIP·JSON·이미지 묶음 선택
        </label>
        <input
          id="gpt-all-in-one-file"
          className="import-source-file-input"
          aria-label="올인원 가져오기"
          type="file"
          disabled={disabled || Boolean(zipProgress)}
          multiple
          accept=".zip,.json,.png,.jpg,.jpeg,.webp,application/zip,application/json,image/png,image/jpeg,image/webp"
          onChange={(event) => onSelectPackage(event.target.files)}
        />
        <label className="ui-button ui-button--secondary" htmlFor="gpt-import-file">
          텍스트·단일 JSON 파일
        </label>
        <input
          id="gpt-import-file"
          className="import-source-file-input"
          aria-label="텍스트 파일 업로드"
          type="file"
          disabled={disabled || Boolean(zipProgress)}
          accept=".txt,.md,.json,text/plain,text/markdown,application/json"
          onChange={(event) => onSelectText(event.target.files?.[0])}
        />
      </div>
      {zipProgress && (
        <div className="import-zip-progress" role="status" aria-live="polite">
          <span>
            {zipProgress.phase === "inspect"
              ? "ZIP 검사 중…"
              : `이미지 확인 중 ${zipProgress.completed} / ${zipProgress.total}`}
          </span>
          <Button type="button" size="compact" onClick={onCancel}>
            취소
          </Button>
        </div>
      )}
    </section>
  );
}
