import { isTauri } from "@tauri-apps/api/core";
import ExternalLinkAction from "../../shared/ui/ExternalLinkAction";
import { GITHUB_RELEASES_URL } from "../../features/updater/services/appUpdater";
import type { ExamPreferences, ImagePreferences, IntegrityReport, LibraryPreferences } from "../../types";
import type { AppUpdateState } from "../../features/updater/model/appUpdate";

const defaultLibraryPreferences: LibraryPreferences = { separateMockExams: false, defaultUnitView: "home", listDensity: "standard", showUserFolders: true, displayMode: "standard" };

export function SettingsLibraryPanel({ preferences, onPatch }: { preferences?: LibraryPreferences; onPatch(patch: Partial<LibraryPreferences>): void }) {
  const value = preferences ?? defaultLibraryPreferences;
  return <div className="settings-pref-panel">
    <p className="settings-label">보관함</p>
    <label className="settings-checkbox"><input type="checkbox" checked={value.separateMockExams} onChange={(event) => onPatch({ separateMockExams: event.target.checked })} /> 모의고사를 별도 분류</label>
    <p className="settings-help">끄면 공식 모의고사는 기출, 사설 모의고사는 N제로 표시합니다.</p>
    <p className="settings-label">단원 진입 화면</p>
    <div className="theme-options" role="group" aria-label="단원 진입 화면">{([['home', '단원 홈'], ['lectures', '특강'], ['problems', '문제']] as const).map(([valueKey, label]) => <button key={valueKey} type="button" className={`theme-btn ${value.defaultUnitView === valueKey ? "active" : ""}`} aria-pressed={value.defaultUnitView === valueKey} onClick={() => onPatch({ defaultUnitView: valueKey })}>{label}</button>)}</div>
    <p className="settings-label">자료 목록 밀도</p>
    <div className="theme-options" role="group" aria-label="자료 목록 밀도"><button type="button" className={`theme-btn ${value.listDensity !== "compact" ? "active" : ""}`} onClick={() => onPatch({ listDensity: "standard" })}>표준</button><button type="button" className={`theme-btn ${value.listDensity === "compact" ? "active" : ""}`} onClick={() => onPatch({ listDensity: "compact" })}>조밀</button></div>
    <p className="settings-label">자료 표시 방식</p>
    <p className="settings-help">파일형 보기는 자료를 파일 탐색기처럼 한 줄에 표시합니다.</p>
    <div className="theme-options" role="group" aria-label="자료 표시 방식"><button type="button" className={`theme-btn ${value.displayMode !== "file" ? "active" : ""}`} aria-pressed={value.displayMode !== "file"} onClick={() => onPatch({ displayMode: "standard" })}>기존 보기</button><button type="button" className={`theme-btn ${value.displayMode === "file" ? "active" : ""}`} aria-pressed={value.displayMode === "file"} onClick={() => onPatch({ displayMode: "file" })}>파일형 보기</button></div>
    <label className="settings-checkbox"><input type="checkbox" checked={value.showUserFolders} onChange={(event) => onPatch({ showUserFolders: event.target.checked })} /> 사용자 폴더 표시</label>
  </div>;
}

