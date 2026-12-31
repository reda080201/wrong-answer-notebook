import { withBuiltInPromptTemplates } from "../services/api/prompts";
import { Button, IconButton } from "../shared/ui";
import { useRef, useState } from "react";
import { normalizeRemoteMcpBaseUrl } from "../features/chatgpt/services/chatGptConnection";
import type {
  ExamPreferences,
  GptMcpPreferences,
  ChatGptMcpPreferences,
  ImagePreferences,
  IntegrityReport,
  ViewPreferences,
} from "../types";
import type { AppUpdateState } from "../features/updater/model/appUpdate";
import Dialog from "../shared/ui/Dialog";
import { useSettingsContext } from "../contexts/SettingsContext";
import { X } from "lucide-react";
import SettingsTabList from "./SettingsTabList";
import SettingsThemePanel from "./settings/SettingsThemePanel";
import SettingsViewPanel from "./settings/SettingsViewPanel";
import { SettingsAdvancedPanel, SettingsDataPanel, SettingsExamPanel, SettingsImagesPanel, SettingsLibraryPanel, SettingsUpdatesPanel } from "./settings/SettingsOperationalPanels";
import SettingsAiPanel from "./settings/SettingsAiPanel";
import SettingsTemplatesPanel from "./settings/SettingsTemplatesPanel";
import { useAppDialog } from "../shared/ui/AppDialogProvider";
import SettingsMcpPanel from "./settings/SettingsMcpPanel";
import SettingsChatGptPanel from "./settings/SettingsChatGptPanel";
import SettingsMcpBridgePanel from "./settings/SettingsMcpBridgePanel";

export type SettingsTab =
  | "theme"
  | "ai"
  | "view"
  | "library"
  | "exam"
  | "images"
  | "gpt-mcp"
  | "chatgpt"
  | "data"
  | "templates"
  | "advanced"
  | "updates";

type SettingsCategory = "general" | "view" | "study" | "ai_connection" | "data" | "advanced";

const SETTINGS_CATEGORIES: Array<[SettingsCategory, string]> = [
  ["general", "일반"],
  ["view", "보기"],
  ["study", "학습"],
  ["ai_connection", "AI & 연결"],
  ["data", "데이터"],
  ["advanced", "고급"],
];

function categoryForTab(tab: SettingsTab): SettingsCategory {
  if (tab === "ai" || tab === "gpt-mcp" || tab === "chatgpt") return "ai_connection";
  if (tab === "theme") return "general";
  if (tab === "view" || tab === "images") return "view";
  if (tab === "library" || tab === "exam" || tab === "templates") return "study";
  if (tab === "data") return "data";
  return "advanced";
}

interface SettingsModalProps {
  onClose: () => void;
  initialTab?: SettingsTab;
  returnFocusFallback?: () => HTMLElement | null;
  dataActions: {
    integrityReport: IntegrityReport | null;
    backup: () => Promise<void>;
    restore: () => Promise<void>;
    runIntegrity: () => Promise<void>;
    cleanupOrphans: () => Promise<void>;
    restoreReloadPending?: boolean;
    retryRestoreReload?: () => Promise<void>;
  };
  updateActions: {
    state: AppUpdateState;
    check: () => Promise<void>;
    install: () => Promise<void>;
    restart: () => Promise<void>;
    openReleasePage: () => void | Promise<void>;
  };
  onReplayOnboarding?: () => void;
}

