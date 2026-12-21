import type { ComponentProps } from "react";
import type { ExportScopeMode, McpSendOptions, WrongAnswerEntry } from "../../../types";
import { getEntryQuestions } from "../../../utils/entryQuestions";
import { normalizeQuestionNumber } from "../../../utils/questionMeta";
import type { QuestionBlock } from "../../../utils/textLayout";
import ChatGptHelpLauncher from "../../chatgpt/components/ChatGptHelpLauncher";
import { buildChatGptSharePayload } from "../../export/services/buildChatGptSharePayload";

export type SyncEntryExportContext = (payload: {
  scope: ExportScopeMode;
  questionNumbers: string[];
  submitted: boolean;
  shareOptions: McpSendOptions;
}) => Promise<void>;

interface EntryQuestionGptHelpProps extends Pick<ComponentProps<typeof ChatGptHelpLauncher>,
  "open" | "onOpenChange" | "returnFocusRef" | "preferences" | "onPreferencesChange" |
  "onCheckLocalMcp" | "remoteMcpConfigured" | "onOpenSettings"
> {
  entry: WrongAnswerEntry;
  entryId: string;
  question?: QuestionBlock;
  scratchNote: string;
  onSyncExportContext: SyncEntryExportContext;
}

export default function EntryQuestionGptHelp({
  entry, entryId, question, scratchNote, onSyncExportContext, ...launcher
}: EntryQuestionGptHelpProps) {
  if (!question) return null;
  const number = normalizeQuestionNumber(String(question.numberLabel ?? question.displayNumber));
  const matches = getEntryQuestions(entry).filter(item => normalizeQuestionNumber(item.questionNumber) === number);
  const sharePayload = buildChatGptSharePayload({
    entry,
    questionNumbers: [number],
    scope: "current",
    preferences: {
      shareQuestionText: true,
      shareChoices: true,
      shareQuestionImages: false,
      shareSourcePageImages: false,
      shareUserResponse: true,
      shareScratchNote: true,
      shareExistingAnswersAndExplanations: true,
    },
  });
  if (matches.length === 1) sharePayload.questions[0].questionText ??= question.body;
  sharePayload.questions[0].scratchNote = scratchNote;
  return (
    <ChatGptHelpLauncher
      {...launcher}
      mode="detail"
      onSyncContext={async sharing => {
        if (matches.length !== 1) throw new Error("같은 번호의 문항 연결이 모호합니다. 문항 연결을 확인한 뒤 동기화하세요.");
        await onSyncExportContext({
          scope: "current",
          questionNumbers: [number],
          submitted: false,
          shareOptions: {
            shareQuestionText: true,
            shareChoices: true,
            shareQuestionImages: sharing.shareQuestionImages,
            shareSourcePageImages: sharing.shareSourcePageImages,
            shareUserResponse: sharing.shareUserResponse,
            shareScratchNote: sharing.shareScratchNote,
            shareExistingAnswersAndExplanations: sharing.shareExistingAnswersAndExplanations,
          },
        });
      }}
      questionContext={{
        contextId: [entryId, question.start, question.displayNumber].join(":"),
        sharePayload,
        questionNumber: number,
        body: question.body,
        choices: question.choices.map(choice => [choice.marker, choice.text].join(" ")),
        scratchNote,
      }}
    />
  );
}
