import { useRef } from "react";
import { deleteImage, saveImageFiles } from "../../../api";
import type { EntryPatch } from "../../../hooks/useEntries";
import type { QuestionRenderVerification, WrongAnswerEntry } from "../../../types";
import { collectAllImageReferences } from "../../../utils/entry";

type QuestionRenderIdentity = Required<Pick<QuestionRenderVerification, "questionNumber" | "scope" | "rendererVersion">>;

export type PersistQuestionRenderInput = QuestionRenderIdentity & {
  blob: Blob;
  filename: string;
  canonicalFingerprint: string;
};

export type UpdateQuestionRenderInput = QuestionRenderIdentity & {
  status: QuestionRenderVerification["status"];
  expectedFingerprint?: string;
};

function matchesRender(item: QuestionRenderVerification, identity: QuestionRenderIdentity) {
  return item.questionNumber === identity.questionNumber
    && (item.scope ?? "question") === identity.scope
    && (item.rendererVersion ?? "legacy") === identity.rendererVersion;
}

export function useQuestionRenderPersistence(
  entry: WrongAnswerEntry | null | undefined,
  entries: WrongAnswerEntry[],
  patchEntry: (id: string, patch: EntryPatch) => Promise<void>,
) {
  const saving = useRef(false);

  const onPersistQuestionRender = async ({ blob, filename, ...identity }: PersistQuestionRenderInput) => {
    if (!entry) throw new Error("정리본을 저장할 자료를 찾을 수 없습니다.");
    if (saving.current) throw new Error("정리본 저장이 이미 진행 중입니다.");
    saving.current = true;
    try {
      const file = new File([blob], filename.endsWith(".png") ? filename : filename + ".png", { type: "image/png" });
      const [savedImage] = await saveImageFiles([file]);
      let previousImage: string | undefined;
      let nextVerification: QuestionRenderVerification[] = [];
      try {
        await patchEntry(entry.id, current => {
          const verification = current.questionRenderVerification ?? [];
          previousImage = verification.find(item => matchesRender(item, identity))?.renderedImage;
          nextVerification = [
            ...verification.filter(item => !matchesRender(item, identity)),
            { ...identity, status: "unverified", renderedImage: savedImage },
          ];
          return { questionRenderVerification: nextVerification };
        });
      } catch (error) {
        // Preserve the original write error if image cleanup fails.
        await deleteImage(savedImage).catch(() => undefined);
        throw error;
      }
      if (previousImage && previousImage !== savedImage) {
        const nextEntries = entries.map(item => item.id === entry.id ? { ...item, questionRenderVerification: nextVerification } : item);
        // Storage checks persisted references before removing the retired image.
        if (!collectAllImageReferences(nextEntries).has(previousImage)) {
          await deleteImage(previousImage).catch(() => undefined);
        }
      }
    } finally {
      saving.current = false;
    }
  };

  const onUpdateQuestionRenderVerification = async ({ status, expectedFingerprint, ...identity }: UpdateQuestionRenderInput) => {
    if (!entry) throw new Error("검증 상태를 저장할 자료를 찾을 수 없습니다.");
    await patchEntry(entry.id, current => ({
      questionRenderVerification: (current.questionRenderVerification ?? []).map(item => {
        if (!matchesRender(item, identity)) return item;
        if (status === "verified" && expectedFingerprint && item.canonicalFingerprint !== expectedFingerprint) {
          throw new Error("정리본이 변경되어 다시 확인해야 합니다.");
        }
        return {
          ...item,
          status,
          verifiedAt: status === "verified" ? new Date().toISOString() : undefined,
          verificationSource: status === "verified" ? "user" : undefined,
        };
      }),
    }));
  };

  return { onPersistQuestionRender, onUpdateQuestionRenderVerification };
}
