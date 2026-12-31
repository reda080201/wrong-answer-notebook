import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppSettings } from "../types";
import type { SettingsContextValue } from "../contexts/SettingsContext";
import SettingsModal from "./SettingsModal";
import { SettingsUpdatesPanel } from "./settings/SettingsOperationalPanels";

const settings: AppSettings = {
  templates: [],
  promptTemplates: [],
  memoTemplates: [],
  aiProvider: { type: "manual", enabled: false, keySource: "env", hasStoredKey: false },
  importPreferences: {},
  viewPreferences: {
    sheetLayout: "single",
    fontSize: "normal",
    hideAnswers: false,
    showDifficulty: true,
    showOriginalPages: true,
    showLearningVisuals: true,
    compactToolbar: false,
    problemSheetDisplayMode: "questions",
    questionSolutionPresentation: "split",
    lectureBlockDefaultState: "first",
  },
  examPrintPreferences: {
    preset: "real_exam",
    paperSize: "a4",
    orientation: "portrait",
    layout: "auto",
    includeHeader: true,
    includeAnswerSheet: true,
    includePageNumbers: true,
    includeSourcePages: false,
    workspaceSize: "small",
    extraScratchPages: 0,
  },
  examPreferences: {
    showScratchNote: true,
    showOriginalPages: true,
    showNavigator: true,
    autoAdvanceOnAnswer: false,
    warnUnansweredOnSubmit: true,
    showTimer: true,
    defaultRealExamMinutes: 50,
    realExamAnswerSheetOpen: true,
    warnBeforeEnd: true,
    autoSubmitOnTimeExpired: false,
    showMcpHelp: true,
  },
  imagePreferences: {
    preserveSourcePages: true,
    showUnlinkedImages: true,
    thumbnailSize: "medium",
  },
  gptMcpPreferences: {
    mcpShareScope: "current-question",
    importReviewExpanded: true,
    importDetailCollapsedByDefault: true,
  },
  chatGptMcpPreferences: {
    displayName: "오답노트",
    shareUserResponse: true,
    shareScratchNote: true,
    shareQuestionImages: true,
    shareSourcePageImages: false,
    copyPromptBeforeOpen: true,
    openChatGptAfterCopy: true,
  },
  answerViewPreferences: { viewMode: "card", hideAnswers: false },
  autoBackup: { enabled: false },
  mcpBridge: { enabled: false, port: 43129 },
  updatePreferences: { autoCheckEnabled: true, notificationsEnabled: true, backupBeforeInstall: true, channel: "stable" },
};

vi.mock("../contexts/SettingsContext", () => ({
  useSettingsContext: () => mockCtx,
}));

const patchView = vi.fn().mockResolvedValue(undefined);

const mockCtx = {
  settings,
  settingsError: null,
  settingsSaveState: "idle",
  settingsMessage: null,
  setSettingsMessage: vi.fn(),
  patchSettings: vi.fn(),
  setSettings: vi.fn(),
  refreshSettings: vi.fn(),
  flushSettings: vi.fn(),
  setSettingsMaintenanceBlocked: vi.fn(),
  clearSettingsError: vi.fn(),
  retrySettingsSave: vi.fn(),
  theme: { current: "system", set: vi.fn() },
  aiProvider: {
    status: null,
    statusLoading: false,
    statusError: null,
    keyInput: "",
    setKeyInput: vi.fn(),
    updateConfig: vi.fn(),
    storeKey: vi.fn(),
    removeKey: vi.fn(),
  },
  viewPreferences: { preferences: settings.viewPreferences, patch: patchView },
  examPreferences: {
    preferences: settings.examPreferences,
    printPreferences: settings.examPrintPreferences,
    patch: vi.fn(),
    patchPrint: vi.fn(),
  },
  imagePreferences: { preferences: settings.imagePreferences, patch: vi.fn() },
  gptMcpPreferences: { preferences: settings.gptMcpPreferences, patch: vi.fn() },
  chatGptMcpPreferences: { preferences: settings.chatGptMcpPreferences, patch: vi.fn() },
  mcpBridge: {
    settings: { enabled: false, port: 43129 },
    status: null,
    portInput: "43129",
    setPortInput: vi.fn(),
    pairingSession: null,
    isPairingPending: false,
    isConnectionTesting: false,
    isBrowserBlocked: true,
    updateConfig: vi.fn(),
    applyPort: vi.fn(),
    testConnection: vi.fn(),
    createPairing: vi.fn(),
    rotateCredential: vi.fn(),
    disconnectClients: vi.fn(),
  },
  templates: { entries: [], save: vi.fn(), delete: vi.fn() },
  promptTemplates: { list: [], save: vi.fn(), delete: vi.fn(), setLastUsed: vi.fn() },
  memoTemplates: { list: [], save: vi.fn(), delete: vi.fn() },
  data: {
    integrityReport: null,
    runIntegrity: vi.fn(),
    handleBackup: vi.fn(),
    handleRestore: vi.fn(),
    handleCleanupOrphans: vi.fn(),
  },
  updates: {
    state: { status: "idle" },
    preferences: settings.updatePreferences,
    checkForUpdate: vi.fn(),
    installUpdate: vi.fn(),
    restartAfterUpdate: vi.fn(),
    openReleasePage: vi.fn(),
    patchPreferences: vi.fn(),
  },
  questionBank: { preferences: undefined, patch: vi.fn() },
} as unknown as SettingsContextValue;

