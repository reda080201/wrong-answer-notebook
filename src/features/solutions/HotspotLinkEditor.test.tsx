import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import HotspotLinkEditor from "./HotspotLinkEditor";

describe("HotspotLinkEditor keyboard positioning", () => {
  it("nudges by normal and large steps, clamps coordinates, and clears confirmation", async () => {
    const onCandidatesChange = vi.fn();
    render(<HotspotLinkEditor pages={["page.png"]} questions={[{ key: "one", number: "1", figures: [] }]}
      hotspots={[{ id: "dot", sourcePageImage: "page.png", questionKey: "one", x: 0.5, y: 0.995 }]}
      onSave={vi.fn()} onClose={vi.fn()} onCandidatesChange={onCandidatesChange}
      loadPageUrl={async () => "/page.png"} />);
    await screen.findByAltText("점 위치를 지정할 원본 문제지");
    const marker = screen.getByRole("button", { name: "연결 위치 1" });
    expect(screen.getByRole("checkbox")).toBeChecked();
    fireEvent.keyDown(marker, { key: "ArrowLeft" });
    expect(onCandidatesChange).toHaveBeenLastCalledWith([expect.objectContaining({ x: 0.498, y: 0.995, confirmed: false })]);
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    fireEvent.keyDown(marker, { key: "ArrowDown", shiftKey: true });
    expect(onCandidatesChange).toHaveBeenLastCalledWith([expect.objectContaining({ y: 1 })]);
    fireEvent.keyDown(marker, { key: "ArrowDown", shiftKey: true });
    expect(onCandidatesChange).toHaveBeenCalledTimes(2);
  });
});
