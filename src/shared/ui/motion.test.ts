import { afterEach, expect, it, vi } from "vitest";
import { getScrollBehavior } from "./motion";

afterEach(() => vi.unstubAllGlobals());

it("honors changes to the reduced motion preference between scrolls", () => {
  const preference = { matches: false };
  const matchMedia = vi.fn().mockReturnValue(preference);
  vi.stubGlobal("matchMedia", matchMedia);

  expect(getScrollBehavior()).toBe("smooth");
  preference.matches = true;
  expect(getScrollBehavior()).toBe("instant");
  expect(matchMedia).toHaveBeenLastCalledWith("(prefers-reduced-motion: reduce)");
});