export function SettingsExamPanel({ preferences, onPatch }: { preferences: ExamPreferences; onPatch(patch: Partial<ExamPreferences>): void }) {
  return <div className="settings-pref-panel">
    <p className="settings-label">시험</p><p className="settings-label">연습 모드</p>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.showScratchNote} onChange={(event) => onPatch({ showScratchNote: event.target.checked })} /> 풀이 메모 표시</label>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.showOriginalPages} onChange={(event) => onPatch({ showOriginalPages: event.target.checked })} /> 원본 페이지 표시</label>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.showNavigator} onChange={(event) => onPatch({ showNavigator: event.target.checked })} /> 문항 탐색 목록 표시</label>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.autoAdvanceOnAnswer} onChange={(event) => onPatch({ autoAdvanceOnAnswer: event.target.checked })} /> 답 선택 후 자동 이동</label>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.warnUnansweredOnSubmit} onChange={(event) => onPatch({ warnUnansweredOnSubmit: event.target.checked })} /> 미응답 제출 경고</label>
    <p className="settings-label">시험지 표시 형식</p><div className="theme-options" role="group" aria-label="시험지 표시 형식"><button type="button" className={`theme-btn ${preferences.paperPresentation !== "two-question" ? "active" : ""}`} aria-pressed={preferences.paperPresentation !== "two-question"} onClick={() => onPatch({ paperPresentation: "a4" })}>실제 A4</button><button type="button" className={`theme-btn ${preferences.paperPresentation === "two-question" ? "active" : ""}`} aria-pressed={preferences.paperPresentation === "two-question"} onClick={() => onPatch({ paperPresentation: "two-question" })}>2문항 집중</button></div>
    {preferences.paperPresentation !== "two-question" && <><p className="settings-label">페이지 이동</p><div className="theme-options" role="group" aria-label="페이지 이동 방식"><button type="button" className={`theme-btn ${preferences.paperNavigation !== "horizontal-pages" ? "active" : ""}`} aria-pressed={preferences.paperNavigation !== "horizontal-pages"} onClick={() => onPatch({ paperNavigation: "vertical-pages" })}>세로 연속</button><button type="button" className={`theme-btn ${preferences.paperNavigation === "horizontal-pages" ? "active" : ""}`} aria-pressed={preferences.paperNavigation === "horizontal-pages"} onClick={() => onPatch({ paperNavigation: "horizontal-pages" })}>가로 페이지</button></div></>}
    <p className="settings-label">실전 모드</p>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.showTimer !== false} onChange={(event) => onPatch({ showTimer: event.target.checked })} /> 타이머 표시</label>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.realExamAnswerSheetOpen !== false} onChange={(event) => onPatch({ realExamAnswerSheetOpen: event.target.checked })} /> 답안지 처음 열기</label>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.warnBeforeEnd !== false} onChange={(event) => onPatch({ warnBeforeEnd: event.target.checked })} /> 종료 전 경고</label>
    <label className="settings-checkbox"><input type="checkbox" checked={Boolean(preferences.autoSubmitOnTimeExpired)} onChange={(event) => onPatch({ autoSubmitOnTimeExpired: event.target.checked })} /> 시간 만료 시 자동 제출</label>
    <label className="settings-field"><span>기본 제한 시간</span><span className="settings-input-with-suffix"><input aria-label="기본 제한 시간(분)" type="number" min={1} step={1} value={preferences.defaultRealExamMinutes ?? 50} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value) && value > 0) onPatch({ defaultRealExamMinutes: Math.round(value) }); }} /><span aria-hidden="true">분</span></span></label>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.showMcpHelp} onChange={(event) => onPatch({ showMcpHelp: event.target.checked })} /> MCP 도움 표시</label>
  </div>;
}

export function SettingsImagesPanel({ preferences, onPatch }: { preferences: ImagePreferences; onPatch(patch: Partial<ImagePreferences>): void }) {
  return <div className="settings-pref-panel"><p className="settings-label">이미지</p><label className="settings-checkbox"><input type="checkbox" checked={preferences.preserveSourcePages} onChange={(event) => onPatch({ preserveSourcePages: event.target.checked })} /> 원본 페이지 보존</label><label className="settings-checkbox"><input type="checkbox" checked={preferences.showUnlinkedImages} onChange={(event) => onPatch({ showUnlinkedImages: event.target.checked })} /> 미연결 이미지 표시</label><p className="settings-label">썸네일 크기</p><div className="theme-options">{([['small', '작게'], ['medium', '보통'], ['large', '크게']] as const).map(([value, label]) => <button key={value} type="button" className={`theme-btn ${preferences.thumbnailSize === value ? "active" : ""}`} onClick={() => onPatch({ thumbnailSize: value })}>{label}</button>)}</div></div>;
}