export default function SettingsModal({
  onClose,
  initialTab,
  returnFocusFallback,
  dataActions,
  updateActions,
  onReplayOnboarding,
}: SettingsModalProps) {
  const ctx = useSettingsContext();
  const settings = ctx.settings;
  const settingsError = ctx.settingsError;
  const settingsSaveState = ctx.settingsSaveState;
  const retrySettingsSave = ctx.retrySettingsSave;
  const settingsMessage = ctx.settingsMessage;
  const clearSettingsError = ctx.clearSettingsError;
  const setSettingsMessage = ctx.setSettingsMessage;
  const patchSettings = ctx.patchSettings;
  const theme = ctx.theme.current;
  const setTheme = ctx.theme.set;
  const aiProviderStatus = ctx.aiProvider.status;
  const aiProviderStatusLoading = ctx.aiProvider.statusLoading;
  const aiProviderOperationPending = ctx.aiProvider.operationPending;
  const aiProviderStatusError = ctx.aiProvider.statusError;
  const aiProviderKeyInput = ctx.aiProvider.keyInput;
  const setAiProviderKeyInput = ctx.aiProvider.setKeyInput;
  const updateAiProviderConfig = ctx.aiProvider.updateConfig;
  const storeAiProviderKey = ctx.aiProvider.storeKey;
  const removeAiProviderKey = ctx.aiProvider.removeKey;
  const testAiProvider = ctx.aiProvider.testConnection;
  const saveTemplate = ctx.templates.save;
  const deleteTemplate = ctx.templates.delete;
  const savePromptTemplate = ctx.promptTemplates.save;
  const saveMemoTemplate = ctx.memoTemplates.save;
  const deletePromptTemplate = ctx.promptTemplates.delete;
  const deleteMemoTemplate = ctx.memoTemplates.delete;
  const integrityReport = dataActions.integrityReport;
  const handleBackup = dataActions.backup;
  const handleRestore = dataActions.restore;
  const runIntegrity = dataActions.runIntegrity;
  const handleCleanupOrphans = dataActions.cleanupOrphans;
  const mcpBridgeSettings = ctx.mcpBridge.settings;
  const mcpBridgeStatus = ctx.mcpBridge.status;
  const mcpBridgePortInput = ctx.mcpBridge.portInput;
  const setMcpBridgePortInput = ctx.mcpBridge.setPortInput;
  const updateMcpBridgeConfig = ctx.mcpBridge.updateConfig;
  const applyMcpBridgePort = ctx.mcpBridge.applyPort;
  const testMcpBridgeConnection = async () => { await ctx.mcpBridge.testConnection(); };
  const createMcpBridgePairing = ctx.mcpBridge.createPairing;
  const rotateMcpBridgeCredential = ctx.mcpBridge.rotateCredential;
  const disconnectMcpBridgeClients = ctx.mcpBridge.disconnectClients;
  const mcpBridgePairingSession = ctx.mcpBridge.pairingSession;
  const isMcpBridgePairingPending = ctx.mcpBridge.isPairingPending;
  const isMcpBridgeConnectionTesting = ctx.mcpBridge.isConnectionTesting;
  const isMcpBridgeBrowserBlocked = ctx.mcpBridge.isBrowserBlocked;
  const updateState = updateActions.state;
  const onCheckForUpdate = updateActions.check;
  const onInstallUpdate = updateActions.install;
  const onRestartAfterUpdate = updateActions.restart;
  const onOpenReleasePage = updateActions.openReleasePage;
  const onPatchUpdatePreferences = ctx.updates.patchPreferences;

  const bridgePortValue = mcpBridgePortInput ?? String(mcpBridgeSettings.port);
  const bridgeControlsDisabled = isMcpBridgeBrowserBlocked;
  const [connectionSection, setConnectionSection] = useState<"api" | "external" | "import">(() => initialTab === "chatgpt" ? "external" : initialTab === "gpt-mcp" ? "import" : "api");
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(categoryForTab(initialTab ?? "theme"));
  const { confirm } = useAppDialog();
  const [templateDirty, setTemplateDirty] = useState(false);
  const closeSettings = async () => {
    if (!templateDirty || await confirm({
      title: "템플릿 변경사항을 버릴까요?",
      message: "저장하지 않은 이름과 내용이 사라집니다.",
      cancelLabel: "계속 작성",
      confirmLabel: "변경사항 버리기",
      variant: "destructive",
    })) onClose();
  };
  const [dataOperation, setDataOperation] = useState<string | null>(null);
  const dataOperationLock = useRef(false);
  const [studySubtab, setStudySubtab] = useState<"library" | "exam" | "templates">(
    initialTab === "exam" || initialTab === "templates" ? initialTab : "library",
  );
  const [previousInitialTab, setPreviousInitialTab] = useState(initialTab);
  if (initialTab !== previousInitialTab) {
    setPreviousInitialTab(initialTab);
    if (initialTab) {
      setActiveCategory(categoryForTab(initialTab));
      if (initialTab === "ai" || initialTab === "gpt-mcp" || initialTab === "chatgpt") setConnectionSection(initialTab === "chatgpt" ? "external" : initialTab === "gpt-mcp" ? "import" : "api");
      if (initialTab === "library" || initialTab === "exam" || initialTab === "templates") setStudySubtab(initialTab);
    }
  }
  const savePreference = async (operation: () => Promise<void>) => {
    setSettingsMessage(null);
    try {
      await operation();
    } catch (error) {
      setSettingsMessage(error instanceof Error ? error.message : "설정을 저장하지 못했습니다.");
    }
  };
  const patchView = async (patch: Partial<ViewPreferences>) => {
    await savePreference(() => ctx.viewPreferences.patch(patch));
  };
  const patchExam = async (patch: Partial<ExamPreferences>) => {
    await savePreference(() => ctx.examPreferences.patch(patch));
  };
  const patchImages = async (patch: Partial<ImagePreferences>) => {
    await savePreference(() => ctx.imagePreferences.patch(patch));
  };
  const patchGptMcp = async (patch: Partial<GptMcpPreferences>) => {
    await savePreference(() => ctx.gptMcpPreferences.patch(patch));
  };
  const patchChatGpt = async (patch: Partial<ChatGptMcpPreferences>) => {
    await savePreference(() => ctx.chatGptMcpPreferences.patch(patch));
  };
  const runDataOperation = (label: string, operation: () => Promise<void>) => {
    if (dataOperationLock.current) return;
    dataOperationLock.current = true;
    setSettingsMessage("");
    setDataOperation(label);
    void (async () => { await operation(); })().catch((error) => {
      setSettingsMessage(error instanceof Error ? error.message : `${label} 작업을 완료하지 못했습니다.`);
    }).finally(() => { dataOperationLock.current = false; setDataOperation(null); });
  };

  const renderMcpBridgePanel = () => (
    <SettingsMcpBridgePanel
      settings={mcpBridgeSettings}
      status={mcpBridgeStatus}
      portInput={bridgePortValue}
      controlsDisabled={bridgeControlsDisabled}
      connectionTesting={isMcpBridgeConnectionTesting}
      onPortInputChange={setMcpBridgePortInput}
      onApplyPort={applyMcpBridgePort}
      onToggleEnabled={(enabled) => updateMcpBridgeConfig({ enabled })}
      onTestConnection={testMcpBridgeConnection}
      onCreatePairing={createMcpBridgePairing}
      onRotateCredential={rotateMcpBridgeCredential}
      onDisconnectClients={disconnectMcpBridgeClients}
      pairingSession={mcpBridgePairingSession}
      pairingPending={isMcpBridgePairingPending}
    />
  );

  const saveRemoteBaseUrl = async (raw: string) => {
    if (!raw.trim()) {
      await patchChatGpt({ remoteBaseUrl: undefined });
      return;
    }
    const normalized = normalizeRemoteMcpBaseUrl(raw);
    await patchChatGpt({ remoteBaseUrl: normalized.baseUrl });
  };

  return (
    <Dialog open onClose={() => void closeSettings()} className="settings-modal" ariaLabel="설정" size="xl" scrollMode="custom" returnFocusFallback={returnFocusFallback}>
        <header className="modal-head">
          <div>
            <h2>설정</h2>
            <p className="form-hint">보기, 시험, 연결과 데이터 동작을 관리합니다.</p>
          </div>
          <IconButton label="닫기" title="닫기" onClick={() => void closeSettings()}>
            <X size={18} aria-hidden="true" />
          </IconButton>
        </header>

        {(settingsError || settingsMessage) && (
          <div className="settings-message">
            <span role={settingsError ? "alert" : "status"}>{settingsError || settingsMessage}</span>
            {dataActions.restoreReloadPending && dataActions.retryRestoreReload && <Button onClick={() => void dataActions.retryRestoreReload?.()}>다시 불러오기</Button>}
            <button
              type="button"
              onClick={() => {
                clearSettingsError();
                setSettingsMessage(null);
              }}
            >
              닫기
            </button>
          </div>
        )}
        {settingsSaveState === "saving" && <p className="form-hint" role="status">설정 저장 중...</p>}
        {settingsSaveState === "error" && retrySettingsSave && <Button onClick={() => void savePreference(retrySettingsSave)}>설정 다시 저장</Button>}

        <div className="settings-modal-body">
          <div className="settings-modal-tabs">
            <SettingsTabList activeTab={activeCategory} tabs={SETTINGS_CATEGORIES} onSelect={setActiveCategory} />
          </div>

          <section className="settings-modal-panel">
            {activeCategory === "general" && (
              <SettingsThemePanel theme={theme} onThemeChange={setTheme} />
            )}

            {activeCategory === "ai_connection" && (
              <>
              <nav className="settings-study-subnav" aria-label="AI 연결 하위 메뉴">
                {([["api", "앱 내 AI"], ["external", "외부 도구 연결"], ["import", "가져오기 기본값"]] as const).map(([id, label]) => <button type="button" key={id} aria-current={connectionSection === id ? "page" : undefined} className={connectionSection === id ? "is-active" : ""} onClick={() => setConnectionSection(id)}>{label}</button>)}
              </nav>
              {connectionSection === "api" && <><h3 className="settings-section-title">앱 내 AI</h3><p className="settings-section-description">제공자와 모델을 연결하면 앱 안에서 대화하거나 문제 모음을 구성할 수 있습니다.</p><SettingsAiPanel provider={settings.aiProvider} status={aiProviderStatus} statusLoading={aiProviderStatusLoading} operationPending={aiProviderOperationPending} statusError={aiProviderStatusError} configSaveError={ctx.aiProvider.configSaveError} onRetryConfig={ctx.aiProvider.retryConfig} keyInput={aiProviderKeyInput} onKeyInputChange={setAiProviderKeyInput} onConfigChange={updateAiProviderConfig} onStoreKey={storeAiProviderKey} onRemoveKey={removeAiProviderKey} onTestConnection={() => void testAiProvider()} /></>}
              {connectionSection !== "api" && <SettingsMcpPanel section={connectionSection} preferences={settings.gptMcpPreferences} onPatch={patchGptMcp} bridgePanel={connectionSection === "external" ? renderMcpBridgePanel() : null} />}
              {connectionSection === "external" && <details className="settings-disclosure" open={initialTab === "chatgpt"}><summary>ChatGPT 외부 연결 설정</summary><SettingsChatGptPanel
                preferences={settings.chatGptMcpPreferences}
                status={mcpBridgeStatus}
                onPatch={patchChatGpt}
                onSaveRemoteBaseUrl={async (raw) => {
                  try { await saveRemoteBaseUrl(raw); } catch (error) { setSettingsMessage(error instanceof Error ? error.message : "외부 MCP URL을 저장하지 못했습니다."); }
                }}
              /></details>}
              </>
            )}

            {activeCategory === "view" && (
              <>
              <SettingsViewPanel
                preferences={settings.viewPreferences}
                onPatch={patchView}
              />
              <SettingsImagesPanel preferences={settings.imagePreferences} onPatch={(patch) => void patchImages(patch)} />
              </>
            )}

            {activeCategory === "study" && (
              <>
              <nav className="settings-study-subnav" aria-label="학습 설정 하위 메뉴">
                {(["library", "exam", "templates"] as const).map((tab) => (
                  <button key={tab} type="button" className={studySubtab === tab ? "is-active" : ""} aria-current={studySubtab === tab ? "page" : undefined} onClick={() => setStudySubtab(tab)}>
                    {tab === "library" ? "보관함" : tab === "exam" ? "시험" : "템플릿"}
                  </button>
                ))}
              </nav>
              {studySubtab === "library" && <SettingsLibraryPanel preferences={settings.libraryPreferences} onPatch={(patch) => void savePreference(() => patchSettings({ libraryPreferences: { ...(settings.libraryPreferences ?? { separateMockExams: false, defaultUnitView: "home", listDensity: "standard", showUserFolders: true, displayMode: "standard" }), ...patch } }))} />}
              {studySubtab === "exam" && <SettingsExamPanel preferences={settings.examPreferences} onPatch={(patch) => void patchExam(patch)} />}
              </>
            )}
            <div hidden={activeCategory !== "study" || studySubtab !== "templates"}>
              <SettingsTemplatesPanel
                templates={settings.templates}
                promptTemplates={withBuiltInPromptTemplates(settings.promptTemplates)}
                memoTemplates={settings.memoTemplates}
                saveTemplate={saveTemplate}
                deleteTemplate={deleteTemplate}
                savePromptTemplate={savePromptTemplate}
                deletePromptTemplate={deletePromptTemplate}
                saveMemoTemplate={saveMemoTemplate}
                deleteMemoTemplate={deleteMemoTemplate}
                onError={setSettingsMessage}
                onDirtyChange={setTemplateDirty}
              />
            </div>

            {activeCategory === "data" && (
              <SettingsDataPanel settings={settings} report={integrityReport} operationStatus={dataOperation} onBackup={() => runDataOperation("백업 작업 중…", handleBackup)} onRestore={() => runDataOperation("복원 작업 중…", handleRestore)} onIntegrity={() => runDataOperation("무결성 검사 중…", runIntegrity)} onCleanup={() => runDataOperation("미사용 이미지 정리 중…", handleCleanupOrphans)} onAutoBackupChange={(enabled) => void savePreference(() => patchSettings({ autoBackup: { ...settings.autoBackup, enabled } }))} />
            )}

            {activeCategory === "advanced" && (
              <>
              <SettingsAdvancedPanel />
              <SettingsUpdatesPanel state={updateState} onCheck={() => void onCheckForUpdate()} onInstall={() => void onInstallUpdate()} onRestart={() => void onRestartAfterUpdate()} onOpenRelease={onOpenReleasePage} preferences={settings.updatePreferences} onPatch={(patch) => void savePreference(() => onPatchUpdatePreferences(patch))} />
              {onReplayOnboarding && <section className="settings-panel-section"><h3>도움말</h3><p className="form-hint">핵심 화면과 가져오기 흐름을 다시 안내합니다.</p><Button onClick={onReplayOnboarding}>시작 안내 다시 보기</Button></section>}
              </>
            )}
          </section>
        </div>
    </Dialog>
  );
}