describe("SettingsModal", () => {
  it("keeps the installed version and update controls in place during a check", () => {
    const actions = {
      onCheck: vi.fn(), onInstall: vi.fn(), onRestart: vi.fn(), onOpenRelease: vi.fn(), onPatch: vi.fn(),
      preferences: settings.updatePreferences,
    };
    const { rerender } = render(<SettingsUpdatesPanel {...actions} state={{ status: "up_to_date", currentVersion: "1.0.3", checkedAt: "" }} />);
    const button = screen.getByRole("button", { name: "업데이트 확인" });
    fireEvent.click(button);

    rerender(<SettingsUpdatesPanel {...actions} state={{ status: "checking", currentVersion: "1.0.3" }} />);
    expect(screen.getByText("현재 버전: 1.0.3")).toBeVisible();
    expect(screen.getByRole("button", { name: "업데이트 확인" })).toBe(button);
    expect(screen.getByRole("status")).toHaveTextContent("업데이트를 확인하는 중입니다");
    expect(button.compareDocumentPosition(screen.getByRole("status")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    expect(actions.onCheck).toHaveBeenCalledOnce();

    rerender(<SettingsUpdatesPanel {...actions} state={{ status: "error", currentVersion: "1.0.3", code: "check_failed", message: "업데이트 서버에 연결하지 못했습니다." }} />);
    expect(screen.getByText("현재 버전: 1.0.3")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("업데이트 서버에 연결하지 못했습니다.");
    fireEvent.click(button);
    expect(actions.onCheck).toHaveBeenCalledTimes(2);
  });

  it("uses the shared settings layout and explains maintenance effects", async () => {
    let finishIntegrity!: () => void;
    const runIntegrity = vi.fn(() => new Promise<void>(resolve => { finishIntegrity = resolve; }));
    render(<SettingsModal initialTab="data" dataActions={{ integrityReport: null, backup: vi.fn(), restore: vi.fn(), runIntegrity, cleanupOrphans: vi.fn() }} updateActions={{ state: { status: "idle" }, check: vi.fn(), install: vi.fn(), restart: vi.fn(), openReleasePage: vi.fn() }} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "설정" })).toHaveClass("settings-modal");
    expect(screen.getByText(/복원은 확인 후 현재 데이터를 백업 내용으로 바꾸고 다시 불러옵니다/)).toBeInTheDocument();
    expect(screen.getByText(/무결성 검사는 저장 자료와 이미지 연결을 점검해 결과를 표시하며 자동 수정하지 않습니다/)).toBeInTheDocument();
    expect(screen.getByText(/미사용 이미지 정리는 확인 후 자료에서 참조하지 않는 이미지 파일을 삭제합니다/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "무결성 검사" }));
    expect(runIntegrity).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toHaveTextContent("무결성 검사 중");
    await act(async () => { finishIntegrity(); });
  });

  it("opens the requested initial tab and updates view preferences", async () => {
    render(
      <SettingsModal
        initialTab="view"
        dataActions={{
          integrityReport: null,
          backup: vi.fn(),
          restore: vi.fn(),
          runIntegrity: vi.fn(),
          cleanupOrphans: vi.fn(),
        }}
        updateActions={{
          state: { status: "idle" },
          check: vi.fn(),
          install: vi.fn(),
          restart: vi.fn(),
          openReleasePage: vi.fn(),
        }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("heading", { name: "설정" })).toHaveLength(1);
    expect(screen.getByText("보기, 시험, 연결과 데이터 동작을 관리합니다.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "닫기" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "보기" })).toHaveClass("active");
    fireEvent.click(screen.getByLabelText("정답 가리기"));
    expect(patchView).toHaveBeenCalledWith({ hideAnswers: true });

    fireEvent.click(screen.getByRole("button", { name: "학습" }));
    fireEvent.click(screen.getByRole("button", { name: "시험" }));
    expect(screen.getByLabelText("기본 제한 시간(분)")).toBeInTheDocument();
    expect(screen.getByLabelText("답안지 처음 열기")).toBeInTheDocument();
    expect(screen.getByLabelText("종료 전 경고")).toBeInTheDocument();
    expect(screen.getByLabelText("시간 만료 시 자동 제출")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("종료 전 경고"));
    expect(mockCtx.examPreferences.patch).toHaveBeenCalledWith({ warnBeforeEnd: false });
    fireEvent.click(screen.getByLabelText("답안지 처음 열기"));
    expect(mockCtx.examPreferences.patch).toHaveBeenCalledWith({ realExamAnswerSheetOpen: false });
    fireEvent.click(screen.getByLabelText("시간 만료 시 자동 제출"));
    expect(mockCtx.examPreferences.patch).toHaveBeenCalledWith({ autoSubmitOnTimeExpired: true });
    fireEvent.click(screen.getByRole("button", { name: "보관함" }));
    expect(screen.getByText("자료 표시 방식")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "보기" }));
    expect(screen.getByText("원본 페이지 보존")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "AI & 연결" }));
    fireEvent.click(screen.getByRole("button", { name: /^가져오기 기본값$/ }));
    expect(screen.getByText("가져오기 검토 기본 펼침")).toBeInTheDocument();
  });
});
