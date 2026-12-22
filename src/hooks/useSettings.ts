import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { defaultSettings, errorMessage, loadSettings, saveSettings } from "../api";
import type {
  AppSettings,
  ChatGptMcpPreferences,
  EntryTemplate,
  ExamPreferences,
  ExamPrintPreferences,
  GptMcpPreferences,
  ImagePreferences,
  MemoTemplate,
  PromptTemplate,
  ViewPreferences,
  AppUpdatePreferences,
  QuestionBankPreferences,
} from "../types";
import { useSerialTaskQueue } from "./useSerialTaskQueue";

type SettingsRecipe = (current: AppSettings) => AppSettings;
type SettingsChange = { section: keyof AppSettings; field?: string; apply: SettingsRecipe };

function conflicts(left: SettingsChange, right: SettingsChange) {
  return left.section === right.section
    && (left.field === undefined || right.field === undefined || left.field === right.field);
}

function replaceSections(patch: Partial<AppSettings>): SettingsChange[] {
  return (Object.keys(patch) as (keyof AppSettings)[]).map(section => ({
    section,
    apply: current => ({ ...current, [section]: patch[section] }),
  }));
}

function patchFields<K extends keyof AppSettings>(section: K, patch: Partial<AppSettings[K]>): SettingsChange[] {
  return (Object.keys(patch) as (keyof AppSettings[K])[]).map(field => ({
    section,
    field: String(field),
    apply: current => {
      const next = { ...current[section], [field]: patch[field] };
      if (section === "viewPreferences" && field === "hideAnswers") {
        return {
          ...current,
          viewPreferences: next as ViewPreferences,
          answerViewPreferences: { ...current.answerViewPreferences, hideAnswers: (next as ViewPreferences).hideAnswers },
        };
      }
      return { ...current, [section]: next };
    },
  }));
}