export function SettingsDataPanel({ settings, report, operationStatus, onBackup, onRestore, onIntegrity, onCleanup, onAutoBackupChange }: { settings: { autoBackup: { enabled: boolean } }; report: IntegrityReport | null; operationStatus?: string | null; onBackup(): void; onRestore(): void; onIntegrity(): void; onCleanup(): void; onAutoBackupChange(enabled: boolean): void }) {
  return <div className="settings-data-panel"><details className="settings-disclosure"><summary>백업·복원 전에 확인하세요</summary><p>백업 파일은 복원에 필요한 자료입니다. 저장하거나 내려받은 파일의 위치를 확인해 별도로 보관하세요.</p><p>복원은 현재 자료에 추가하는 작업이 아니라 백업 시점의 자료로 교체하는 작업입니다. 최근 변경을 남기려면 먼저 현재 자료를 백업하세요. 복원 후 다시 불러오기가 끝날 때까지 기다려 주세요.</p></details><p className="settings-section-description">백업은 현재 자료와 설정을 파일로 저장합니다. 복원은 확인 후 현재 데이터를 백업 내용으로 바꾸고 다시 불러옵니다. 무결성 검사는 저장 자료와 이미지 연결을 점검해 결과를 표시하며 자동 수정하지 않습니다. 미사용 이미지 정리는 확인 후 자료에서 참조하지 않는 이미지 파일을 삭제합니다.</p>{operationStatus && <p role="status" className="settings-operation-status">{operationStatus}</p>}<div className="settings-actions"><button type="button" className="theme-btn" onClick={onBackup} disabled={Boolean(operationStatus)}>백업 만들기</button><button type="button" className="theme-btn" onClick={onRestore} disabled={Boolean(operationStatus)}>백업 복원</button><button type="button" className="theme-btn" onClick={onIntegrity} disabled={Boolean(operationStatus)}>무결성 검사</button><button type="button" className="theme-btn" onClick={onCleanup} disabled={Boolean(operationStatus)}>미사용 이미지 정리</button></div><label className="settings-checkbox"><input type="checkbox" checked={settings.autoBackup.enabled} disabled={!isTauri() || Boolean(operationStatus)} onChange={(event) => onAutoBackupChange(event.target.checked)} /> 자동 백업 {isTauri() ? "하루 1회" : "(데스크톱 앱에서 사용 가능)"}</label>{report && <div className="integrity-report">{report.issues.length === 0 ? <p>문제가 없습니다.</p> : report.issues.map((issue) => <p key={issue.id} className={`integrity-issue integrity-issue--${issue.severity}`}>{issue.message}</p>)}</div>}</div>;
}

export function SettingsAdvancedPanel() { return <div className="advanced-settings-panel"><p>고급 설정은 진단 정보와 위험한 옵션을 분리해 두는 공간입니다.</p><p>백업, 복원, 무결성 검사, 이미지 정리는 데이터 관리 탭에서 실행하세요.</p></div>; }

export function SettingsUpdatesPanel({ state, onCheck, onInstall, onRestart, onOpenRelease, preferences, onPatch }: { state: AppUpdateState; onCheck(): void; onInstall(): void; onRestart(): void; onOpenRelease(): void | Promise<void>; preferences: { autoCheckEnabled: boolean; notificationsEnabled: boolean; backupBeforeInstall: boolean }; onPatch(patch: Partial<typeof preferences>): void }) {
  const checkUnavailable = ["checking", "downloading", "installing", "restart_required"].includes(state.status);
  return <div className="settings-pref-panel updater-settings-panel">
    <p className="settings-label">앱 업데이트</p>
    <p>현재 버전: {state.currentVersion ?? (isTauri() ? "—" : "설치된 데스크톱 앱에서 확인")}</p>
    <div className="settings-actions">
      <button type="button" className="theme-btn" aria-disabled={checkUnavailable} onClick={() => { if (!checkUnavailable) onCheck(); }}>업데이트 확인</button>
      <ExternalLinkAction url={GITHUB_RELEASES_URL} label="GitHub Releases 열기" onOpen={onOpenRelease} />
    </div>
    <div role="status">
      {state.status === "checking" && <p>업데이트를 확인하는 중입니다…</p>}
      {state.status === "up_to_date" && <p>최신 버전입니다.</p>}
      {state.status === "available" && <p>최신 버전: {state.latestVersion}</p>}
      {state.status === "downloading" && <p>업데이트 다운로드 중… {state.percent === undefined ? `${Math.round(state.downloadedBytes / 1024 / 1024)}MB` : `${state.percent}%`}</p>}
      {state.status === "installing" && <p>업데이트를 설치하는 중입니다…</p>}
      {state.status === "restart_required" && <p>업데이트를 적용하려면 앱을 다시 시작하세요.</p>}
      {(state.status === "offline" || state.status === "error") && <p>{state.message}</p>}
    </div>
    {state.status === "available" && <>
      <div className="update-notes"><pre>{state.notes || "변경사항이 없습니다."}</pre></div>
      <button type="button" className="theme-btn" onClick={onInstall}>다운로드 및 설치</button>
    </>}
    {state.status === "restart_required" && <button type="button" className="theme-btn" onClick={onRestart}>지금 다시 시작</button>}
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.autoCheckEnabled} onChange={(event) => onPatch({ autoCheckEnabled: event.target.checked })} /> 앱 시작 시 업데이트 확인</label>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.notificationsEnabled} onChange={(event) => onPatch({ notificationsEnabled: event.target.checked })} /> 업데이트 알림 표시</label>
    <label className="settings-checkbox"><input type="checkbox" checked={preferences.backupBeforeInstall} onChange={(event) => onPatch({ backupBeforeInstall: event.target.checked })} /> 설치 전 자동 백업</label>
  </div>;
}
