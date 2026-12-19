import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useLibraryMetadata } from "./useLibraryMetadata";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

it("discards pages from different revisions without fetching full entries", async () => {
  invoke.mockReset()
    .mockResolvedValueOnce({ revision: "old", items: Array.from({ length: 100 }, (_, id) => ({ id: String(id) })) })
    .mockResolvedValueOnce({ revision: "new", items: [] })
    .mockResolvedValueOnce({ revision: "new", items: [{ id: "fresh", title: "보관함", tags: null }] });
  const { result } = renderHook(() => useLibraryMetadata(true, 0));
  await waitFor(() => expect(result.current.entries.map(item => item.id)).toEqual(["fresh"]));
  expect(result.current.entries[0]?.tags).toEqual([]);
  expect(invoke.mock.calls).toEqual([
    ["list_library_metadata", { offset: 0 }],
    ["list_library_metadata", { offset: 100 }],
    ["list_library_metadata", { offset: 0 }],
  ]);
});
