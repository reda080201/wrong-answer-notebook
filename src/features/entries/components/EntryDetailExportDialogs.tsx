import { useState, type ComponentProps } from "react";
import { v4 as uuidv4 } from "uuid";
import type { WrongAnswerEntry } from "../../../types";
import type { GptSolutionRoundtripDraftStore } from "../../../hooks/useGptSolutionRoundtripDrafts";
import ExportHubModal from "../../export/components/ExportHubModal";
import GptSolutionRoundtripModal from "../../gpt-solution-roundtrip/components/GptSolutionRoundtripModal";
import type { GptSolutionRoundtripDraft } from "../../gpt-solution-roundtrip/model";
import { validateGptSolutionResponse } from "../../gpt-solution-roundtrip/services/gptSolutionRoundtrip";

type HubProps = ComponentProps<typeof ExportHubModal>;
type RoundtripInput = Parameters<NonNullable<HubProps["onStartSolutionRoundtrip"]>>[0];

interface EntryDetailExportDialogsProps {
  entry: WrongAnswerEntry;
  hub?: { key: string; props: Omit<HubProps, "onStartSolutionRoundtrip" | "onClose"> };
  draftStore?: GptSolutionRoundtripDraftStore;
  onApplyRoundtrip?: (
    entry: WrongAnswerEntry,
    patch: Pick<WrongAnswerEntry, "answerKey" | "learningBlocks">,
  ) => Promise<void>;
  onCloseHub: () => void;
}

export default function EntryDetailExportDialogs({
  entry,
  hub,
  draftStore,
  onApplyRoundtrip,
  onCloseHub,
}: EntryDetailExportDialogsProps) {
  const [solutionRoundtrip, setSolutionRoundtrip] = useState<(RoundtripInput & { draftId: string }) | null>(
    null,
  );

  const startRoundtrip =
    onApplyRoundtrip && draftStore?.ready
      ? async (input: RoundtripInput) => {
          const now = new Date().toISOString();
          const draft: GptSolutionRoundtripDraft = {
            id: uuidv4(),
            entryId: entry.id,
            entryUpdatedAt: entry.updatedAt,
            purpose: input.purpose,
            requestedQuestionNumbers: input.questionNumbers,
            questionSnapshot: input.payload,
            status: "shared",
            createdAt: now,
            updatedAt: now,
          };
          await draftStore.upsertDraft(draft);
          setSolutionRoundtrip({ ...input, draftId: draft.id });
          onCloseHub();
        }
      : undefined;

  return (
    <>
      {hub && (
        <ExportHubModal
          key={hub.key}
          {...hub.props}
          onClose={onCloseHub}
          onStartSolutionRoundtrip={startRoundtrip}
        />
      )}

      {solutionRoundtrip && onApplyRoundtrip ? (
        <GptSolutionRoundtripModal
          entry={entry}
          purpose={solutionRoundtrip.purpose}
          questionNumbers={solutionRoundtrip.questionNumbers}
          payload={solutionRoundtrip.payload}
          onClose={() => setSolutionRoundtrip(null)}
          onApply={(patch) => {
            const draft = draftStore?.getDraft(solutionRoundtrip.draftId);
            if (!draft || draft.entryUpdatedAt !== entry.updatedAt) {
              return Promise.reject(
                new Error("검토 시작 뒤 문제지가 수정되었습니다. 최신 내용으로 다시 요청해 주세요."),
              );
            }
            return onApplyRoundtrip(entry, patch);
          }}
          onImportedResponse={async (raw) => {
            const parsed: unknown = JSON.parse(raw);
            const validation = validateGptSolutionResponse(parsed, {
              entryId: entry.id,
              requestedQuestionNumbers: solutionRoundtrip.questionNumbers,
            });
            if (!validation.valid || !validation.response) throw new Error(validation.errors.join(" "));
            if (!draftStore) throw new Error("GPT 해설 초안 저장소를 사용할 수 없습니다.");
            await draftStore.updateDraft(solutionRoundtrip.draftId, (draft) => ({
              ...draft,
              importedResponse: validation.response,
              status: "reviewing" as const,
              updatedAt: new Date().toISOString(),
            }));
          }}
          onApplied={async () => {
            if (!draftStore) throw new Error("GPT 해설 초안 저장소를 사용할 수 없습니다.");
            await draftStore.removeDraft(solutionRoundtrip.draftId);
          }}
        />
      ) : null}
    </>
  );
}
