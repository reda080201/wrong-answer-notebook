import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import SearchField from "./SearchField";

it("keeps Korean composition visible and publishes the completed search once", () => {
  const onChange = vi.fn();
  render(<SearchField value="" onChange={onChange} ariaLabel="문제 검색" deferComposition />);
  const input = screen.getByRole("searchbox", { name: "문제 검색" });

  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: "ㅁ" } });
  fireEvent.change(input, { target: { value: "미분" } });
  expect(input).toHaveValue("미분");
  expect(onChange).not.toHaveBeenCalled();

  fireEvent.compositionEnd(input, { data: "미분" });
  expect(onChange).toHaveBeenCalledExactlyOnceWith("미분");
});
