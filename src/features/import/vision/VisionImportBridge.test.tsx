import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import example from "../../../../tools/diagram_pipeline/examples/vision-v1.json";
import { parseVisionAnalysis } from "./visionSchema";
import { VisionImportBridge } from "./VisionImportBridge";

it("keeps original attachments while repairing a missing number before local preview", () => {
  const value = parseVisionAnalysis(JSON.stringify(example));
  const q = value.entries[0].questions[0];
  q.questionNumber = null;
  const files = [new File(["fixture"], "page.png")];
  const preview = vi.fn();
  const change = vi.fn();
  render(<VisionImportBridge initialAnalysis={JSON.stringify(value)} initialFiles={files}
    onUseOriginal={preview} onDraftChange={change} />);
  const button = screen.getByRole("button", { name: "원본과 연결해 미리보기" });
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText(q.questionKey + " 인쇄 번호"), { target: { value: "1" } });
  fireEvent.click(screen.getByRole("button", { name: "번호 반영" }));
  expect(button).toBeEnabled();
  fireEvent.click(button);
  const [text, originals] = preview.mock.calls[0];
  expect(change).toHaveBeenCalledWith(text);
  expect(parseVisionAnalysis(text).entries[0].questions[0].questionNumber).toBe("1");
  expect(originals[0]).toBe(files[0]);
});
