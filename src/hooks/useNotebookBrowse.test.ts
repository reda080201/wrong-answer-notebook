import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useNotebookBrowse } from "./useNotebookBrowse";
import type { NotebookBrowsePage } from "../services/storageBackend";

const { browseNotebookEntries, previewNotebookEntry } = vi.hoisted(() => ({
  browseNotebookEntries: vi.fn(),
  previewNotebookEntry: vi.fn(),
}));
vi.mock("../services/storageBackend", () => ({
  getStorageBackend: () => ({ browseNotebookEntries, previewNotebookEntry }),
}));

function page(revision: string, id: string): NotebookBrowsePage {
  return { total: 2, counts: { 수학: 2 }, revision, items: [{ id, title: id, subject: "수학" }] };
}

describe("useNotebookBrowse", () => {
  it("reloads the first page when a different revision arrives while paging", async () => {
    browseNotebookEntries.mockReset()
      .mockResolvedValueOnce(page("old", "old-first"))
      .mockResolvedValueOnce(page("new", "new-second"))
      .mockResolvedValueOnce(page("new", "new-first"));
    const { result } = renderHook(() => useNotebookBrowse(true, "problem_sheet", "수학", null));
    await waitFor(() => expect(result.current.page?.items[0]?.id).toBe("old-first"));
    await act(async () => { await result.current.loadMore(); });
    await waitFor(() => expect(result.current.page?.items.map(item => item.id)).toEqual(["new-first"]));
    expect(browseNotebookEntries.mock.calls.map(([, , offset]) => offset)).toEqual([0, 1, 0]);
    expect(previewNotebookEntry).not.toHaveBeenCalled();
  });
});

it("clears a previous error when revisiting a subject and refreshes after writes", async () => {
  browseNotebookEntries.mockReset()
    .mockRejectedValueOnce(new Error("old failure"))
    .mockResolvedValueOnce(page("other", "other"))
    .mockResolvedValueOnce(page("loaded", "before-edit"))
    .mockResolvedValueOnce(page("edited", "after-edit"));
  const { result, rerender } = renderHook(
    ({ subject, revision }) => useNotebookBrowse(true, "problem_sheet", subject, null, revision),
    { initialProps: { subject: "math", revision: 0 } },
  );
  await waitFor(() => expect(result.current.error).toContain("old failure"));
  rerender({ subject: "english", revision: 0 });
  await waitFor(() => expect(result.current.page?.revision).toBe("other"));
  rerender({ subject: "math", revision: 0 });
  await waitFor(() => expect(result.current.page?.revision).toBe("loaded"));
  expect(result.current.error).toBeUndefined();
  rerender({ subject: "math", revision: 1 });
  await waitFor(() => expect(result.current.page?.items[0]?.id).toBe("after-edit"));
});

it("refreshes the selected preview when a scoped write completes", async () => {
  browseNotebookEntries.mockReset().mockResolvedValue(page("catalog", "entry"));
  previewNotebookEntry.mockReset()
    .mockResolvedValueOnce({ id: "entry", title: "old", question: "old body" })
    .mockResolvedValueOnce({ id: "entry", title: "new", question: "new body" });
  const { result, rerender } = renderHook(
    revision => useNotebookBrowse(true, "problem_sheet", null, "entry", revision),
    { initialProps: 0 },
  );
  await waitFor(() => expect(result.current.preview?.title).toBe("old"));
  rerender(1);
  expect(result.current.preview).toBeUndefined();
  await waitFor(() => expect(result.current.preview?.title).toBe("new"));
});
