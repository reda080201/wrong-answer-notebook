import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { EntryFormData } from "../types";
import { useScopedNotebookWork } from "./useScopedNotebookWork";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

it("adds staged materials without asking the desktop backend for a full snapshot", async () => {
  invoke.mockReset().mockResolvedValue("next-revision");
  const { result } = renderHook(() => useScopedNotebookWork());
  const form = { title: "시험지", subject: "수학", question: "1. 문항", entryKind: "problem_sheet" } as EntryFormData;
  let ids: string[] = [];
  await act(async () => {
    ids = await result.current.addEntries([form, form], undefined, true, undefined, "staged-session");
  });
  expect(ids).toHaveLength(2);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("append_scoped_notebook_entries", {
    entries: expect.arrayContaining([expect.objectContaining({ id: ids[0], title: "시험지" })]),
    sessionId: "staged-session",
  });
  expect(result.current.entry?.id).toBe(ids[0]);
  expect(result.current.writeRevision).toBe(1);
});
