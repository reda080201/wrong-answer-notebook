import { useCallback, useEffect, useState } from "react";
import type { ProblemSheetDisplayMode, ViewPreferences } from "../../../types";
import { writeUiStorageValue } from "../../../services/uiStorage";
import type { AnswerViewMode } from "../components/EntryAnswerKey";

type SheetLayout = ViewPreferences["sheetLayout"];
type FocusTextSize = ViewPreferences["fontSize"];
export type StudyPanel = "question" | "answer" | "explanation" | "notes" | "images";

const SHEET_LAYOUT_KEY = "wrong-answer-sheet-layout";
const ANSWER_VIEW_KEY = "wrong-answer-answer-view";
const ANSWER_HIDE_KEY = "wrong-answer-answer-hidden";
const FOCUS_TEXT_SIZE_KEY = "wrong-answer-focus-text-size";
const FOCUS_PANEL_KEY = "wrong-answer-focus-last-panel";
const STUDY_CONTROL_COMPACT_KEY = "wrong-answer-study-control-compact";

function loadSheetLayout(): SheetLayout {
  const saved = localStorage.getItem(SHEET_LAYOUT_KEY);
  return saved === "columns" ? "columns" : "single";
}

function loadAnswerView(): AnswerViewMode {
  return localStorage.getItem(ANSWER_VIEW_KEY) === "table" ? "table" : "card";
}

function loadAnswerHidden(): boolean {
  return localStorage.getItem(ANSWER_HIDE_KEY) === "true";
}

function loadFocusTextSize(): FocusTextSize {
  const saved = localStorage.getItem(FOCUS_TEXT_SIZE_KEY);
  return saved === "large" || saved === "xlarge" ? saved : "normal";
}

function loadFocusPanel(): StudyPanel {
  const saved = localStorage.getItem(FOCUS_PANEL_KEY);
  return saved === "answer" || saved === "explanation" || saved === "notes" || saved === "images"
    ? saved
    : "question";
}

function loadStudyControlCompact(): boolean {
  const saved = localStorage.getItem(STUDY_CONTROL_COMPACT_KEY);
  if (saved === "true") return true;
  if (saved === "false") return false;
  return typeof window !== "undefined" && window.matchMedia?.("(max-height: 760px)").matches;
}

export function useEntryDetailViewPreferences(
  viewPreferences: ViewPreferences | undefined,
  onViewPreferencesChange: ((patch: Partial<ViewPreferences>) => void) | undefined,
) {
  const [focusTextSize, setFocusTextSize] = useState<FocusTextSize>(
    viewPreferences?.fontSize ?? loadFocusTextSize,
  );
  const [activeStudyPanel, setActiveStudyPanel] = useState<StudyPanel>(loadFocusPanel);
  const [sheetLayout, setSheetLayout] = useState<SheetLayout>(viewPreferences?.sheetLayout ?? loadSheetLayout);
  const [answerView, setAnswerView] = useState<AnswerViewMode>(loadAnswerView);
  const [problemSheetDisplayMode, setProblemSheetDisplayMode] = useState<ProblemSheetDisplayMode>(
    viewPreferences?.problemSheetDisplayMode ?? "questions",
  );
  const [hideAnswers, setHideAnswers] = useState(viewPreferences?.hideAnswers ?? loadAnswerHidden);
  const [studyControlCompact, setStudyControlCompact] = useState(
    viewPreferences?.compactToolbar ?? loadStudyControlCompact,
  );

  const updateViewPreference = useCallback(
    <K extends keyof ViewPreferences>(key: K, value: ViewPreferences[K]) => {
      if (key === "sheetLayout") setSheetLayout(value as SheetLayout);
      if (key === "fontSize") setFocusTextSize(value as FocusTextSize);
      if (key === "hideAnswers") setHideAnswers(Boolean(value));
      if (key === "compactToolbar") setStudyControlCompact(Boolean(value));
      if (key === "problemSheetDisplayMode") setProblemSheetDisplayMode(value as ProblemSheetDisplayMode);
      onViewPreferencesChange?.({ [key]: value } as Partial<ViewPreferences>);
    },
    [onViewPreferencesChange],
  );

  const [appliedViewPreferences, setAppliedViewPreferences] = useState(viewPreferences);
  if (appliedViewPreferences !== viewPreferences) {
    setAppliedViewPreferences(viewPreferences);
    if (viewPreferences) {
      setSheetLayout(viewPreferences.sheetLayout);
      setFocusTextSize(viewPreferences.fontSize);
      setHideAnswers(viewPreferences.hideAnswers);
      setStudyControlCompact(viewPreferences.compactToolbar);
      setProblemSheetDisplayMode(viewPreferences.problemSheetDisplayMode);
    }
  }

  useEffect(() => {
    writeUiStorageValue(ANSWER_VIEW_KEY, answerView);
  }, [answerView]);

  useEffect(() => {
    writeUiStorageValue(FOCUS_PANEL_KEY, activeStudyPanel);
  }, [activeStudyPanel]);

  useEffect(() => {
    if (onViewPreferencesChange) return;
    writeUiStorageValue(SHEET_LAYOUT_KEY, sheetLayout);
  }, [onViewPreferencesChange, sheetLayout]);

  useEffect(() => {
    if (onViewPreferencesChange) return;
    writeUiStorageValue(ANSWER_HIDE_KEY, hideAnswers ? "true" : "false");
  }, [hideAnswers, onViewPreferencesChange]);

  useEffect(() => {
    if (onViewPreferencesChange) return;
    writeUiStorageValue(FOCUS_TEXT_SIZE_KEY, focusTextSize);
  }, [focusTextSize, onViewPreferencesChange]);

  useEffect(() => {
    if (onViewPreferencesChange) return;
    writeUiStorageValue(STUDY_CONTROL_COMPACT_KEY, studyControlCompact ? "true" : "false");
  }, [onViewPreferencesChange, studyControlCompact]);

  return {
    focusTextSize,
    activeStudyPanel,
    setActiveStudyPanel,
    sheetLayout,
    answerView,
    setAnswerView,
    problemSheetDisplayMode,
    hideAnswers,
    setHideAnswers,
    studyControlCompact,
    updateViewPreference,
  };
}