export function useSettings() {
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSaveState, setSettingsSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const settingsRef = useRef(settings);
  const persistedSettingsRef = useRef(settings);
  const pendingRecipesRef = useRef(new Map<number, (current: AppSettings) => AppSettings>());
  const mutationRef = useRef(0);
  const failedChangesRef = useRef<{ change: SettingsChange; error: Error }[]>([]);
  const loadedRef = useRef(false);
  const maintenanceBlockedRef = useRef(false);
  const { enqueue, drain } = useSerialTaskQueue();

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const loadSettingsSnapshot = useCallback(async () => {
    let revision = mutationRef.current;
    try {
      await drain();
      revision = mutationRef.current;
      const loaded = await loadSettings();
      return { revision, ok: true as const, settings: loaded };
    } catch (error) {
      return { revision, ok: false as const, error };
    }
  }, [drain]);

  const applySettingsSnapshot = useCallback((result: Awaited<ReturnType<typeof loadSettingsSnapshot>>) => {
    if (result.revision !== mutationRef.current) {
      loadedRef.current = true;
      return false;
    }
    if (!result.ok) {
      loadedRef.current = false;
      setSettingsError(errorMessage(result.error, "설정을 불러오지 못했습니다."));
      return false;
    }
    persistedSettingsRef.current = result.settings;
    pendingRecipesRef.current.clear();
    settingsRef.current = result.settings;
    setSettings(result.settings);
    setSettingsLoaded(true);
    setSettingsError(null);
    loadedRef.current = true;
    return true;
  }, []);

  const refreshSettings = useCallback((): Promise<boolean> => {
    loadedRef.current = false;
    setSettingsError(null);
    return loadSettingsSnapshot().then(applySettingsSnapshot);
  }, [applySettingsSnapshot, loadSettingsSnapshot]);

  useEffect(() => {
    void loadSettingsSnapshot().then(applySettingsSnapshot);
  }, [applySettingsSnapshot, loadSettingsSnapshot]);

  const refreshVisibleSettings = useCallback(() => {
    let next = persistedSettingsRef.current;
    for (const recipe of pendingRecipesRef.current.values()) next = recipe(next);
    settingsRef.current = next;
    setSettings(next);
  }, []);

  const enqueueSettingsChanges = useCallback((requested?: SettingsChange[]) => {
    if (maintenanceBlockedRef.current) {
      return Promise.reject(new Error("백업 또는 복원이 진행 중입니다. 완료된 뒤 다시 시도해 주세요."));
    }
    if (!loadedRef.current) {
      return Promise.reject(new Error("설정을 불러오는 중입니다. 잠시 후 다시 시도해 주세요."));
    }
    if (requested?.length === 0) return Promise.resolve();
    const mutation = ++mutationRef.current;
    const apply = (current: AppSettings, changes: SettingsChange[]) =>
      changes.reduce((next, change) => change.apply(next), current);
    if (requested) {
      pendingRecipesRef.current.set(mutation, current => apply(current, requested));
      refreshVisibleSettings();
    }
    setSettingsError(null);
    setSettingsSaveState("saving");
    return enqueue(async () => {
      const changes = requested ?? failedChangesRef.current.map(item => item.change);
      try {
        if (changes.length) {
          const next = apply(persistedSettingsRef.current, changes);
          await saveSettings(next);
          persistedSettingsRef.current = next;
          failedChangesRef.current = failedChangesRef.current.filter(
            item => !changes.some(change => conflicts(item.change, change)),
          );
        }
      } catch (cause) {
        const error = new Error(errorMessage(cause, "설정을 저장하지 못했습니다."), { cause });
        failedChangesRef.current = [
          ...failedChangesRef.current.filter(item => !changes.some(change => conflicts(item.change, change))),
          ...changes.map(change => ({ change, error })),
        ];
        throw error;
      } finally {
        pendingRecipesRef.current.delete(mutation);
        refreshVisibleSettings();
        if (mutation === mutationRef.current) {
          const remaining = failedChangesRef.current.at(-1);
          setSettingsError(remaining?.error.message ?? null);
          setSettingsSaveState(remaining ? "error" : "saved");
        }
      }
    });
  }, [enqueue, refreshVisibleSettings]);

  const updateSettings = useCallback((next: AppSettings) => enqueueSettingsChanges(replaceSections(next)), [enqueueSettingsChanges]);
  const retrySettingsSave = useCallback(() => enqueueSettingsChanges(), [enqueueSettingsChanges]);
  const flushSettings = useCallback(async () => {
    await drain();
    const remaining = failedChangesRef.current.at(-1);
    if (remaining) throw remaining.error;
  }, [drain]);

  const patchSettings = useCallback((patch: Partial<AppSettings>) => enqueueSettingsChanges(replaceSections(patch)), [enqueueSettingsChanges]);

  const upsertTemplate = useCallback(
    async (template: EntryTemplate) => {
      await enqueueSettingsChanges([{ section: "templates", field: template.id, apply: current => ({
        ...current,
        templates: [
          template,
          ...current.templates.filter((item) => item.id !== template.id),
        ],
      }) }]);
    },
    [enqueueSettingsChanges],
  );

  const removeTemplate = useCallback(
    async (templateId: string) => {
      await enqueueSettingsChanges([{ section: "templates", field: templateId, apply: current => ({
        ...current,
        templates: current.templates.filter((item) => item.id !== templateId),
      }) }]);
    },
    [enqueueSettingsChanges],
  );

  const upsertPromptTemplate = useCallback(
    async (template: PromptTemplate) => {
      await enqueueSettingsChanges([{ section: "promptTemplates", field: template.id, apply: current => ({
        ...current,
        promptTemplates: [
          template,
          ...current.promptTemplates.filter((item) => item.id !== template.id),
        ],
      }) }]);
    },
    [enqueueSettingsChanges],
  );

  const removePromptTemplate = useCallback(
    async (templateId: string) => {
      await enqueueSettingsChanges([{ section: "promptTemplates", field: templateId, apply: current => ({
        ...current,
        promptTemplates: current.promptTemplates.filter(
          (item) => item.id !== templateId || item.builtIn,
        ),
      }) }]);
    },
    [enqueueSettingsChanges],
  );

  const upsertMemoTemplate = useCallback(
    async (template: MemoTemplate) => {
      await enqueueSettingsChanges([{ section: "memoTemplates", field: template.id, apply: current => ({
        ...current,
        memoTemplates: [
          template,
          ...current.memoTemplates.filter((item) => item.id !== template.id),
        ],
      }) }]);
    },
    [enqueueSettingsChanges],
  );

  const removeMemoTemplate = useCallback(
    async (templateId: string) => {
      await enqueueSettingsChanges([{ section: "memoTemplates", field: templateId, apply: current => ({
        ...current,
        memoTemplates: current.memoTemplates.filter(
          (item) => item.id !== templateId || item.builtIn,
        ),
      }) }]);
    },
    [enqueueSettingsChanges],
  );

  const patchViewPreferences = useCallback(
    (patch: Partial<ViewPreferences>) => enqueueSettingsChanges(patchFields("viewPreferences", patch)),
    [enqueueSettingsChanges],
  );

  const patchExamPreferences = useCallback(
    (patch: Partial<ExamPreferences>) => enqueueSettingsChanges(patchFields("examPreferences", patch)),
    [enqueueSettingsChanges],
  );

  const patchExamPrintPreferences = useCallback(
    (patch: Partial<ExamPrintPreferences>) => enqueueSettingsChanges(patchFields("examPrintPreferences", patch)),
    [enqueueSettingsChanges],
  );

  const patchImagePreferences = useCallback(
    (patch: Partial<ImagePreferences>) => enqueueSettingsChanges(patchFields("imagePreferences", patch)),
    [enqueueSettingsChanges],
  );

  const patchGptMcpPreferences = useCallback(
    (patch: Partial<GptMcpPreferences>) => enqueueSettingsChanges(patchFields("gptMcpPreferences", patch)),
    [enqueueSettingsChanges],
  );

  const patchChatGptMcpPreferences = useCallback(
    (patch: Partial<ChatGptMcpPreferences>) => enqueueSettingsChanges(patchFields("chatGptMcpPreferences", patch)),
    [enqueueSettingsChanges],
  );

  const patchUpdatePreferences = useCallback(
    (patch: Partial<AppUpdatePreferences>) => enqueueSettingsChanges(patchFields("updatePreferences", patch)),
    [enqueueSettingsChanges],
  );

  const patchQuestionBankPreferences = useCallback(
    (patch: Partial<QuestionBankPreferences>) => enqueueSettingsChanges(patchFields("questionBankPreferences", patch)),
    [enqueueSettingsChanges],
  );

  const setLastImportTemplate = useCallback(
    (templateId: string) => enqueueSettingsChanges(patchFields("importPreferences", { lastPromptTemplateId: templateId })),
    [enqueueSettingsChanges],
  );

  const setSettingsMaintenanceBlocked = useCallback((blocked: boolean) => {
    maintenanceBlockedRef.current = blocked;
  }, []);

  const clearSettingsError = useCallback(() => setSettingsError(null), []);

  return useMemo(() => ({
    settings,
    settingsError,
    settingsLoaded,
    settingsSaveState,
    setSettings: updateSettings,
    patchSettings,
    patchViewPreferences,
    patchExamPreferences,
    patchExamPrintPreferences,
    patchImagePreferences,
    patchGptMcpPreferences,
    patchChatGptMcpPreferences,
    upsertTemplate,
    removeTemplate,
    upsertPromptTemplate,
    removePromptTemplate,
    upsertMemoTemplate,
    removeMemoTemplate,
    setLastImportTemplate,
    patchUpdatePreferences,
    patchQuestionBankPreferences,
    refreshSettings,
    retrySettingsSave,
    flushSettings,
    setSettingsMaintenanceBlocked,
    clearSettingsError,
  }), [
    settings,
    settingsError,
    settingsLoaded,
    settingsSaveState,
    updateSettings,
    patchSettings,
    patchViewPreferences,
    patchExamPreferences,
    patchExamPrintPreferences,
    patchImagePreferences,
    patchGptMcpPreferences,
    patchChatGptMcpPreferences,
    upsertTemplate,
    removeTemplate,
    upsertPromptTemplate,
    removePromptTemplate,
    upsertMemoTemplate,
    removeMemoTemplate,
    setLastImportTemplate,
    patchUpdatePreferences,
    patchQuestionBankPreferences,
    refreshSettings,
    retrySettingsSave,
    flushSettings,
    setSettingsMaintenanceBlocked,
    clearSettingsError,
  ]);
}
