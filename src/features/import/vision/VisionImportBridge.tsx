import externalInstructions from "../../../../docs/prompts/v10-vision.txt?raw";
import { Button } from "../../../shared/ui/Button";
import AssessmentCard from "./AssessmentCard";
import { mapVisionAssessment } from "./assessmentMapping";
import { useEffect, useMemo, useRef, useState } from "react";
import { createVisionJob, type VisionJobDraft } from "./visionJob";
import { correctVisionNumber, pendingVisionNumbers } from "./visionNumbers";
import { parseVisionAnalysis } from "./visionSchema";
import { downloadBlob } from "../../export/services/questionExport";

function NumberCorrection({ label, name, initial, disabled, apply }: {
  label: string; name: string; initial: string; disabled: boolean; apply: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return <div className="form-field">
    <label>{label}
      <input type="text" aria-label={name + " 인쇄 번호"} value={value} onChange={event => setValue(event.target.value)} disabled={disabled} />
    </label>
    <Button type="button" size="compact" disabled={disabled || !value.trim()} onClick={() => apply(value)}>번호 반영</Button>
  </div>;
}

export function VisionImportBridge({ initialAnalysis = "", initialFiles = [], expectedSources, autoOpen = true, initialDraftText, onDraftChange, onApplyAssessment, onUseOriginal, disabled = false }: { initialAnalysis?: string; initialFiles?: File[]; expectedSources?: VisionJobDraft["sourceFiles"]; autoOpen?: boolean; initialDraftText?: string; onDraftChange?(text: string): void; onApplyAssessment?(text: string): void; onUseOriginal?(text: string, files: File[]): void; disabled?: boolean }) {
  const [analysis, setAnalysis] = useState(initialDraftText ?? initialAnalysis);
  const [files, setFiles] = useState(initialFiles);
  const validated = useMemo(() => { try { return parseVisionAnalysis(analysis); } catch { return null; } }, [analysis]);
  const unresolved = useMemo(() => validated ? pendingVisionNumbers(validated) : [], [validated]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [errorDetails, setErrorDetails] = useState("");
  const lock = useRef(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const command = "python -m tools.diagram_pipeline run-vision --job vision-job.zip --out-dir build/vision-run-001";
  const ocrCommand = 'py scripts/review-vision.py "$HOME/Downloads/vision-job.zip"';
  const exportJob = async () => {
    if (lock.current) return;
    lock.current = true; controller.current = new AbortController(); setBusy(true); setMessage(""); setErrorDetails("");
    try { const blob = await createVisionJob(analysis, files, controller.current.signal, expectedSources); downloadBlob(blob, "vision-job.zip"); setMessage("작업 묶음을 저장했습니다. Python 3.12 환경에서 명령을 실행한 뒤 output-import-v2.zip을 파일 / ZIP / JSON 탭에서 가져오세요."); }
    catch (error) { if (controller.current?.signal.aborted) return; setMessage("작업 묶음을 만들지 못했습니다. 입력은 유지됩니다. 원본 파일과 오류 상세를 확인한 뒤 다시 시도해 주세요."); setErrorDetails(error instanceof Error ? error.message : String(error)); }
    finally { lock.current = false; setBusy(false); }
  };
  const copyCommand = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("명령을 복사했습니다.");
    } catch {
      setMessage("복사하지 못했습니다. 표시된 명령을 직접 선택해 주세요.");
    }
    setErrorDetails("");
  };

  return <details className="import-advanced-settings" open={autoOpen && Boolean(initialAnalysis)}>
    <summary>외부 GPT 결과 연결 · PNG 생성 작업 묶음</summary>
    <p className="form-hint">분석 JSON은 그림 생성 완료를 뜻하지 않습니다. 원본 사용은 가능하며 자동 정리는 아래 명령으로 별도 실행합니다. 앱이 Python을 직접 실행하지 않습니다.</p>
    <div className="dialog-actions">
      <Button type="button" size="compact" onClick={() => downloadBlob(new Blob([externalInstructions], { type: "text/plain;charset=utf-8" }), "v10-vision.txt")}>외부 GPT 전사 프롬프트 받기</Button>
    </div>
    <p className="form-hint">외부 GPT에서는 이 지시문과 문제지를 함께 보내고 vision-v1 또는 vision-v2 JSON을 아래에 붙여넣으세요.</p>
    {validated && (validated.audit.warnings.length > 0 || validated.audit.missingQuestionNumbers.length > 0) && (
      <details open><summary>원본 대조 항목</summary>
        {validated.audit.missingQuestionNumbers.length > 0 && <p>누락 번호 {validated.audit.missingQuestionNumbers.join(", ")}</p>}
        <ul>{validated.audit.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>
      </details>
    )}
    {message && <p role="status" className="form-hint">{message}</p>}
    {errorDetails && <details><summary>오류 상세</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{errorDetails}</pre></details>}
    {validated && unresolved.length > 0 && <section aria-label="미확인·중복 번호 수정">
      <p>번호 확인이 필요한 문항 {unresolved.length}개가 있습니다. 회차와 원본을 확인해 수정하세요.</p>
      {unresolved.map(({ei, qi, entry, q}) => (
        <NumberCorrection key={JSON.stringify([entry.entryKey, q.questionKey, q.questionNumber])}
          label={[entry.title || entry.entryKey, q.source.sourceKey + " " + q.source.page + "쪽", q.questionText.slice(0, 65) || q.questionKey].join(" · ")}
          name={q.questionKey} initial={q.questionNumber ?? ""} disabled={disabled || busy} apply={number => {
            try {
              const next = correctVisionNumber(validated, ei, qi, number);
              setAnalysis(next); onDraftChange?.(next); setMessage("문항 번호를 반영했습니다. 원본과 답안을 대조하세요."); setErrorDetails("");
            } catch (error) {
              setMessage("문항 번호를 반영하지 못했습니다."); setErrorDetails(error instanceof Error ? error.message : String(error));
            }
          }} />
      ))}
    </section>}
    {validated?.schemaVersion === "wrong-answer-notebook-vision-v2" && <details><summary>생성 전 풀이·평가 {validated.entries.reduce((sum,entry) => sum + entry.questions.length,0)}문항 확인</summary>{validated.entries.flatMap(entry => entry.questions.map(question => { const mapped = mapVisionAssessment(question, question.questionKey, new Date().toISOString()); return mapped.meta && <AssessmentCard key={`${entry.entryKey}/${question.questionKey}`} meta={mapped.meta} answer={mapped.answer} />; }))}</details>}
    <label className="form-field">관측 JSON (v10 · 이전 형식 호환)<textarea rows={5} value={analysis} disabled={busy || disabled} onChange={event => { setAnalysis(event.target.value); onDraftChange?.(event.target.value); setMessage(""); setErrorDetails(""); }} /></label>
    {onApplyAssessment && <div><p className="form-hint">수정한 v2 평가를 자료·문항 키로 연결합니다. 본문·답안·수동 점수·메모는 유지하며 AI 평가와 새 학습 후보를 반영합니다.</p><Button type="button" disabled={busy || disabled || !validated || validated.schemaVersion !== "wrong-answer-notebook-vision-v2"} onClick={() => { try { onApplyAssessment(analysis); setMessage("평가 변경안을 반영했습니다. 점수 변경은 문항의 ‘보존된 AI 평가 적용’에서 선택하세요."); setErrorDetails(""); } catch (error) { setMessage("평가 변경안을 반영하지 못했습니다. 기존 편집 내용은 유지됩니다."); setErrorDetails(error instanceof Error ? error.message : String(error)); } }}>평가 변경안 반영</Button></div>}
    <label className="form-field">원본 PDF·이미지 (sources 순서)<input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp" disabled={busy || disabled} onChange={event => { setFiles(Array.from(event.target.files ?? [])); setMessage(""); setErrorDetails(""); }} /></label>
    {files.length > 0 && <ol aria-label="원본 파일 순서">{files.map((file, index) => <li key={`${index}-${file.name}`} style={{ overflowWrap: "anywhere" }}>{file.name}</li>)}</ol>}
    <p className="form-hint">{files.length ? `원본 ${files.length}개 선택됨` : "재진입 시 원본 파일을 다시 선택하세요. 원본 바이트와 해시는 작업 묶음에 보존됩니다."}</p>
    {onUseOriginal && <>
      <Button type="button" disabled={busy || disabled || !validated || !files.length || unresolved.length > 0}
        onClick={() => onUseOriginal(analysis, files)}>원본과 연결해 미리보기</Button>
      <p className="form-hint">파일 순서를 확인하세요. AI에 다시 보내지 않고 문항 이미지를 만듭니다. OCR 대조가 필요하면 작업 묶음을 저장하세요.</p>
    </>}
    <div className="dialog-actions"><Button type="button" size="compact" disabled={!analysis.trim() || busy || disabled} onClick={() => downloadBlob(new Blob([analysis], { type: "application/json" }), "vision-analysis.json")}>관측 JSON 보관</Button>
    <Button type="button" disabled={busy || disabled || !analysis.trim()} onClick={() => { try { setErrorDetails(""); const value = parseVisionAnalysis(analysis); setMessage(`관측 ${value.entries.reduce((n, e) => n + e.questions.length, 0)}문항 · 그림 ${value.figures.length}개. 파일 검사 전 · 사용자 비교 전입니다.`); } catch (error) { setMessage("관측 JSON 형식을 확인하지 못했습니다. 오류 위치를 확인해 수정해 주세요."); setErrorDetails(error instanceof Error ? error.message : String(error)); } }}>관측 형식 확인</Button><Button type="button" disabled={busy || disabled || !validated || !files.length} onClick={() => void exportJob()}>{busy ? "묶음 만드는 중…" : "작업 묶음 내보내기"}</Button></div>
    {busy && <Button type="button" onClick={() => controller.current?.abort()}>묶음 생성 중지</Button>}
    <details><summary>선택 사항 · 한국어 OCR로 한 번 더 읽기</summary>
      <p className="form-hint">작업 묶음을 다운로드한 뒤 아래 명령을 프로젝트 폴더의 PowerShell에서 실행하세요. 다른 폴더에 저장했다면 파일 경로를 바꾸세요. 두 Python 환경과 모델 준비 방법은 tools/vision_ocr/README.md에 있습니다.</p>
      <code style={{ overflowWrap: "anywhere" }}>{ocrCommand}</code>
      <Button type="button" onClick={() => void copyCommand(ocrCommand)}>OCR 명령 복사</Button>
      <p className="form-hint">로컬 OCR은 원문을 변경하지 않고 숫자·부호·조건의 차이를 표시합니다. 출력된 ocr-report.json을 확인한 뒤 output-import-v2.zip을 가져오세요.</p>
    </details>
    <details><summary>Python 실행과 결과 가져오기</summary><p className="form-hint">고정 의존성이 설치된 Python 3.12 환경에서 저장소 루트를 열어 실행하세요. 출력 폴더는 실행마다 바꿔 주세요.</p><code style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{command}</code><Button type="button" onClick={() => { void navigator.clipboard.writeText(command).then(() => setMessage("명령을 복사했습니다."), () => setMessage("복사하지 못했습니다. 표시된 명령을 직접 선택해 주세요.")); }}>실행 명령 복사</Button><p className="form-hint">결과 ZIP을 가져오면 원본과 후보를 비교할 수 있습니다. 원본이 기본이며 정리본은 직접 선택해야 합니다.</p></details>
  </details>;
}
