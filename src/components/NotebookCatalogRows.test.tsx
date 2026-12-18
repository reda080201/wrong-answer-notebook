import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import NotebookCatalogRows from "./NotebookCatalogRows";

it("moves focus across virtual rows without selecting them", () => {
  const items = Array.from({ length: 80 }, (_, index) => ({ id: String(index), title: `자료 ${index + 1}`, subject: "수학" }));
  const onSelect = vi.fn();
  const scroller = document.createElement("div");
  scroller.className = "entry-list";
  Object.defineProperty(scroller, "clientHeight", { value: 456 });
  document.body.append(scroller);
  const view = render(<NotebookCatalogRows items={items} selectedId={null} onSelect={onSelect} />, { container: scroller });
  try {
    const list = scroller.firstElementChild!;
    vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 300, 6080));
    const first = screen.getByRole("button", { name: "자료 1 수학" });
    expect(screen.queryByRole("button", { name: "자료 80 수학" })).not.toBeInTheDocument();
    first.focus();
    fireEvent.keyDown(first, { key: "End" });
    fireEvent.scroll(scroller);
    const last = screen.getByRole("button", { name: "자료 80 수학" });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: "Home" });
    fireEvent.scroll(scroller);
    expect(screen.getByRole("button", { name: "자료 1 수학" })).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    scroller.remove();
  }
});
