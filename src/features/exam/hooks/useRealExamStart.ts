import { useState } from "react";
import type { ExamOpenOptions, ExamOpenResult } from "../../../hooks/useExamSessionController";
import type { ExamPreferences, ExamSession, WrongAnswerEntry } from "../../../types";
import type { RealExamTimePreset } from "../components/RealExamStartDialog";
import { prefersCompactExamLayout } from "../services/examLayout";

export function useRealExamStart(
  preferences: ExamPreferences,
  session: ExamSession | undefined,
  startError: { entryId: string; message: string } | null,
  openExamSession: (entry: WrongAnswerEntry, options: ExamOpenOptions) => ExamOpenResult,
) {
  const [entry, setEntry] = useState<WrongAnswerEntry | null>(null);
  const [timePreset, setTimePreset] = useState<RealExamTimePreset>("50");
  const [customMinutes, setCustomMinutes] = useState("50");
  const [showTimer, setShowTimer] = useState(true);
  const [answerSheetOpen, setAnswerSheetOpen] = useState(true);
  const [answerSheetLayout, setAnswerSheetLayout] = useState<NonNullable<ExamOpenOptions["answerSheetLayout"]>>("auto");

  const parsedMinutes = Number(customMinutes);
  const customTimeError =
    timePreset === "custom" && (!Number.isInteger(parsedMinutes) || parsedMinutes < 1 || parsedMinutes > 720)
      ? "1~720분 사이의 정수를 입력하세요."
      : null;

  const open = (selectedEntry: WrongAnswerEntry | null) => {
    const minutes = preferences.defaultRealExamMinutes ?? 50;
    const preset = [30, 50, 80, 100].includes(minutes) ? String(minutes) as RealExamTimePreset : "custom";
    setTimePreset(preset);
    setCustomMinutes(String(minutes));
    setShowTimer(preferences.showTimer);
    setAnswerSheetOpen(!prefersCompactExamLayout() && (preferences.realExamAnswerSheetOpen ?? true));
    setAnswerSheetLayout(preferences.defaultAnswerSheetLayout ?? "auto");
    setEntry(selectedEntry);
  };

  const start = (selectedEntry: WrongAnswerEntry) => {
    if (!session && customTimeError) return;
    const result = openExamSession(selectedEntry, {
      mode: "real",
      resumable: session,
      timeLimitMinutes: session?.timeLimitMinutes ?? (timePreset === "custom" ? parsedMinutes : Number(timePreset)),
      showTimer: session?.showTimer ?? showTimer,
      answerSheetOpen: session?.answerSheetOpen ?? answerSheetOpen,
      answerSheetLayout: session?.answerSheetLayout ?? answerSheetLayout,
    });
    if (result.ok) setEntry(null);
  };

  return {
    open,
    dialogProps: {
      entry,
      session,
      error: startError?.entryId === entry?.id ? startError?.message : undefined,
      customTimeError,
      timePreset,
      customMinutes,
      showTimer,
      answerSheetOpen,
      answerSheetLayout,
      onTimePresetChange: setTimePreset,
      onCustomMinutesChange: setCustomMinutes,
      onShowTimerChange: setShowTimer,
      onAnswerSheetOpenChange: setAnswerSheetOpen,
      onAnswerSheetLayoutChange: setAnswerSheetLayout,
      onClose: () => setEntry(null),
      onStart: start,
    },
  };
}
