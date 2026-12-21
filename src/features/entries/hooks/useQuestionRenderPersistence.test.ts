import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteImage, saveImageFiles } from "../../../api";
import type { EntryPatch } from "../../../hooks/useEntries";
import type { WrongAnswerEntry } from "../../../types";
import { useQuestionRenderPersistence } from "./useQuestionRenderPersistence";

vi.mock("../../../api", () => ({ deleteImage: vi.fn(), saveImageFiles: vi.fn() }));

const identity = { questionNumber: "1", scope: "question", rendererVersion: "legacy" } as const;
const renderInput = {
  ...identity,
  blob: new Blob(["render"]),
  filename: "render",
  canonicalFingerprint: "new-render",
};

describe("useQuestionRenderPersistence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(saveImageFiles).mockResolvedValue(["new.png"]);
    vi.mocked(deleteImage).mockResolvedValue(undefined);
  });

  it("cleans up the new image after a failed write and allows retrying", async () => {
    const entry = { id: "entry" } as WrongAnswerEntry;
    const patchEntry = vi.fn<(id: string, patch: EntryPatch) => Promise<void>>()
      .mockRejectedValueOnce(new Error("write failed"))
      .mockResolvedValueOnce(undefined);
    const { result } = renderHook(() => useQuestionRenderPersistence(entry, [entry], patchEntry));

    await expect(result.current.onPersistQuestionRender(renderInput)).rejects.toThrow("write failed");
    expect(deleteImage).toHaveBeenCalledExactlyOnceWith("new.png");
    await expect(result.current.onPersistQuestionRender(renderInput)).resolves.toBeUndefined();
    expect(patchEntry).toHaveBeenCalledTimes(2);
  });

  it("protects legacy render metadata from verification of an outdated fingerprint", async () => {
    const entry = {
      id: "entry",
      questionRenderVerification: [{ questionNumber: "1", status: "unverified", canonicalFingerprint: "current" }],
    } as WrongAnswerEntry;
    const patchEntry = async (_id: string, patch: EntryPatch) => {
      if (typeof patch === "function") patch(entry);
    };
    const { result } = renderHook(() => useQuestionRenderPersistence(entry, [entry], patchEntry));

    await expect(result.current.onUpdateQuestionRenderVerification({
      ...identity, status: "verified", expectedFingerprint: "outdated",
    })).rejects.toThrow("정리본이 변경되어");
  });
});
